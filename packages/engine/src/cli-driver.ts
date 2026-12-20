import { spawn as nodeSpawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import type { EndReason, RunEvent } from '@factory/shared';
import { AsyncQueue } from './async-queue';
import type {
  AgentDriver,
  DriverOutput,
  PermissionAnswer,
  RunHandle,
  StartRunInput,
} from './driver';
import { mapCliEvent, parseLine, readTurnResult, turnEndReason } from './stream-json';

/** The part of a child process the driver uses. Lets tests and the FakeDriver stand in for `claude`. */
export interface AgentProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  kill(): boolean;
  on(event: 'close', listener: (code: number | null) => void): this;
  on(event: 'error', listener: (error: Error) => void): this;
}

export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => AgentProcess;

const defaultSpawn: SpawnFn = (command, args, options) =>
  nodeSpawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

export interface CliDriverOptions {
  /** Path or name of the `claude` binary. Default: `claude` from PATH. */
  claudePath?: string;
  spawn?: SpawnFn;
  /** Environment for the child. Default: the server's. Denylisted variables are always removed. */
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

/**
 * Variables never passed to the agent: the app's own settings (which include no secrets
 * today, but may later), and Claude Code's markers of a parent session, which would make
 * a server started from Claude Code look like a nested session.
 */
export function agentEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    const upper = name.toUpperCase();
    if (
      upper.startsWith('FACTORY_') ||
      upper === 'CLAUDECODE' ||
      upper === 'CLAUDE_CODE_ENTRYPOINT'
    )
      continue;
    result[name] = value;
  }
  return result;
}

/**
 * Arguments for `claude -p` (design-v0.1 §4.2), checked against `claude --help` of
 * `TESTED_CLAUDE_VERSION`. Never a shell string: the prompt goes through stdin.
 */
export function buildCliArgs(input: StartRunInput, resumeSessionId?: string): string[] {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-mode',
    input.permissionMode,
  ];
  // The permission bridge (design-v0.1 §4.3): the CLI asks the host over stdio with
  // `can_use_tool` control requests. Without it, anything that would prompt is denied.
  if (input.askPermissions === true) {
    args.push('--permission-prompts', 'host', '--permission-prompt-tool', 'stdio');
  } else {
    args.push('--permission-prompts', 'none');
  }
  if (input.repoConfigOnly === true) {
    args.push('--strict-mcp-config', '--setting-sources', 'project,local');
  }
  if (input.disableSkills === true) args.push('--disable-slash-commands');
  else if (input.repoConfigOnly === true) {
    // The CLI brings about 20 skills of its own, whose descriptions cost tokens in every run.
    const off = Object.fromEntries((input.skillsOff ?? []).map((name) => [name, 'off']));
    args.push(
      '--settings',
      JSON.stringify({
        disableBundledSkills: true,
        ...(Object.keys(off).length > 0 ? { skillOverrides: off } : {}),
      }),
    );
  }
  if (input.pluginDir !== undefined) args.push('--plugin-dir', input.pluginDir);
  if (input.tools !== undefined) args.push('--tools', input.tools.join(','));
  if (resumeSessionId !== undefined) args.push('--resume', resumeSessionId);
  if (input.model !== undefined) args.push('--model', input.model);
  if (input.maxBudgetUsd !== undefined) args.push('--max-budget-usd', String(input.maxBudgetUsd));
  // One argv element per rule: rules contain spaces, so they are never joined into one string.
  if (input.allowedTools !== undefined && input.allowedTools.length > 0) {
    args.push('--allowedTools', ...input.allowedTools);
  }
  if (input.disallowedTools !== undefined && input.disallowedTools.length > 0) {
    args.push('--disallowedTools', ...input.disallowedTools);
  }
  // Linked repos of a multi-repo update (ADR 0011). One flag per folder: paths can contain spaces.
  for (const dir of input.additionalDirs ?? []) args.push('--add-dir', dir);
  if (input.jsonSchema !== undefined) args.push('--json-schema', JSON.stringify(input.jsonSchema));
  if (input.appendSystemPrompt !== undefined)
    args.push('--append-system-prompt', input.appendSystemPrompt);
  return args;
}

const userLine = (text: string): string =>
  `${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`;

/** Spawns the unmodified `claude` binary with the user's own login (ADR 0003). */
export class CliDriver implements AgentDriver {
  private readonly claudePath: string;
  private readonly spawnFn: SpawnFn;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;

  constructor(options: CliDriverOptions = {}) {
    this.claudePath = options.claudePath ?? 'claude';
    this.spawnFn = options.spawn ?? defaultSpawn;
    this.env = agentEnv(options.env ?? process.env);
    this.now = options.now ?? Date.now;
  }

  start(input: StartRunInput): RunHandle {
    return this.run(input, buildCliArgs(input));
  }

  resume(sessionId: string, input: StartRunInput): RunHandle {
    return this.run(input, buildCliArgs(input, sessionId));
  }

  private run(input: StartRunInput, args: string[]): RunHandle {
    return new CliRun(this.spawnFn, this.claudePath, args, input, this.env, this.now);
  }
}

/**
 * One `claude` process. Each user message starts a turn that ends with a `result` event.
 * When a turn ends and no message is queued, the driver closes stdin and the CLI exits;
 * after an interrupt the run stays open, waiting for a message or `stop()`.
 */
class CliRun implements RunHandle {
  readonly output = new AsyncQueue<DriverOutput>();

  private readonly child: AgentProcess;
  private readonly startedAt: number;
  private stdinOpen = true;
  private pendingTurns = 0;
  private interruptRequested = false;
  private interruptSeq = 0;
  private stoppedByUser = false;
  private lastReason: EndReason | null = null;
  private costUsd = 0;
  private numTurns = 0;
  private stderrTail = '';
  private spawnError: string | null = null;
  private buffer = '';
  private finished = false;
  /** Permission requests waiting for an answer: request id → the tool input. */
  private readonly pendingPermissions = new Map<string, unknown>();

  constructor(
    spawnFn: SpawnFn,
    command: string,
    args: string[],
    input: StartRunInput,
    env: NodeJS.ProcessEnv,
    private readonly now: () => number,
  ) {
    this.startedAt = now();
    this.child = spawnFn(command, args, { cwd: input.cwd, env });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.onStdout(chunk));
    this.child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });
    // Writes after the child exited fail with EPIPE; the close event reports the outcome.
    this.child.stdin.on('error', () => undefined);
    this.child.on('error', (error) => {
      this.spawnError = error.message;
      this.finish(null);
    });
    this.child.on('close', (code) => {
      if (this.buffer.trim() !== '') this.onLine(this.buffer);
      this.buffer = '';
      this.finish(code);
    });
    this.writeUserMessage(input.prompt);
  }

  sendUserMessage(text: string): Promise<void> {
    if (!this.stdinOpen)
      return Promise.reject(new Error('The run is no longer accepting messages.'));
    this.writeUserMessage(text);
    return Promise.resolve();
  }

  interrupt(): Promise<void> {
    if (this.stdinOpen && this.pendingTurns > 0 && !this.interruptRequested) {
      this.interruptRequested = true;
      this.interruptSeq += 1;
      this.child.stdin.write(
        `${JSON.stringify({
          type: 'control_request',
          request_id: `interrupt_${this.interruptSeq}`,
          request: { subtype: 'interrupt' },
        })}\n`,
      );
    }
    return Promise.resolve();
  }

  stop(): Promise<void> {
    if (this.finished) return Promise.resolve();
    this.stoppedByUser = true;
    this.closeStdin();
    this.child.kill();
    return Promise.resolve();
  }

  answerPermission(requestId: string, answer: PermissionAnswer): boolean {
    if (!this.pendingPermissions.has(requestId) || !this.stdinOpen) return false;
    const input = this.pendingPermissions.get(requestId);
    this.pendingPermissions.delete(requestId);
    const message =
      answer.decision === 'deny' ? (answer.message ?? 'The user denied this tool use.') : null;
    const response =
      answer.decision === 'allow'
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message };
    this.writeControl({
      type: 'control_response',
      response: { subtype: 'success', request_id: requestId, response },
    });
    this.output.push({
      raw: null,
      events: [
        {
          type: 'permission.resolved',
          requestId,
          decision: answer.decision,
          by: answer.by,
          always: answer.decision === 'allow' && answer.always === true,
          message,
        },
      ],
    });
    return true;
  }

  private writeControl(message: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  /** The CLI no longer waits for these requests: report them as cancelled. */
  private cancelPermissions(ids: Iterable<string>): RunEvent[] {
    const events: RunEvent[] = [];
    for (const requestId of [...ids]) {
      if (!this.pendingPermissions.delete(requestId)) continue;
      events.push({
        type: 'permission.resolved',
        requestId,
        decision: 'deny',
        by: 'cancelled',
        always: false,
        message: null,
      });
    }
    return events;
  }

  private writeUserMessage(text: string): void {
    this.pendingTurns += 1;
    this.output.push({ events: [{ type: 'user.message', text }], raw: null });
    this.child.stdin.write(userLine(text));
  }

  private closeStdin(): void {
    if (!this.stdinOpen) return;
    this.stdinOpen = false;
    this.child.stdin.end();
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let newline: number;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      this.onLine(line);
    }
  }

  private onLine(line: string): void {
    const raw = parseLine(line);
    if (raw === null) return;
    const mapped = mapCliEvent(raw);
    const events: RunEvent[] = [...mapped.events];

    if (raw['type'] === 'control_request') {
      const requestId = String(raw['request_id']);
      const request = raw['request'] as Record<string, unknown> | undefined;
      if (request?.['subtype'] === 'can_use_tool') {
        this.pendingPermissions.set(requestId, request['input'] ?? {});
      } else if (this.stdinOpen) {
        // Hooks and SDK MCP servers are not used; answer so the CLI does not wait.
        this.writeControl({
          type: 'control_response',
          response: {
            subtype: 'error',
            request_id: requestId,
            error: 'Not supported by this host.',
          },
        });
      }
    } else if (raw['type'] === 'control_cancel_request') {
      events.push(...this.cancelPermissions([String(raw['request_id'])]));
    }

    const result = readTurnResult(raw);
    if (result !== null) {
      // A request still pending when its turn ends will never be answered.
      events.push(...this.cancelPermissions(this.pendingPermissions.keys()));
      const reason = turnEndReason(result, this.interruptRequested);
      this.interruptRequested = false;
      this.pendingTurns = Math.max(0, this.pendingTurns - 1);
      this.lastReason = reason;
      this.costUsd += result.costUsd;
      this.numTurns += result.numTurns;
      events.push({
        type: 'turn.ended',
        reason,
        text: result.text,
        errors: result.errors,
        costUsdEstimate: result.costUsd,
        durationMs: result.durationMs,
        numTurns: result.numTurns,
      });
      if (this.pendingTurns === 0 && reason !== 'interrupted') this.closeStdin();
    }

    if (events.length > 0 || mapped.keepRaw) {
      this.output.push({ events, raw: mapped.keepRaw ? raw : null });
    }
  }

  private finish(exitCode: number | null): void {
    if (this.finished) return;
    this.finished = true;
    this.stdinOpen = false;
    let reason: EndReason;
    let error: string | null = null;
    if (this.stoppedByUser) reason = 'stopped';
    else if (this.spawnError !== null) {
      reason = 'error';
      error = `Could not start claude: ${this.spawnError}`;
    } else if (this.lastReason !== null) reason = this.lastReason;
    else {
      reason = 'error';
      error =
        this.stderrTail.trim() ||
        `claude exited with code ${String(exitCode)} before finishing a turn.`;
    }
    this.output.push({
      raw: null,
      events: [
        ...this.cancelPermissions(this.pendingPermissions.keys()),
        {
          type: 'run.ended',
          reason,
          costUsdEstimate: this.costUsd,
          durationMs: this.now() - this.startedAt,
          numTurns: this.numTurns,
          exitCode,
          error,
        },
      ],
    });
    this.output.end();
  }
}
