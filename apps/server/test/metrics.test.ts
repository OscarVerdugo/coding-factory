import {
  UpdateMetrics,
  type QaStatus,
  type RunEvent,
  type RunKind,
  type UpdateListItem,
  type UpdateState,
} from '@factory/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  projects,
  qaItems,
  repos,
  runEvents,
  runs,
  updates,
  users,
} from '../src/db/schema';
import { GIT_TIMEOUT_MS, agentCommits, get, inReview, passQa, post, useGitIdentity } from './flow';
import { cleanupTemp, makeApp, type TestApp } from './helpers';

useGitIdentity();

const START = new Date('2026-12-18T10:00:00Z');
const after = (ms: number) => new Date(START.getTime() + ms);

let t: TestApp;
let ownerId: number;
let projectId: number;
let repoId: number;
let nextNumber: number;

afterEach(async () => {
  await t.close();
  cleanupTemp();
});

function addUpdate(state: UpdateState): number {
  const number = nextNumber++;
  return t.db
    .insert(updates)
    .values({ projectId, repoId, number, key: `BAK-${number}`, title: 'Weekend hours', state })
    .returning()
    .get().id;
}

/** A run that ended well, unless `values` says otherwise. */
function addRun(updateId: number, kind: RunKind, values: Partial<typeof runs.$inferInsert> = {}) {
  t.db
    .insert(runs)
    .values({
      updateId,
      kind,
      status: 'done',
      sessionId: 's1',
      costUsdEstimate: 0.5,
      numTurns: 4,
      durationMs: 60_000,
      startedAt: START,
      endedAt: after(60_000),
      ...values,
    })
    .run();
}

function log(
  updateId: number,
  action: string,
  details: Record<string, unknown> | null = null,
  values: Partial<typeof auditLog.$inferInsert> = {},
) {
  t.db
    .insert(auditLog)
    .values({
      userId: ownerId,
      actor: 'user',
      action,
      target: `update:${updateId}`,
      details,
      createdAt: START,
      ...values,
    })
    .run();
}

function addCheck(updateId: number, status: QaStatus): number {
  return t.db
    .insert(qaItems)
    .values({
      updateId,
      position: 0,
      title: 'Saturday shows',
      steps: ['Open the page'],
      expected: 'Sat 9-14',
      source: 'criterion',
      risk: 'low',
      status,
    })
    .returning()
    .get().id;
}

async function metrics(id: number): Promise<UpdateMetrics> {
  const res = await t.call({ method: 'GET', url: `/api/updates/${id}/metrics` });
  expect(res.statusCode, res.body).toBe(200);
  return UpdateMetrics.parse(res.json());
}

describe('metrics of an update', () => {
  beforeEach(async () => {
    t = await makeApp();
    nextNumber = 1;
    ownerId = t.db.select().from(users).get()!.id;
    projectId = t.db
      .insert(projects)
      .values({ userId: ownerId, name: 'Bakery', keyPrefix: 'BAK' })
      .returning()
      .get().id;
    repoId = t.db
      .insert(repos)
      .values({ projectId, path: 'C:\\shop', name: 'shop', baseBranch: 'main' })
      .returning()
      .get().id;
  });

  describe('runs', () => {
    it('adds up every run by kind, failed and stopped ones included', async () => {
      const id = addUpdate('in_review');
      addRun(id, 'fix', { costUsdEstimate: 0.25, numTurns: 3, durationMs: 30_000 });
      addRun(id, 'implement', { costUsdEstimate: 1, numTurns: 10, durationMs: 600_000 });
      addRun(id, 'implement', { status: 'error', numTurns: 2, durationMs: 20_000 });
      addRun(id, 'fix', { status: 'stopped', numTurns: 1, durationMs: 10_000 });
      expect((await metrics(id)).runs).toEqual({
        kinds: [
          {
            kind: 'implement',
            runs: 2,
            costUsdEstimate: 1.5,
            numTurns: 12,
            agentMs: 620_000,
            newTokens: null,
            limitPoints: null,
            missing: null,
            incomplete: 0,
          },
          {
            kind: 'fix',
            runs: 2,
            costUsdEstimate: 0.75,
            numTurns: 4,
            agentMs: 40_000,
            newTokens: null,
            limitPoints: null,
            missing: null,
            incomplete: 1,
          },
        ],
        total: {
          runs: 4,
          costUsdEstimate: 2.25,
          numTurns: 16,
          agentMs: 660_000,
          newTokens: null,
          limitPoints: null,
          missing: null,
          incomplete: 1,
        },
        fixes: 2,
        active: false,
      });
    });

    it('counts a run whose setup failed, without agent time and not as incomplete', async () => {
      const id = addUpdate('spec_approved');
      addRun(id, 'implement', {
        status: 'error',
        sessionId: null,
        costUsdEstimate: 0,
        numTurns: 0,
        durationMs: 4200,
      });
      expect((await metrics(id)).runs.kinds[0]).toMatchObject({
        runs: 1,
        agentMs: null,
        newTokens: null,
        limitPoints: null,
        missing: 'not_reached',
        incomplete: 0,
      });

      addRun(id, 'implement');
      expect((await metrics(id)).runs.kinds[0]).toMatchObject({
        runs: 2,
        costUsdEstimate: 0.5,
        numTurns: 4,
        agentMs: 60_000,
        newTokens: null,
        limitPoints: null,
        missing: null,
        incomplete: 0,
      });
    });

    it.each([
      ['no duration', { durationMs: null }, 60_000],
      ['a duration of 0', { durationMs: 0 }, 60_000],
      ['no turns', { numTurns: 0 }, 120_000],
      ['status stopped', { status: 'stopped' as const }, 120_000],
    ])('counts an ended run with %s as incomplete', async (_, values, agentMs) => {
      const id = addUpdate('in_review');
      addRun(id, 'implement');
      addRun(id, 'implement', values);
      expect((await metrics(id)).runs.total).toMatchObject({
        incomplete: 1,
        missing: null,
        agentMs,
      });
    });

    it('has null figures, not 0, when no run of a kind recorded them', async () => {
      const id = addUpdate('in_review');
      addRun(id, 'implement');
      addRun(id, 'fix', { status: 'error', costUsdEstimate: 0, numTurns: 0, durationMs: 0 });
      addRun(id, 'fix', { status: 'error', costUsdEstimate: 0, numTurns: 0, durationMs: null });
      const { kinds, total } = (await metrics(id)).runs;
      expect(kinds[1]).toEqual({
        kind: 'fix',
        runs: 2,
        costUsdEstimate: null,
        numTurns: null,
        agentMs: null,
        newTokens: null,
        limitPoints: null,
        missing: 'not_recorded',
        incomplete: 2,
      });
      expect(total).toMatchObject({ costUsdEstimate: 0.5, numTurns: 4, agentMs: 60_000 });
    });

    it('keeps a real cost of 0', async () => {
      const id = addUpdate('in_review');
      addRun(id, 'implement', { costUsdEstimate: 0 });
      expect((await metrics(id)).runs.total).toMatchObject({ costUsdEstimate: 0, missing: null });
    });

    it('says when a run is in progress, and that it has not reported yet', async () => {
      const id = addUpdate('running');
      addRun(id, 'implement', {
        status: 'running',
        costUsdEstimate: 0,
        numTurns: 0,
        durationMs: null,
        endedAt: null,
      });
      const { active, total } = (await metrics(id)).runs;
      expect(active).toBe(true);
      expect(total).toEqual({
        runs: 1,
        costUsdEstimate: null,
        numTurns: null,
        agentMs: null,
        newTokens: null,
        limitPoints: null,
        missing: 'not_reached',
        incomplete: 0,
      });
    });
  });

  describe('total time', () => {
    const MERGED = { createdAt: after(7_500_000) };

    it('goes from the start of the spec to the merge', async () => {
      const id = addUpdate('merged');
      log(id, 'update.create', null, { createdAt: after(-86_400_000) });
      log(id, 'update.spec.start');
      log(id, 'git.merge', { sha: 'abc' }, MERGED);
      expect((await metrics(id)).totalTime).toEqual({ ms: 7_500_000, missing: null });
    });

    it('is not recorded when the merge was recovered or an entry is missing', async () => {
      const recovered = addUpdate('merged');
      log(recovered, 'update.spec.start');
      log(recovered, 'git.merge', { sha: 'abc', recovered: true }, MERGED);
      const noMerge = addUpdate('merged');
      log(noMerge, 'update.spec.start');
      const noStart = addUpdate('merged');
      log(noStart, 'git.merge', { sha: 'abc' }, MERGED);
      for (const id of [recovered, noMerge, noStart]) {
        expect((await metrics(id)).totalTime).toEqual({ ms: null, missing: 'not_recorded' });
      }
    });

    it.each(['in_review', 'discarded'] as const)('is not merged in %s', async (state) => {
      const id = addUpdate(state);
      log(id, 'update.spec.start');
      expect((await metrics(id)).totalTime).toEqual({ ms: null, missing: 'not_merged' });
    });
  });

  describe('QA', () => {
    it('counts a check that failed twice and then passed once, also after regenerating', async () => {
      const id = addUpdate('ready_to_merge');
      const itemId = addCheck(id, 'passed');
      for (const status of ['failed', 'failed', 'passed']) {
        log(id, 'qa.item.result', { itemId, status });
      }
      expect((await metrics(id)).qa).toEqual({
        now: { passed: 1, failed: 0, pending: 0 },
        nowMissing: null,
        finishedWithoutChecks: false,
        failedOnce: 1,
        failedOnceMissing: null,
      });

      // Regenerating deletes the items, then adds new ones when the run ends.
      t.db.delete(qaItems).where(eq(qaItems.updateId, id)).run();
      t.db.update(updates).set({ state: 'qa' }).where(eq(updates.id, id)).run();
      expect((await metrics(id)).qa).toMatchObject({
        now: null,
        nowMissing: 'not_reached',
        failedOnce: 1,
      });
      addCheck(id, 'pending');
      expect((await metrics(id)).qa).toMatchObject({
        now: { passed: 0, failed: 0, pending: 1 },
        failedOnce: 1,
      });
    });

    it('tells apart no checks, not reached and not recorded', async () => {
      const finished = addUpdate('merged');
      log(finished, 'qa.complete', { items: 0 });
      expect((await metrics(finished)).qa).toEqual({
        now: { passed: 0, failed: 0, pending: 0 },
        nowMissing: null,
        finishedWithoutChecks: true,
        failedOnce: 0,
        failedOnceMissing: null,
      });

      const missing = (reason: string) => ({
        now: null,
        nowMissing: reason,
        finishedWithoutChecks: false,
        failedOnce: null,
        failedOnceMissing: reason,
      });
      expect((await metrics(addUpdate('in_review'))).qa).toEqual(missing('not_reached'));
      expect((await metrics(addUpdate('merged'))).qa).toEqual(missing('not_recorded'));
    });

    it('is open again when new code is approved after QA finished without checks', async () => {
      const id = addUpdate('qa');
      log(id, 'qa.complete', { items: 0 });
      expect((await metrics(id)).qa).toMatchObject({
        now: null,
        nowMissing: 'not_reached',
        finishedWithoutChecks: false,
      });
    });
  });

  it('answers 404 for an unknown update', async () => {
    const res = await t.call({ method: 'GET', url: '/api/updates/999/metrics' });
    expect(res.statusCode).toBe(404);
  });

  it('ignores the runs, checks and entries of other updates and other users', async () => {
    const id = addUpdate('merged');
    const before = await metrics(id);
    // An id that starts with the same digits: the target must match exactly.
    const other = t.db
      .insert(updates)
      .values({
        id: id * 10,
        projectId,
        repoId,
        number: 99,
        key: 'BAK-99',
        title: 'Other',
        state: 'merged',
      })
      .returning()
      .get().id;
    const stranger = t.db.insert(users).values({ name: 'other' }).returning().get().id;
    const targets: [number, number][] = [
      [other, ownerId],
      [id, stranger],
    ];
    for (const [target, userId] of targets) {
      log(target, 'update.spec.start', null, { userId });
      log(target, 'git.merge', { sha: 'abc' }, { userId, createdAt: after(1000) });
      log(target, 'qa.item.result', { itemId: 1, status: 'failed' }, { userId });
    }
    addRun(other, 'fix');
    addCheck(other, 'failed');
    expect(await metrics(id)).toEqual(before);
  });
});

describe('tokens and plan limit of a run', () => {
  it('come from the stored events, across a reset of the limit', async () => {
    t = await makeApp();
    nextNumber = 1;
    ownerId = t.db.select().from(users).get()!.id;
    projectId = t.db
      .insert(projects)
      .values({ userId: ownerId, name: 'Bakery', keyPrefix: 'BAK' })
      .returning()
      .get().id;
    repoId = t.db
      .insert(repos)
      .values({ projectId, path: 'C:\\shop', name: 'shop', baseBranch: 'main' })
      .returning()
      .get().id;
    const id = addUpdate('in_review');
    addRun(id, 'implement');
    addRun(id, 'fix');
    const [first, second] = t.db.select().from(runs).all();
    let seq = 0;
    const event = (runId: number, payload: RunEvent) =>
      t.db
        .insert(runEvents)
        .values({ runId, seq: ++seq, type: payload.type, payload, raw: null, createdAt: START })
        .run();
    const limit = (runId: number, usedPercent: number, resetsAt: string) =>
      event(runId, {
        type: 'limit',
        status: 'allowed',
        window: 'five_hour',
        usedPercent,
        resetsAt,
      });
    const usage = (runId: number) =>
      event(runId, {
        type: 'usage',
        inputTokens: 100,
        outputTokens: 5000,
        cacheRead: 90_000,
        cacheWrite: 2000,
        costUsdEstimate: 0.1,
      });
    limit(first!.id, 95, 'a');
    limit(first!.id, 98, 'a');
    limit(first!.id, 2, 'b');
    usage(first!.id);
    usage(first!.id);
    // One report alone does not say what the run used.
    limit(second!.id, 10, 'b');

    const { kinds, total } = (await metrics(id)).runs;
    expect(kinds[0]).toMatchObject({ kind: 'implement', newTokens: 4200, limitPoints: 5 });
    expect(kinds[1]).toMatchObject({ kind: 'fix', newTokens: null, limitPoints: null });
    expect(total).toMatchObject({ newTokens: 4200, limitPoints: 5 });
  });
});

describe('metrics of a real flow', { timeout: GIT_TIMEOUT_MS }, () => {
  it('has every figure once the update is merged', async () => {
    const ctx = await inReview((app) => (t = app), ['text-only', 'qa-gen']);
    const id = ctx.update.id;
    expect((await metrics(id)).totalTime.missing).toBe('not_merged');
    agentCommits(ctx.worktree);
    const { items } = await passQa(t, id);
    const merge = await post(t, `/api/updates/${id}/merge`);
    expect(merge.statusCode, merge.body).toBe(200);

    const result = await metrics(id);
    expect(result.totalTime.missing).toBeNull();
    expect(result.totalTime.ms).toBeGreaterThanOrEqual(0);
    expect(result.runs.kinds.map((k) => [k.kind, k.runs])).toEqual([
      ['implement', 1],
      ['qa_gen', 1],
    ]);
    const stored = await get<{ costUsdEstimate: number }[]>(t, `/api/updates/${id}/runs`);
    expect(result.runs.total.costUsdEstimate).toBeGreaterThan(0);
    expect(result.runs.total.costUsdEstimate).toBeCloseTo(
      stored.reduce((sum, run) => sum + run.costUsdEstimate, 0),
    );
    expect(result.qa).toMatchObject({
      now: { passed: items.length, failed: 0, pending: 0 },
      failedOnce: 0,
    });

    // The project page shows the same cost, and when it was merged.
    const list = `/api/projects/${ctx.update.projectId}/updates`;
    await post(t, list, { title: 'An idea', repoId: ctx.update.repoId });
    const [merged, idea] = await get<UpdateListItem[]>(t, list);
    expect(merged!.costUsdEstimate).toBeCloseTo(result.runs.total.costUsdEstimate!);
    expect(Date.parse(merged!.mergedAt!)).toBeGreaterThan(0);
    expect(merged!.activeRun).toBeNull();
    expect(idea).toMatchObject({ costUsdEstimate: null, mergedAt: null, activeRun: null });
  });
});
