import type { RunEvent, RunEventRecord } from '@factory/shared';
import {
  EMPTY_LOG,
  addDelta,
  addSetupOutput,
  addStored,
  formatCost,
  isSettingUp,
  logFrom,
  pendingPermissions,
  permissionOutcome,
  runItems,
  toolSummary,
} from './run-view';

const at = '2026-12-17T00:00:00.000Z';
const rec = (seq: number, event: RunEvent): RunEventRecord => ({ seq, event, at });

const started: RunEvent = {
  type: 'run.started',
  sessionId: 's1',
  model: 'claude-haiku-5-5',
  cwd: 'C:\\work\\toy',
  claudeVersion: '2.1.351',
  permissionMode: 'acceptEdits',
};

describe('run log', () => {
  it('adds stored events in seq order and ignores ones already seen', () => {
    let log = logFrom([rec(2, { type: 'user.message', text: 'b' }), rec(1, started)]);
    expect(log.events.map((e) => e.seq)).toEqual([1, 2]);
    log = addStored(log, [
      rec(2, { type: 'user.message', text: 'b' }),
      rec(3, { type: 'user.message', text: 'c' }),
    ]);
    expect(log.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(log.lastSeq).toBe(3);
  });

  it('shows streaming text until the final message arrives', () => {
    let log = addDelta(EMPTY_LOG, 'm1', 'hello ');
    log = addDelta(log, 'm1', 'world');
    expect(runItems(log)).toEqual([
      { kind: 'assistant', key: 'live-m1', text: 'hello world', streaming: true },
    ]);

    log = addStored(log, [
      rec(1, { type: 'message', messageId: 'm1', text: 'hello world', parentToolUseId: null }),
    ]);
    expect(runItems(log)).toEqual([
      { kind: 'assistant', key: '1', text: 'hello world', streaming: false },
    ]);
    // A late delta for a finished message is dropped.
    expect(runItems(addDelta(log, 'm1', '!'))).toHaveLength(1);
  });

  it('builds tool cards with their result or denial, relative to the run folder', () => {
    const log = logFrom([
      rec(1, started),
      rec(2, { type: 'user.message', text: 'Implement BAK-1' }),
      rec(3, {
        type: 'tool.call',
        id: 't1',
        name: 'Edit',
        input: { file_path: 'C:\\work\\toy\\math.js' },
        parentToolUseId: null,
      }),
      rec(4, { type: 'tool.result', id: 't1', ok: true, summary: 'updated' }),
      rec(5, {
        type: 'tool.call',
        id: 't2',
        name: 'Bash',
        input: { command: 'npm test' },
        parentToolUseId: null,
      }),
      rec(6, {
        type: 'permission.denied',
        toolUseId: 't2',
        tool: 'Bash',
        reason: 'no approval surface',
      }),
      rec(7, { type: 'tool.result', id: 't2', ok: false, summary: 'denied' }),
      rec(8, { type: 'user.message', text: 'Keep going' }),
      rec(9, {
        type: 'turn.ended',
        reason: 'done',
        text: null,
        errors: [],
        costUsdEstimate: 0.0042,
        durationMs: 3200,
        numTurns: 2,
      }),
    ]);
    const items = runItems(log);
    expect(items.map((i) => i.kind)).toEqual(['user', 'tool', 'tool', 'user', 'turn']);
    expect(items[0]).toMatchObject({ prompt: true });
    expect(items[3]).toMatchObject({ prompt: false, text: 'Keep going' });
    expect(items[1]).toMatchObject({
      name: 'Edit',
      summary: 'math.js',
      result: { ok: true },
      denied: null,
    });
    expect(items[2]).toMatchObject({
      name: 'Bash',
      summary: 'npm test',
      denied: 'no approval surface',
    });
  });

  it('summarizes common tools', () => {
    expect(toolSummary('Grep', { pattern: 'TODO', path: '/r/src' }, '/r')).toBe('TODO  in  src');
    expect(toolSummary('Task', { description: 'Review the diff' })).toBe('Review the diff');
    expect(toolSummary('Unknown', { anything: 'first string' })).toBe('first string');
    expect(toolSummary('Read', null)).toBe('');
  });

  it('formats estimated costs', () => {
    expect(formatCost(0)).toBe('$0.00');
    expect(formatCost(0.00408653)).toBe('$0.0041');
    expect(formatCost(1.234)).toBe('$1.23');
  });
});

describe('permission requests', () => {
  const request = (requestId: string): RunEvent => ({
    type: 'permission.request',
    requestId,
    toolUseId: 'toolu_1',
    tool: 'Bash',
    input: { command: 'npm ci' },
    description: 'Install dependencies',
    reason: 'This command requires approval',
    rule: 'Bash(npm ci)',
  });

  it('pairs each request with its answer and lists the pending ones', () => {
    const items = runItems(
      logFrom([
        rec(1, started),
        rec(2, request('r1')),
        rec(3, {
          type: 'permission.resolved',
          requestId: 'r1',
          decision: 'allow',
          by: 'user',
          always: true,
          message: null,
        }),
        rec(4, request('r2')),
      ]),
    );
    const permissions = items.filter((i) => i.kind === 'permission');
    expect(permissions).toHaveLength(2);
    expect(permissions[0]).toMatchObject({
      requestId: 'r1',
      summary: 'npm ci',
      rule: 'Bash(npm ci)',
      answer: { decision: 'allow', by: 'user', always: true },
    });
    expect(pendingPermissions(items).map((p) => p.requestId)).toEqual(['r2']);
  });

  it('labels who answered', () => {
    const answer = (
      by: 'user' | 'rule' | 'timeout' | 'cancelled',
      decision: 'allow' | 'deny',
      always = false,
    ) => permissionOutcome({ by, decision, always, message: null }).label;
    expect(answer('user', 'allow')).toBe('Allowed once');
    expect(answer('user', 'allow', true)).toBe('Allowed always');
    expect(answer('user', 'deny')).toBe('Denied by you');
    expect(answer('rule', 'allow')).toBe('Allowed by a rule of this update');
    expect(answer('timeout', 'deny')).toBe('Denied: no answer in 10 min');
    expect(answer('cancelled', 'deny')).toBe('Cancelled');
  });
});

describe('setup command', () => {
  const setupStarted = rec(1, { type: 'setup.started', command: 'npm ci' });
  const setupEnded = (ok: boolean) =>
    rec(2, {
      type: 'setup.ended',
      ok,
      exitCode: ok ? 0 : 1,
      durationMs: 4200,
      error: ok ? null : 'it exited with code 1',
      output: 'the end of the output',
    });

  it('shows live output until the stored end replaces it', () => {
    let log = addSetupOutput(logFrom([setupStarted]), 'added 1');
    log = addSetupOutput(log, '00 packages\n');
    expect(runItems(log)).toEqual([
      { kind: 'setup', key: '1', command: 'npm ci', output: 'added 100 packages\n', result: null },
    ]);
    expect(isSettingUp(runItems(log))).toBe(true);

    log = addStored(log, [setupEnded(true)]);
    // Late output of a command that ended is dropped.
    log = addSetupOutput(log, 'late');
    expect(runItems(log)).toEqual([
      {
        kind: 'setup',
        key: '1',
        command: 'npm ci',
        output: 'the end of the output',
        result: { ok: true, durationMs: 4200, error: null },
      },
    ]);
    expect(isSettingUp(runItems(log))).toBe(false);
  });

  it('keeps the reason of a failure and the end of a long live output', () => {
    expect(runItems(logFrom([setupStarted, setupEnded(false)]))[0]).toMatchObject({
      result: { ok: false, error: 'it exited with code 1' },
    });
    const long = addSetupOutput(addSetupOutput(EMPTY_LOG, 'x'.repeat(20_000)), 'end');
    expect(long.setupOutput).toHaveLength(20_000);
    expect(long.setupOutput.endsWith('xend')).toBe(true);
  });
});
