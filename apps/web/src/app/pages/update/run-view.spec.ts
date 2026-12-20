import { toolSummary } from '@factory/shared';
import type { RunEvent, RunEventRecord } from '@factory/shared';
import {
  EMPTY_LOG,
  addActivity,
  addDelta,
  addSetupOutput,
  addStored,
  formatCost,
  formatElapsed,
  formatLongDuration,
  isSettingUp,
  limitWarning,
  liveStatus,
  logFrom,
  pendingPermissions,
  permissionOutcome,
  runItems,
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

describe('live status', () => {
  const later = '2026-12-17T00:00:30.000Z';
  const call: RunEvent = {
    type: 'tool.call',
    id: 't1',
    name: 'Bash',
    input: { command: 'npm test' },
    parentToolUseId: null,
  };

  it('follows the agent: working, writing a command, running it, working', () => {
    expect(liveStatus(EMPTY_LOG)).toBeNull();
    let log = logFrom([rec(1, started)]);
    expect(liveStatus(log)).toEqual({ label: 'Working', since: at });

    log = addActivity(log, { type: 'activity', kind: 'tool', tool: 'Bash' }, later);
    expect(liveStatus(log)).toEqual({ label: 'Writing a command', since: later });
    // A report of the limit does not end the step.
    log = addStored(log, [rec(2, limit('allowed'))]);
    expect(liveStatus(log)?.label).toBe('Writing a command');

    log = addStored(log, [rec(3, call)]);
    expect(liveStatus(log)).toEqual({ label: 'Running a command', since: at });
    log = addStored(log, [rec(4, { type: 'tool.result', id: 't1', ok: true, summary: '' })]);
    expect(liveStatus(log)?.label).toBe('Working');
    expect(
      liveStatus(addActivity(log, { type: 'activity', kind: 'thinking', tool: null }, at))?.label,
    ).toBe('Thinking');
  });

  it('is silent while text streams or the agent waits for the user', () => {
    expect(liveStatus(addDelta(logFrom([rec(1, started)]), 'm1', 'hi'))).toBeNull();
    const asking = logFrom([
      rec(1, call),
      rec(2, {
        type: 'permission.request',
        requestId: 'r1',
        toolUseId: 't1',
        tool: 'Bash',
        input: {},
        description: null,
        reason: null,
        rule: null,
      }),
    ]);
    expect(liveStatus(asking)).toBeNull();
  });

  it('counts whole seconds', () => {
    expect(formatElapsed(-5)).toBe('0s');
    expect(formatElapsed(45_900)).toBe('45s');
    expect(formatElapsed(104_000)).toBe('1m 44s');
  });
});

function limit(status: 'allowed' | 'warning' | 'rejected', window = 'five_hour'): RunEvent {
  return { type: 'limit', status, window, usedPercent: 96, resetsAt: '2026-12-17T01:00:00.000Z' };
}

describe('limit warning', () => {
  const now = new Date('2026-12-17T00:30:00.000Z');

  it('warns from the last report, until the limit resets', () => {
    const close = logFrom([rec(1, limit('allowed')), rec(2, limit('warning'))]);
    expect(limitWarning(close, now)).toMatch(/^96% of your 5-hour usage limit is used\. It resets/);
    expect(limitWarning(close, new Date('2026-12-17T01:00:00.000Z'))).toBeNull();
    expect(limitWarning(addStored(close, [rec(3, limit('allowed'))]), now)).toBeNull();
    expect(limitWarning(EMPTY_LOG, now)).toBeNull();
  });

  it('names the weekly limit', () => {
    expect(limitWarning(logFrom([rec(1, limit('warning', 'seven_day'))]), now)).toContain(
      'weekly usage limit',
    );
  });
});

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

  it.each([
    [300, '<1s'],
    [45_000, '45s'],
    [59_400, '59s'],
    [59_900, '1m'],
    [192_000, '3m 12s'],
    [119_900, '2m'],
    [3_599_900, '1h'],
    [7_500_000, '2h 5m'],
    [86_390_000, '1d'],
    [97_200_000, '1d 3h'],
    [172_799_000, '2d'],
  ])('formats a long time of %i ms as %s', (ms, expected) => {
    expect(formatLongDuration(ms)).toBe(expected);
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

describe('the QA checklist in a message', () => {
  it('is not shown as JSON, complete or still streaming', () => {
    const message = (text: string): RunEvent => ({
      type: 'message',
      messageId: 'm1',
      text,
      parentToolUseId: null,
    });
    const shown = (log: Parameters<typeof runItems>[0]) =>
      runItems(log).map((item) => (item.kind === 'assistant' ? item.text : ''))[0];
    const complete = shown(logFrom([rec(1, message('Done.\n<qa>{"items":[]}</qa>'))]));
    expect(complete).toMatch(/^Done\.\n\*The manual checks are in the QA tab/);
    expect(complete).not.toContain('items');
    expect(shown(addDelta(EMPTY_LOG, 'm1', 'Done.\n<qa>{"items":[{"ti'))).not.toContain('items');
    expect(shown(logFrom([rec(1, message('Writes a <qa> tag.'))]))).toBe('Writes a <qa> tag.');
  });
});
