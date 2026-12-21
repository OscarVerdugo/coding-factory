import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { RunEvent } from '@factory/shared';
import { describe, expect, it } from 'vitest';
import type { AgentProcess, RunHandle, StartRunInput } from '../src';
import { CliDriver, FakeDriver, agentEnv, buildCliArgs, loadFixture } from '../src';

const input: StartRunInput = {
  cwd: 'C:\\work\\toy',
  prompt: 'Say hello.',
  permissionMode: 'acceptEdits',
};

async function collect(handle: RunHandle): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const output of handle.output) events.push(...output.events);
  return events;
}

/** Reads output until an event matches, then returns everything seen so far. */
async function until(
  iterator: AsyncIterator<{ events: RunEvent[] }>,
  seen: RunEvent[],
  match: (event: RunEvent) => boolean,
): Promise<void> {
  for (;;) {
    const next = await iterator.next();
    if (next.done) throw new Error('Output ended before the expected event.');
    seen.push(...next.value.events);
    if (next.value.events.some(match)) return;
  }
}

/** A bare child-process stand-in; `script` runs on the next tick. */
function scriptedProcess(
  script: (child: EventEmitter, stdout: PassThrough, stderr: PassThrough) => void,
): AgentProcess {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout,
    stderr,
    kill: () => true,
  });
  setImmediate(() => script(child, stdout, stderr));
  return child as unknown as AgentProcess;
}

describe('buildCliArgs', () => {
  it('builds the headless streaming command without --bare and without a shell string', () => {
    const args = buildCliArgs(input);
    expect(args).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--input-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      'acceptEdits',
      '--permission-prompts',
      'none',
    ]);
    expect(args).not.toContain('--bare');
    expect(args).not.toContain(input.prompt);
  });

  it('asks the host over stdio when askPermissions is set', () => {
    const args = buildCliArgs({ ...input, askPermissions: true });
    const at = args.indexOf('--permission-prompts');
    expect(args.slice(at, at + 4)).toEqual([
      '--permission-prompts',
      'host',
      '--permission-prompt-tool',
      'stdio',
    ]);
    expect(args).not.toContain('none');
  });

  it('passes each tool rule as its own argument', () => {
    const args = buildCliArgs({
      ...input,
      allowedTools: ['Bash(git status:*)', 'Bash(npm test:*)'],
      disallowedTools: ['Bash(git push:*)'],
    });
    const allowed = args.indexOf('--allowedTools');
    expect(args.slice(allowed, allowed + 3)).toEqual([
      '--allowedTools',
      'Bash(git status:*)',
      'Bash(npm test:*)',
    ]);
    const denied = args.indexOf('--disallowedTools');
    expect(args.slice(denied, denied + 2)).toEqual(['--disallowedTools', 'Bash(git push:*)']);
    expect(buildCliArgs({ ...input, allowedTools: [] })).not.toContain('--allowedTools');
  });

  it('passes one --add-dir per linked worktree, paths with spaces kept whole', () => {
    const args = buildCliArgs({
      ...input,
      additionalDirs: ['/w/2/CF-1', '/w/my repos/3/CF-1'],
    });
    const first = args.indexOf('--add-dir');
    expect(args.slice(first, first + 4)).toEqual([
      '--add-dir',
      '/w/2/CF-1',
      '--add-dir',
      '/w/my repos/3/CF-1',
    ]);
    expect(buildCliArgs(input)).not.toContain('--add-dir');
  });

  it('adds resume, model, budget and system prompt when given', () => {
    const args = buildCliArgs(
      {
        ...input,
        permissionMode: 'plan',
        model: 'haiku',
        maxBudgetUsd: 1.5,
        appendSystemPrompt: 'Be brief.',
      },
      'session-1',
    );
    expect(args).toEqual(
      expect.arrayContaining([
        '--resume',
        'session-1',
        '--model',
        'haiku',
        '--max-budget-usd',
        '1.5',
      ]),
    );
    expect(args.slice(-2)).toEqual(['--append-system-prompt', 'Be brief.']);
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('plan');
  });

  it('leaves out the user config, skills and unused tools when asked', () => {
    const args = buildCliArgs({
      ...input,
      repoConfigOnly: true,
      disableSkills: true,
      tools: ['Read', 'Bash'],
    });
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('project,local');
    expect(args).toContain('--disable-slash-commands');
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Bash');
  });

  it('loads the skills of the repo and of a plugin folder, but not those of the CLI', () => {
    const args = buildCliArgs({
      ...input,
      repoConfigOnly: true,
      skillsOff: ['old-one'],
      pluginDir: 'C:/data/skills/1',
    });
    expect(args).not.toContain('--disable-slash-commands');
    expect(args[args.indexOf('--plugin-dir') + 1]).toBe('C:/data/skills/1');
    expect(JSON.parse(args[args.indexOf('--settings') + 1]!)).toEqual({
      disableBundledSkills: true,
      skillOverrides: { 'old-one': 'off' },
    });
  });

  it('loads the project skills and reaches the linked worktrees in the same run', () => {
    const args = buildCliArgs({
      ...input,
      repoConfigOnly: true,
      pluginDir: 'C:/data/skills/1',
      additionalDirs: ['/w/2/CF-1', '/w/3/CF-1'],
    });
    expect(args[args.indexOf('--plugin-dir') + 1]).toBe('C:/data/skills/1');
    expect(args.filter((arg) => arg === '--add-dir')).toHaveLength(2);
    expect(args[args.indexOf('--add-dir') + 1]).toBe('/w/2/CF-1');
    expect(args[args.lastIndexOf('--add-dir') + 1]).toBe('/w/3/CF-1');
  });

  it('passes a JSON Schema for the final answer as one argument', () => {
    const schema = { type: 'object', properties: { items: { type: 'array' } } };
    const args = buildCliArgs({ ...input, jsonSchema: schema });
    expect(args[args.indexOf('--json-schema') + 1]).toBe(JSON.stringify(schema));
    expect(buildCliArgs(input)).not.toContain('--json-schema');
  });
});

describe('agentEnv', () => {
  it('removes the app settings and parent Claude Code session markers', () => {
    expect(
      agentEnv({
        PATH: 'x',
        FACTORY_PORT: '1',
        factory_data_dir: 'y',
        CLAUDECODE: '1',
        CLAUDE_CODE_ENTRYPOINT: 'cli',
        HOME: 'h',
      }),
    ).toEqual({ PATH: 'x', HOME: 'h' });
  });
});

describe('CliDriver lifecycle (fake process replaying fixtures)', () => {
  it('sends the prompt on stdin, maps the turn, closes stdin and ends the run', async () => {
    const driver = new FakeDriver({ lines: loadFixture('text-only') });
    const events = await collect(driver.start(input));

    expect(events[0]).toEqual({ type: 'user.message', text: 'Say hello.' });
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining([
        'run.started',
        'message.delta',
        'message',
        'usage',
        'turn.ended',
        'run.ended',
      ]),
    );
    expect(events.find((e) => e.type === 'turn.ended')).toMatchObject({ reason: 'done' });
    const ended = events.at(-1);
    expect(ended).toMatchObject({
      type: 'run.ended',
      reason: 'done',
      exitCode: 0,
      numTurns: 1,
      error: null,
    });
    expect(ended?.type === 'run.ended' && ended.costUsdEstimate).toBeCloseTo(0.00408653, 8);

    const [process] = driver.processes;
    expect(process?.cwd).toBe(input.cwd);
    expect(process?.stdin).toEqual([
      { type: 'user', message: { role: 'user', content: 'Say hello.' } },
    ]);
  });

  it('keeps raw events for storage, except streaming deltas', async () => {
    const driver = new FakeDriver({ lines: loadFixture('text-only') });
    const outputs = [];
    for await (const output of driver.start(input).output) outputs.push(output);
    const deltaOutput = outputs.find((o) => o.events.some((e) => e.type === 'message.delta'));
    expect(deltaOutput?.raw).toBeNull();
    expect(outputs.find((o) => o.events.some((e) => e.type === 'run.started'))?.raw).toMatchObject({
      type: 'system',
      subtype: 'init',
    });
  });

  it('resume passes the session id; a steer message is queued as a second turn', async () => {
    const driver = new FakeDriver({ lines: loadFixture('resume-steer'), delayMs: 1 });
    const handle = driver.resume('75b17946-4573-406e-9895-3d199effdb8a', input);
    await handle.sendUserMessage('Also repeat your first reply.');
    const events = await collect(handle);

    expect(driver.processes[0]?.args).toEqual(
      expect.arrayContaining(['--resume', '75b17946-4573-406e-9895-3d199effdb8a']),
    );
    expect(events.filter((e) => e.type === 'user.message')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'turn.ended')).toHaveLength(2);
    const ended = events.at(-1);
    expect(ended).toMatchObject({ type: 'run.ended', reason: 'done', numTurns: 2 });
    // The sum of the two turns, not the session's cumulative total_cost_usd.
    expect(ended?.type === 'run.ended' && ended.costUsdEstimate).toBeCloseTo(0.0050657, 7);
  });

  it('interrupt ends the turn but keeps the run open for a message; stop ends it', async () => {
    const driver = new FakeDriver({ lines: loadFixture('text-only'), delayMs: 5 });
    const handle = driver.start(input);
    const iterator = handle.output[Symbol.asyncIterator]();
    const seen: RunEvent[] = [];

    await until(iterator, seen, (e) => e.type === 'run.started');
    await handle.interrupt();
    await until(iterator, seen, (e) => e.type === 'turn.ended');
    expect(seen.at(-1)).toMatchObject({ type: 'turn.ended', reason: 'interrupted' });
    expect(driver.processes[0]?.stdin[1]).toMatchObject({
      type: 'control_request',
      request: { subtype: 'interrupt' },
    });

    // Still open: a steer message starts a new turn.
    await handle.sendUserMessage('Carry on, briefly.');
    await until(iterator, seen, (e) => e.type === 'turn.ended');
    expect(seen.at(-1)).toMatchObject({ type: 'turn.ended', reason: 'done' });

    // A done turn with nothing queued closes the run on its own.
    await until(iterator, seen, (e) => e.type === 'run.ended');
    expect(seen.at(-1)).toMatchObject({ type: 'run.ended', reason: 'done' });
    await expect(handle.sendUserMessage('too late')).rejects.toThrow(/no longer accepting/);
  });

  it('stop kills the process and reports the run as stopped', async () => {
    const driver = new FakeDriver({ lines: loadFixture('tools'), delayMs: 5 });
    const handle = driver.start(input);
    const iterator = handle.output[Symbol.asyncIterator]();
    const seen: RunEvent[] = [];
    await until(iterator, seen, (e) => e.type === 'run.started');
    await handle.stop();
    await until(iterator, seen, (e) => e.type === 'run.ended');
    expect(seen.at(-1)).toMatchObject({ type: 'run.ended', reason: 'stopped', exitCode: null });
  });

  it('reports a budget stop', async () => {
    const events = await collect(new FakeDriver({ lines: loadFixture('budget') }).start(input));
    expect(events.find((e) => e.type === 'turn.ended')).toMatchObject({ reason: 'budget' });
    expect(events.at(-1)).toMatchObject({ type: 'run.ended', reason: 'budget' });
  });

  it('reports a process that exits before finishing a turn, with its stderr', async () => {
    const spawn = () =>
      scriptedProcess((child, stdout, stderr) => {
        stderr.end('Not logged in. Run claude auth login.');
        stdout.end();
        setImmediate(() => child.emit('close', 1));
      });
    const events = await collect(new CliDriver({ spawn, env: {} }).start(input));
    expect(events.at(-1)).toMatchObject({
      type: 'run.ended',
      reason: 'error',
      exitCode: 1,
      error: 'Not logged in. Run claude auth login.',
    });
  });

  it('reports a missing claude binary', async () => {
    const spawn = () =>
      scriptedProcess((child) => child.emit('error', new Error('spawn claude ENOENT')));
    const events = await collect(new CliDriver({ spawn, env: {} }).start(input));
    expect(events.at(-1)).toMatchObject({
      type: 'run.ended',
      reason: 'error',
      error: 'Could not start claude: spawn claude ENOENT',
    });
  });
});

describe('permission bridge (fake process replaying fixtures)', () => {
  const ask: StartRunInput = { ...input, askPermissions: true };

  it('pauses on a request, answers allow with the original input and goes on', async () => {
    const driver = new FakeDriver({ lines: loadFixture('permission-allow') });
    const handle = driver.start(ask);
    const iterator = handle.output[Symbol.asyncIterator]();
    const seen: RunEvent[] = [];
    await until(iterator, seen, (e) => e.type === 'permission.request');
    const request = seen.find((e) => e.type === 'permission.request')!;
    if (request.type !== 'permission.request') throw new Error('unreachable');

    // Nothing is played while the request waits.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      handle.answerPermission(request.requestId, { decision: 'allow', by: 'user', always: true }),
    ).toBe(true);
    expect(handle.answerPermission(request.requestId, { decision: 'allow', by: 'user' })).toBe(
      false,
    );

    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      seen.push(...next.value.events);
    }
    expect(seen).toContainEqual({
      type: 'permission.resolved',
      requestId: request.requestId,
      decision: 'allow',
      by: 'user',
      always: true,
      message: null,
    });
    expect(seen.at(-1)).toMatchObject({ type: 'run.ended', reason: 'done' });
    const answer = driver.processes[0]!.stdin.find((m) => m['type'] === 'control_response');
    expect(answer).toEqual({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: request.requestId,
        response: { behavior: 'allow', updatedInput: request.input },
      },
    });
  });

  it('sends a denial with its message', async () => {
    const driver = new FakeDriver({ lines: loadFixture('permission-deny') });
    const handle = driver.start(ask);
    const iterator = handle.output[Symbol.asyncIterator]();
    const seen: RunEvent[] = [];
    await until(iterator, seen, (e) => e.type === 'permission.request');
    const request = seen.find((e) => e.type === 'permission.request')!;
    if (request.type !== 'permission.request') throw new Error('unreachable');
    handle.answerPermission(request.requestId, {
      decision: 'deny',
      by: 'timeout',
      message: 'Nobody answered.',
    });
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      seen.push(...next.value.events);
    }
    expect(seen).toContainEqual(
      expect.objectContaining({
        type: 'permission.resolved',
        decision: 'deny',
        by: 'timeout',
        always: false,
      }),
    );
    const answer = driver.processes[0]!.stdin.find((m) => m['type'] === 'control_response');
    expect(answer).toMatchObject({
      response: { response: { behavior: 'deny', message: 'Nobody answered.' } },
    });
  });

  it('cancels a pending request when the user interrupts, and stays open', async () => {
    const driver = new FakeDriver({ lines: loadFixture('permission-interrupt') });
    const handle = driver.start(ask);
    const iterator = handle.output[Symbol.asyncIterator]();
    const seen: RunEvent[] = [];
    await until(iterator, seen, (e) => e.type === 'permission.request');
    const request = seen.find((e) => e.type === 'permission.request')!;
    if (request.type !== 'permission.request') throw new Error('unreachable');

    await handle.interrupt();
    await until(iterator, seen, (e) => e.type === 'turn.ended');
    expect(seen).toContainEqual(
      expect.objectContaining({
        type: 'permission.resolved',
        requestId: request.requestId,
        by: 'cancelled',
      }),
    );
    expect(seen.at(-1)).toMatchObject({ type: 'turn.ended', reason: 'interrupted' });
    expect(handle.answerPermission(request.requestId, { decision: 'allow', by: 'user' })).toBe(
      false,
    );

    await handle.stop();
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      seen.push(...next.value.events);
    }
    expect(seen.at(-1)).toMatchObject({ type: 'run.ended', reason: 'stopped' });
  });

  it('reports a request still pending when the process ends as cancelled', async () => {
    const driver = new FakeDriver({ lines: loadFixture('permission-allow') });
    const handle = driver.start(ask);
    const iterator = handle.output[Symbol.asyncIterator]();
    const seen: RunEvent[] = [];
    await until(iterator, seen, (e) => e.type === 'permission.request');
    await handle.stop();
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      seen.push(...next.value.events);
    }
    const tail = seen.slice(-2);
    expect(tail[0]).toMatchObject({ type: 'permission.resolved', by: 'cancelled' });
    expect(tail[1]).toMatchObject({ type: 'run.ended', reason: 'stopped' });
  });
});
