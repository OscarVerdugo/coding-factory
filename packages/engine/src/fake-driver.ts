import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { AgentProcess, SpawnFn } from './cli-driver';
import { CliDriver } from './cli-driver';
import { TESTED_CLAUDE_VERSION } from './stream-json';

/**
 * Recorded runs of the real CLI, in `fixtures/cli-<version>/<name>.jsonl`. `usage-limit`
 * has only the limit, error and result events of its run, after the init of `text-only`.
 */
export type FixtureName =
  | 'text-only'
  | 'tools'
  | 'budget'
  | 'interrupt'
  | 'resume-steer'
  | 'permission-rules'
  | 'spec-draft'
  | 'permission-allow'
  | 'permission-deny'
  | 'permission-interrupt'
  | 'qa-gen'
  | 'usage-limit';

/** Reads a recorded fixture as stdout lines. */
export function loadFixture(name: FixtureName, version: string = TESTED_CLAUDE_VERSION): string[] {
  const url = new URL(`../fixtures/cli-${version}/${name}.jsonl`, import.meta.url);
  return readFileSync(fileURLToPath(url), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '');
}

export interface FakeProcessOptions {
  /** Stdout lines to play. Split into turns at each `result` event; one turn per user message. */
  lines: string[];
  /** Delay between lines, in ms. 0 plays them on the next ticks. */
  delayMs?: number;
}

/** What the fake process received, for assertions. */
export interface FakeProcessLog {
  command: string;
  args: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin: Record<string, unknown>[];
}

const lineType = (line: string): unknown => {
  try {
    return (JSON.parse(line) as { type?: unknown }).type;
  } catch {
    return undefined;
  }
};
const isResult = (line: string): boolean => lineType(line) === 'result';

/** The request id of a `can_use_tool` control request line, or null. */
function permissionRequestId(line: string): string | null {
  try {
    const event = JSON.parse(line) as {
      type?: unknown;
      request_id?: unknown;
      request?: { subtype?: unknown };
    };
    return event.type === 'control_request' && event.request?.subtype === 'can_use_tool'
      ? String(event.request_id)
      : null;
  } catch {
    return null;
  }
}

function splitTurns(lines: string[]): string[][] {
  const turns: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    current.push(line);
    if (isResult(line)) {
      turns.push(current);
      current = [];
    }
  }
  if (current.length > 0) turns.push(current);
  return turns;
}

const syntheticResult = (subtype: string, terminalReason: string): string =>
  JSON.stringify({
    type: 'result',
    subtype,
    terminal_reason: terminalReason,
    is_error: subtype !== 'success',
    result: subtype === 'success' ? '' : undefined,
    num_turns: 1,
    duration_ms: 0,
    model_usage_since_last_result: {},
  });

/**
 * Stands in for the `claude` process: answers each user message on stdin with the next
 * recorded turn, honours interrupts and exits when stdin closes, like the real CLI. A
 * recorded permission request pauses the turn until the host answers it; the recorded
 * lines after it are played whatever the answer, so pick the fixture that matches it.
 * Recorded control lines that answer the recording's own host are skipped.
 */
class FakeClaudeProcess extends EventEmitter implements AgentProcess {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();

  private readonly turns: string[][];
  private readonly delayMs: number;
  private queued = 0;
  private playing: { lines: string[]; timer: NodeJS.Timeout | null } | null = null;
  private stdinEnded = false;
  private closed = false;
  private stdinBuffer = '';
  /** The permission request the turn is paused on. */
  private waitingFor: string | null = null;

  constructor(
    options: FakeProcessOptions,
    private readonly log: FakeProcessLog,
  ) {
    super();
    this.turns = splitTurns(options.lines);
    this.delayMs = options.delayMs ?? 0;
    this.stdin.setEncoding('utf8');
    this.stdin.on('data', (chunk: string) => this.onStdin(chunk));
    this.stdin.on('end', () => {
      this.stdinEnded = true;
      this.maybeExit();
    });
  }

  kill(): boolean {
    this.stopPlaying();
    this.close(null);
    return true;
  }

  private onStdin(chunk: string): void {
    this.stdinBuffer += chunk;
    let newline: number;
    while ((newline = this.stdinBuffer.indexOf('\n')) >= 0) {
      const line = this.stdinBuffer.slice(0, newline);
      this.stdinBuffer = this.stdinBuffer.slice(newline + 1);
      const message = JSON.parse(line) as Record<string, unknown>;
      this.log.stdin.push(message);
      if (message['type'] === 'user') {
        this.queued += 1;
        if (this.playing === null) this.playNext();
      } else if (message['type'] === 'control_request') {
        this.interrupt(String(message['request_id']));
      } else if (message['type'] === 'control_response') {
        const response = message['response'] as { request_id?: unknown } | undefined;
        if (this.waitingFor !== null && response?.request_id === this.waitingFor) {
          this.waitingFor = null;
          this.step();
        }
      }
    }
  }

  private interrupt(requestId: string): void {
    this.write(
      JSON.stringify({
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId, response: { still_queued: [] } },
      }),
    );
    if (this.playing === null) return;
    const waiting = this.waitingFor;
    this.stopPlaying();
    if (waiting !== null) {
      this.write(JSON.stringify({ type: 'control_cancel_request', request_id: waiting }));
    }
    this.write(
      syntheticResult(
        'error_during_execution',
        waiting !== null ? 'aborted_tools' : 'aborted_streaming',
      ),
    );
    this.afterTurn();
  }

  private playNext(): void {
    if (this.queued === 0 || this.closed) return;
    this.queued -= 1;
    const lines = this.turns.shift() ?? [syntheticResult('success', 'completed')];
    this.playing = { lines: [...lines], timer: null };
    this.step();
  }

  private step(): void {
    const playing = this.playing;
    if (playing === null) return;
    const line = playing.lines.shift();
    if (line === undefined) {
      this.playing = null;
      this.afterTurn();
      return;
    }
    const type = lineType(line);
    // Answers to the recording host's own interrupt and cancels belong to that session.
    if (type === 'control_response' || type === 'control_cancel_request') {
      this.step();
      return;
    }
    this.write(line);
    const requestId = permissionRequestId(line);
    if (requestId !== null) {
      this.waitingFor = requestId;
      return;
    }
    playing.timer = setTimeout(() => this.step(), this.delayMs);
  }

  private afterTurn(): void {
    if (this.queued > 0) this.playNext();
    else this.maybeExit();
  }

  private stopPlaying(): void {
    if (this.playing?.timer) clearTimeout(this.playing.timer);
    this.playing = null;
    this.waitingFor = null;
  }

  private maybeExit(): void {
    if (this.stdinEnded && this.playing === null && this.queued === 0) this.close(0);
  }

  private write(line: string): void {
    if (!this.closed) this.stdout.write(`${line}\n`);
  }

  private close(code: number | null): void {
    if (this.closed) return;
    this.closed = true;
    this.stdout.end();
    this.stderr.end();
    // Like a real child process, `close` fires after stdout has been read.
    setImmediate(() => this.emit('close', code));
  }
}

/** A spawn function that starts fake `claude` processes, one per call, each playing `options`. */
export function fakeSpawn(
  options: FakeProcessOptions | (() => FakeProcessOptions),
  logs: FakeProcessLog[] = [],
): SpawnFn {
  return (command, args, spawnOptions) => {
    const log: FakeProcessLog = {
      command,
      args,
      cwd: spawnOptions.cwd,
      env: spawnOptions.env,
      stdin: [],
    };
    logs.push(log);
    return new FakeClaudeProcess(typeof options === 'function' ? options() : options, log);
  };
}

/**
 * The driver for tests and demos: the real CliDriver lifecycle over a fake process that
 * replays recorded CLI output. Needs no network and no Claude login.
 */
export class FakeDriver extends CliDriver {
  readonly processes: FakeProcessLog[];

  constructor(options: FakeProcessOptions | (() => FakeProcessOptions)) {
    const processes: FakeProcessLog[] = [];
    super({ spawn: fakeSpawn(options, processes), env: {} });
    this.processes = processes;
  }
}
