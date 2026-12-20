import { RunEvent } from '@factory/shared';
import { describe, expect, it } from 'vitest';
import type { FixtureName } from '../src/fake-driver';
import { loadFixture } from '../src/fake-driver';
import {
  exactRule,
  mapCliEvent,
  parseLine,
  readTurnResult,
  turnEndReason,
} from '../src/stream-json';

const FIXTURES: FixtureName[] = [
  'text-only',
  'tools',
  'budget',
  'interrupt',
  'resume-steer',
  'permission-rules',
  'spec-draft',
  'permission-allow',
  'permission-deny',
  'permission-interrupt',
  'qa-gen',
  'usage-limit',
];

function mapAll(name: FixtureName): RunEvent[] {
  return loadFixture(name).flatMap((line) => {
    const raw = parseLine(line);
    return raw === null ? [] : mapCliEvent(raw).events;
  });
}

describe('stream-json mapping (recorded fixtures)', () => {
  it.each(FIXTURES)('%s: every line parses and every event matches the RunEvent schema', (name) => {
    const lines = loadFixture(name);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(parseLine(line)).not.toBeNull();
    for (const event of mapAll(name)) expect(RunEvent.safeParse(event).success).toBe(true);
  });

  it('text-only: run.started, streamed text, the final message and per-turn usage', () => {
    const events = mapAll('text-only');
    expect(events[0]).toMatchObject({
      type: 'run.started',
      model: 'claude-haiku-5-5',
      claudeVersion: '2.1.351',
      permissionMode: 'acceptEdits',
      cwd: 'C:\\work\\toy',
    });
    const deltas = events.filter((e) => e.type === 'message.delta').map((e) => e.text);
    expect(deltas.join('')).toBe('hello from the factory');
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'message',
        text: 'hello from the factory',
        parentToolUseId: null,
      }),
    );
    const usage = events.find((e) => e.type === 'usage');
    expect(usage).toMatchObject({ outputTokens: 8, cacheRead: 15413, cacheWrite: 19641 });
    expect(usage?.type === 'usage' && usage.costUsdEstimate).toBeCloseTo(0.00408653, 8);
  });

  it('qa-gen: the structured answer is a StructuredOutput call and the turn result text', () => {
    const events = mapAll('qa-gen');
    expect(events[0]).toMatchObject({ type: 'run.started', permissionMode: 'plan' });
    const structured = events.find((e) => e.type === 'tool.call' && e.name === 'StructuredOutput');
    expect(structured?.type === 'tool.call' && structured.input).toMatchObject({
      items: expect.any(Array),
    });
    const result = loadFixture('qa-gen')
      .map((line) => parseLine(line))
      .map((raw) => (raw === null ? null : readTurnResult(raw)))
      .find((r) => r !== null);
    expect(result?.subtype).toBe('success');
    const answer = JSON.parse(result!.text!) as { items: { title: string }[] };
    expect(answer.items.length).toBeGreaterThan(0);
    expect(structured?.type === 'tool.call' && structured.input).toEqual(answer);
  });

  it('tools: tool calls, their results and a denied Bash command', () => {
    const events = mapAll('tools');
    const calls = events.filter((e) => e.type === 'tool.call');
    expect(calls.map((c) => c.name)).toEqual(['Read', 'Read', 'Edit', 'Bash']);
    const results = events.filter((e) => e.type === 'tool.result');
    expect(results).toHaveLength(4);
    const bash = calls[3];
    expect(bash?.type === 'tool.call' && bash.input).toMatchObject({
      command: 'node -e "console.log(40 + 2)"',
    });
    expect(results.find((r) => r.id === bash?.id)).toMatchObject({ ok: false });
    expect(results.find((r) => r.id === calls[0]?.id)).toMatchObject({ ok: true });
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'permission.denied', tool: 'Bash', toolUseId: bash?.id }),
    );
  });

  it('permission-rules: allowed commands run, deny rules and unlisted commands are denied', () => {
    const events = mapAll('permission-rules');
    const calls = events.filter((e) => e.type === 'tool.call');
    const command = (id: string) => {
      const call = calls.find((c) => c.id === id);
      return call?.type === 'tool.call' ? (call.input as { command: string }).command : '';
    };
    const denied = events.filter((e) => e.type === 'permission.denied');
    expect(denied.map((d) => command(d.toolUseId))).toEqual([
      'git remote -v',
      'git push origin main',
      'node -e "console.log(1)"',
    ]);
    // A deny rule has no decision_reason; the CLI's message explains it.
    expect(denied[0]).toMatchObject({
      reason: 'Permission to use Bash with command git remote -v has been denied.',
    });
    const ok = events.filter((e) => e.type === 'tool.result' && e.ok);
    expect(ok.map((r) => (r.type === 'tool.result' ? command(r.id) : ''))).toEqual([
      'git status --short',
      'node --test',
    ]);
  });

  it('streaming deltas are not kept raw; state-bearing events are', () => {
    const lines = loadFixture('text-only').map((line) => parseLine(line)!);
    const delta = lines.find((l) => l['type'] === 'stream_event')!;
    expect(mapCliEvent(delta).keepRaw).toBe(false);
    const result = lines.find((l) => l['type'] === 'result')!;
    expect(mapCliEvent(result).keepRaw).toBe(true);
  });

  it('turn results: success, budget and interrupt', () => {
    const result = (name: FixtureName) =>
      loadFixture(name)
        .map((line) => readTurnResult(parseLine(line)!))
        .filter((r) => r !== null);
    const [done] = result('text-only');
    expect(done).toMatchObject({ subtype: 'success', text: 'hello from the factory', numTurns: 1 });
    expect(turnEndReason(done!, false)).toBe('done');

    const [budget] = result('budget');
    expect(turnEndReason(budget!, false)).toBe('budget');
    expect(budget!.errors[0]).toContain('maximum budget');

    const [interrupted] = result('interrupt');
    expect(turnEndReason(interrupted!, false)).toBe('interrupted');
    expect(turnEndReason({ ...interrupted!, terminalReason: null }, true)).toBe('interrupted');
    expect(turnEndReason({ ...interrupted!, terminalReason: null }, false)).toBe('error');
  });

  it('names the model that did the work, not the one announced at the start', () => {
    const raw = loadFixture('text-only')
      .map(parseLine)
      .find((line) => line?.['type'] === 'result')!;
    raw['model_usage_since_last_result'] = {
      'claude-haiku-5-5': { costUSD: 0.25 },
      'claude-sonnet-5-5': { costUSD: 0.5 },
    };
    expect(mapCliEvent(raw).events.find((e) => e.type === 'usage')).toMatchObject({
      model: 'claude-sonnet-5-5',
      costUsdEstimate: 0.75,
    });
  });

  it('usage-limit: the limit is an error, although the CLI calls the result a success', () => {
    expect(mapAll('usage-limit').filter((e) => e.type === 'limit')).toEqual([
      {
        type: 'limit',
        status: 'warning',
        window: 'five_hour',
        usedPercent: 99,
        resetsAt: new Date(1797748800 * 1000).toISOString(),
      },
      expect.objectContaining({ status: 'rejected', usedPercent: 101 }),
    ]);
    const raw = parseLine(loadFixture('usage-limit').at(-1)!)!;
    const result = readTurnResult(raw)!;
    expect(result).toMatchObject({ subtype: 'success', isError: true });
    expect(result.errors).toEqual([expect.stringContaining('5-hour limit')]);
    expect(turnEndReason(result, false)).toBe('error');
  });

  it('limit: with extra usage the agent goes on, so it is only a warning', () => {
    const info = { status: 'rejected', isUsingOverage: true };
    expect(mapCliEvent({ type: 'rate_limit_event', rate_limit_info: info }).events).toEqual([
      { type: 'limit', status: 'warning', window: null, usedPercent: null, resetsAt: null },
    ]);
  });

  it('tools: says which tool call the agent is writing, live only', () => {
    const activity = mapAll('tools').filter((e) => e.type === 'activity' && e.kind === 'tool');
    expect(activity.map((e) => e.type === 'activity' && e.tool)).toEqual([
      'Read',
      'Read',
      'Edit',
      'Bash',
    ]);
  });

  it('resume: turn cost comes from the last turn, not the cumulative session total', () => {
    const results = loadFixture('resume-steer')
      .map((line) => readTurnResult(parseLine(line)!))
      .filter((r) => r !== null);
    expect(results).toHaveLength(2);
    // total_cost_usd in the fixture is 0.00763008 and 0.00915223 (whole session).
    expect(results[0]!.costUsd).toBeCloseTo(0.00354355, 8);
    expect(results[1]!.costUsd).toBeCloseTo(0.00152215, 8);
  });

  it('ignores blank lines and non-JSON output', () => {
    expect(parseLine('')).toBeNull();
    expect(parseLine('not json')).toBeNull();
    expect(parseLine('[1,2]')).toBeNull();
    expect(mapCliEvent({ type: 'something_new' })).toEqual({ events: [], keepRaw: true });
  });
});

describe('permission requests (--permission-prompt-tool stdio)', () => {
  it('permission-allow: maps can_use_tool with the exact rule; deny rules never ask', () => {
    const events = mapAll('permission-allow');
    const requests = events.filter((e) => e.type === 'permission.request');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      tool: 'Bash',
      input: { command: 'node -e "console.log(40+2)"' },
      reason: 'This command requires approval',
      rule: 'Bash(node -e "console.log(40+2)")',
    });
    expect(requests[0]!.type === 'permission.request' && requests[0]!.toolUseId).toMatch(/^toolu_/);
    // `git push` is in --disallowedTools: denied without asking the host.
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'permission.denied', tool: 'Bash' }),
    );
  });

  it('permission-interrupt: an interrupt during a request ends the turn as aborted_tools', () => {
    const lines = loadFixture('permission-interrupt').map((l) => parseLine(l)!);
    expect(lines.some((l) => l['type'] === 'control_cancel_request')).toBe(true);
    const result = readTurnResult(lines.find((l) => l['type'] === 'result')!)!;
    expect(result.terminalReason).toBe('aborted_tools');
    expect(turnEndReason(result, false)).toBe('interrupted');
  });

  it('exactRule: Bash rules are the literal command; other tools only without wildcards', () => {
    expect(exactRule('Bash', { command: 'npm ci' }, null)).toBe('Bash(npm ci)');
    expect(exactRule('Bash', { command: 'a\nb' }, null)).toBeNull();
    const suggest = (ruleContent: string) => [
      { type: 'addRules', behavior: 'allow', rules: [{ toolName: 'WebFetch', ruleContent }] },
    ];
    expect(exactRule('WebFetch', {}, suggest('domain:example.com'))).toBe(
      'WebFetch(domain:example.com)',
    );
    expect(exactRule('WebFetch', {}, suggest('domain:*'))).toBeNull();
    expect(exactRule('WebFetch', {}, null)).toBeNull();
  });
});
