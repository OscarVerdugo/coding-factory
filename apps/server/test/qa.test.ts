import type { FixtureName } from '@factory/engine';
import type { GitSummary, QaChecklist, QaRunResponse, QaState, Run, Update } from '@factory/shared';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseQaOutput, QA_JSON_SCHEMA } from '../src/routes/qa';
import {
  GIT_TIMEOUT_MS,
  agentCommits,
  answering,
  get,
  inReview as flowInReview,
  post,
  useGitIdentity,
  waitEnded,
  type Ctx,
} from './flow';
import { cleanupTemp, git, type TestApp } from './helpers';

useGitIdentity();

let t: TestApp | null = null;
afterEach(async () => {
  await t?.close();
  t = null;
  cleanupTemp();
});

const inReview = (fixtures?: FixtureName[]): Promise<Ctx> =>
  flowInReview((app) => (t = app), fixtures);

const qa = (t: TestApp, id: number) => get<QaChecklist>(t, `/api/updates/${id}/qa`);
const result = (t: TestApp, id: number, itemId: number, body: object) =>
  post(t, `/api/updates/${id}/qa/items/${itemId}/result`, body);
const state = async (t: TestApp, id: number) => (await get<Update>(t, `/api/updates/${id}`)).state;

/** In review with the agent's commit, then approved: the checklist is written. */
async function inQa(fixtures: FixtureName[] = ['text-only', 'qa-gen']): Promise<Ctx> {
  const ctx = await inReview(fixtures);
  agentCommits(ctx.worktree);
  const res = await post(ctx.t, `/api/updates/${ctx.update.id}/review/approve`);
  expect(res.statusCode, res.body).toBe(200);
  expect(res.json<Update>().state).toBe('qa');
  const [run] = await get<Run[]>(ctx.t, `/api/updates/${ctx.update.id}/runs`);
  await waitEnded(ctx.t, ctx.update.id, run!.id);
  return ctx;
}

describe('QA output', () => {
  it('accepts only a checklist that matches the schema', () => {
    const item = {
      title: 'Saturday shows on the home page',
      steps: ['Open index.html'],
      expected: 'Sat 9-14 is listed',
      source: 'criterion',
      risk: 'low',
    };
    expect(parseQaOutput(JSON.stringify({ items: [item] }))?.items).toHaveLength(1);
    expect(parseQaOutput(JSON.stringify({ items: [] }))?.items).toEqual([]);
    expect(parseQaOutput(JSON.stringify({ items: [{ ...item, risk: 'huge' }] }))).toBeNull();
    expect(parseQaOutput(JSON.stringify({ items: [{ ...item, steps: [] }] }))).toBeNull();
    expect(parseQaOutput('hello from the factory')).toBeNull();
    expect(parseQaOutput(null)).toBeNull();
    // The CLI rejects the 2020-12 meta-schema key.
    expect(QA_JSON_SCHEMA).not.toHaveProperty('$schema');
    expect(QA_JSON_SCHEMA).toMatchObject({ type: 'object', required: ['items'] });
  });
});

const check = (title: string) => ({
  title,
  steps: ['Open index.html'],
  expected: 'Sat 9-14 is listed',
  source: 'criterion',
  risk: 'low',
});
const checklistBlock = (...titles: string[]) =>
  `Done.\n<qa>\n${JSON.stringify({ items: titles.map(check) })}\n</qa>`;

describe('checklist from the agent that wrote the code', { timeout: GIT_TIMEOUT_MS }, () => {
  /** Low risk, approved; `answers` are the agent's final messages, run by run. */
  async function lowRisk(...answers: string[]): Promise<Ctx> {
    const ctx = await flowInReview((app) => (t = app), [], {
      risk: 'low',
      edit: (lines, run) => answering(lines, answers[run] ?? 'Done.'),
    });
    agentCommits(ctx.worktree);
    return ctx;
  }
  const approve = async ({ t, update }: Ctx) => {
    const res = await post(t, `/api/updates/${update.id}/review/approve`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Update>().state).toBe('qa');
  };
  const kinds = async ({ t, update }: Ctx) =>
    (await get<Run[]>(t, `/api/updates/${update.id}/runs`)).map((r) => r.kind);

  it('is saved when the run ends, with no separate QA run', async () => {
    const ctx = await lowRisk(checklistBlock('Saturday shows'));
    expect(JSON.stringify(ctx.driver.processes[0]!.stdin[0])).toContain('<qa>');
    await approve(ctx);
    expect(await kinds(ctx)).toEqual(['implement']);
    const list = await qa(ctx.t, ctx.update.id);
    expect(list).toMatchObject({ generating: false, problem: null });
    expect(list.items.map((i) => [i.title, i.status])).toEqual([['Saturday shows', 'pending']]);
  });

  it('an empty checklist is an answer; a missing or invalid one offers to generate it', async () => {
    const empty = await lowRisk(checklistBlock());
    await approve(empty);
    expect(await qa(empty.t, empty.update.id)).toMatchObject({ items: [], problem: null });
    await empty.t.close();

    const invalid = await lowRisk('Done.\n<qa>{"items":[{"title":"x"}]}</qa>');
    await approve(invalid);
    expect(await kinds(invalid)).toEqual(['implement']);
    expect((await qa(invalid.t, invalid.update.id)).problem).toMatch(/without a valid checklist/);
  });

  it('a fix replaces it and keeps the checks of the user, or leaves it as it was', async () => {
    const ctx = await lowRisk(checklistBlock('Old'), 'Fixed.', checklistBlock('New'));
    const { t, update } = ctx;
    await approve(ctx);
    await post(t, `/api/updates/${update.id}/qa/items`, {
      title: 'Mine',
      steps: [],
      expected: '',
      risk: 'low',
    });
    const fix = async () => {
      const res = await post(t, `/api/updates/${update.id}/review/request-changes`, {
        comment: 'Change it.',
      });
      await waitEnded(t, update.id, res.json<Run>().id);
      return (await qa(t, update.id)).items.map((i) => i.title);
    };
    expect(await fix()).toEqual(['Old', 'Mine']);
    expect(await fix()).toEqual(['Mine', 'New']);
  });

  it('is not asked for with high risk', async () => {
    const { driver } = await inReview();
    expect(JSON.stringify(driver.processes[0]!.stdin[0])).not.toContain('<qa>');
  });
});

describe('QA checklist', { timeout: GIT_TIMEOUT_MS }, () => {
  it('approving the code runs a read-only qa_gen that writes the checklist', async () => {
    const { t, driver, update } = await inQa();
    const runs = await get<Run[]>(t, `/api/updates/${update.id}/runs`);
    expect(runs.map((r) => r.kind)).toEqual(['qa_gen', 'implement']);
    expect(runs[0]).toMatchObject({ status: 'done', endMessage: null });

    const args = driver.processes[1]!.args;
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('plan');
    expect(JSON.parse(args[args.indexOf('--json-schema') + 1]!)).toEqual(QA_JSON_SCHEMA);
    expect(args.slice(args.indexOf('--disallowedTools') + 1)).toEqual(
      expect.arrayContaining(['Edit', 'Write', 'Bash(git push:*)']),
    );
    const detail = await waitEnded(t, update.id, runs[0]!.id);
    const prompt = detail.events[0]!.event;
    const text = prompt.type === 'user.message' ? prompt.text : '';
    expect(text).toContain('git diff ');
    expect(text).toContain('- hours.js');
    expect(text).toContain('<spec>');

    const checklist = await qa(t, update.id);
    expect(checklist).toMatchObject({ generating: false, current: true });
    expect(checklist.items.length).toBeGreaterThan(0);
    for (const item of checklist.items) {
      expect(item).toMatchObject({ status: 'pending', note: '' });
      expect(['criterion', 'diff']).toContain(item.source);
    }
    expect(await state(t, update.id)).toBe('qa');
  });

  it('the last pass makes the update ready to merge; a failure needs a note and takes it back', async () => {
    const { t, update } = await inQa();
    const [first, ...rest] = (await qa(t, update.id)).items;
    for (const item of rest) await result(t, update.id, item.id, { status: 'passed' });
    expect(await state(t, update.id)).toBe('qa');

    const pass = await result(t, update.id, first!.id, { status: 'passed', note: 'Fine on Edge' });
    expect(pass.json<QaState>().update.state).toBe('ready_to_merge');

    expect((await result(t, update.id, first!.id, { status: 'failed' })).statusCode).toBe(400);
    const fail = await result(t, update.id, first!.id, {
      status: 'failed',
      note: 'Sat is missing on mobile',
    });
    expect(fail.statusCode, fail.body).toBe(200);
    const failed = fail.json<QaState>();
    expect(failed.update.state).toBe('qa');
    expect(failed.checklist.items[0]).toMatchObject({
      status: 'failed',
      note: 'Sat is missing on mobile',
    });
  });

  it('the user adds, edits and deletes checks; a new check reopens QA', async () => {
    const { t, update } = await inQa();
    for (const item of (await qa(t, update.id)).items) {
      await result(t, update.id, item.id, { status: 'passed' });
    }
    expect(await state(t, update.id)).toBe('ready_to_merge');

    const added = await post(t, `/api/updates/${update.id}/qa/items`, {
      title: 'Print the page',
      steps: ['Open index.html', 'Print preview'],
      expected: 'Hours fit on one page',
      risk: 'low',
    });
    expect(added.statusCode, added.body).toBe(201);
    const body = added.json<QaState>();
    expect(body.update.state).toBe('qa');
    const mine = body.checklist.items.at(-1)!;
    expect(mine).toMatchObject({ source: 'user', status: 'pending', title: 'Print the page' });

    const edited = await t.call({
      method: 'PUT',
      url: `/api/updates/${update.id}/qa/items/${mine.id}`,
      payload: { title: 'Print preview', steps: [], expected: '', risk: 'medium' },
    });
    expect(edited.json<QaState>().checklist.items.at(-1)).toMatchObject({
      title: 'Print preview',
      risk: 'medium',
    });
    const deleted = await t.call({
      method: 'DELETE',
      url: `/api/updates/${update.id}/qa/items/${mine.id}`,
    });
    expect(deleted.json<QaState>().update.state).toBe('ready_to_merge');
    expect(
      (await t.call({ method: 'DELETE', url: `/api/updates/${update.id}/qa/items/${mine.id}` }))
        .statusCode,
    ).toBe(404);
  });

  it('a code change resets QA to pending and keeps the checks; the same code keeps the results', async () => {
    const { t, update, worktree } = await inQa();
    for (const item of (await qa(t, update.id)).items) {
      await result(t, update.id, item.id, { status: 'passed', note: 'ok' });
    }
    expect(await state(t, update.id)).toBe('ready_to_merge');
    const ids = (await qa(t, update.id)).items.map((i) => i.id);

    // Approving again without a code change keeps the results.
    const commitless = await post(t, `/api/updates/${update.id}/review/request-changes`, {
      comment: 'Only explain the change, do not edit.',
    });
    await waitEnded(t, update.id, commitless.json<Run>().id);
    expect(await state(t, update.id)).toBe('in_review');
    const again = await post(t, `/api/updates/${update.id}/review/approve`);
    expect(again.json<Update>().state).toBe('ready_to_merge');

    // A commit sends it back to review; approving the new code resets every check.
    writeFileSync(join(worktree, 'hours.js'), "export const HOURS = { mon: '8-17' };\n");
    const commit = await post(t, `/api/updates/${update.id}/commit`, { message: 'Mon until 17' });
    expect(commit.json<Update>().state).toBe('in_review');
    expect((await qa(t, update.id)).current).toBe(false);
    const reapproved = await post(t, `/api/updates/${update.id}/review/approve`);
    expect(reapproved.json<Update>().state).toBe('qa');
    const reset = await qa(t, update.id);
    expect(reset.items.map((i) => i.id)).toEqual(ids);
    expect(reset.items.every((i) => i.status === 'pending')).toBe(true);
    expect(reset.current).toBe(true);
    // No new checklist was generated: the runs are implement, qa_gen and the fix.
    expect((await get<Run[]>(t, `/api/updates/${update.id}/runs`)).map((r) => r.kind)).toEqual([
      'fix',
      'qa_gen',
      'implement',
    ]);
  });

  it('merge stays blocked until QA passes, and refuses code that changed after it', async () => {
    const { t, update, worktree } = await inQa();
    expect((await post(t, `/api/updates/${update.id}/merge`)).statusCode).toBe(409);
    for (const item of (await qa(t, update.id)).items) {
      await result(t, update.id, item.id, { status: 'passed' });
    }
    expect(await state(t, update.id)).toBe('ready_to_merge');

    // A commit made outside the app, in the worktree.
    writeFileSync(join(worktree, 'hours.js'), "export const HOURS = { mon: '6-12' };\n");
    git(worktree, ['commit', '-q', '-am', 'Sneaky change']);
    const merge = await post(t, `/api/updates/${update.id}/merge`);
    expect(merge.statusCode).toBe(409);
    expect(merge.json<{ message: string }>().message).toMatch(/changed after QA passed/);
    expect((await qa(t, update.id)).current).toBe(false);
    const [item] = (await qa(t, update.id)).items;
    const refused = await result(t, update.id, item!.id, { status: 'passed' });
    expect(refused.statusCode).toBe(409);

    // The way out: approve the new code, which resets QA. The same code is not approved twice.
    const summary = () => get<GitSummary>(t, `/api/updates/${update.id}/git`);
    expect((await summary()).changedSinceApproval).toBe(true);
    const again = await post(t, `/api/updates/${update.id}/review/approve`);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<Update>().state).toBe('qa');
    expect((await summary()).changedSinceApproval).toBe(false);
    const reset = await qa(t, update.id);
    expect(reset.current).toBe(true);
    expect(reset.items.every((i) => i.status === 'pending')).toBe(true);
    expect((await post(t, `/api/updates/${update.id}/review/approve`)).statusCode).toBe(409);
  });

  it('sends the failed checks to the agent in one fix run that resumes its session', async () => {
    const { t, driver, update } = await inQa(['text-only', 'qa-gen', 'text-only']);
    const [a, b] = (await qa(t, update.id)).items;
    expect((await post(t, `/api/updates/${update.id}/qa/send-failures`)).statusCode).toBe(409);
    await result(t, update.id, a!.id, { status: 'failed', note: 'Sat shows 9-13' });
    if (b) await result(t, update.id, b.id, { status: 'failed', note: 'Test name is wrong' });

    const res = await post(t, `/api/updates/${update.id}/qa/send-failures`);
    expect(res.statusCode, res.body).toBe(201);
    const { run, update: running } = res.json<QaRunResponse>();
    expect(run.kind).toBe('fix');
    expect(running.state).toBe('running');
    const detail = await waitEnded(t, update.id, run.id);
    const prompt = detail.events[0]!.event;
    const text = prompt.type === 'user.message' ? prompt.text : '';
    expect(text).toContain('What the user saw: Sat shows 9-13');
    expect(text).toContain(`Check: ${a!.title}`);

    // It resumes the session that wrote the code, not the QA session.
    const runs = await get<Run[]>(t, `/api/updates/${update.id}/runs`);
    const implement = runs.find((r) => r.kind === 'implement')!;
    const args = driver.processes[2]!.args;
    expect(args[args.indexOf('--resume') + 1]).toBe(implement.sessionId);
    expect(await state(t, update.id)).toBe('in_review');
  });

  it('explains an answer without a checklist; the user can finish QA or generate again', async () => {
    const { t, update } = await inQa(['text-only', 'text-only', 'qa-gen']);
    const [genRun] = await get<Run[]>(t, `/api/updates/${update.id}/runs`);
    expect(genRun!.endMessage).toBe(
      'The agent did not answer with a valid checklist. Add the checks by hand, or generate it again.',
    );
    expect((await qa(t, update.id)).items).toEqual([]);

    const regenerated = await post(t, `/api/updates/${update.id}/qa/generate`);
    expect(regenerated.statusCode, regenerated.body).toBe(201);
    const { run } = regenerated.json<QaRunResponse>();
    expect(run.kind).toBe('qa_gen');
    await waitEnded(t, update.id, run.id);
    const items = (await qa(t, update.id)).items;
    expect(items.length).toBeGreaterThan(0);

    for (const item of items) {
      await t.call({ method: 'DELETE', url: `/api/updates/${update.id}/qa/items/${item.id}` });
    }
    const done = await post(t, `/api/updates/${update.id}/qa/complete`);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json<QaState>().update.state).toBe('ready_to_merge');
  });

  it('says that the usage limit stopped the checklist, until one is written', async () => {
    const { t, update } = await inQa(['text-only', 'usage-limit', 'qa-gen']);
    const [genRun] = await get<Run[]>(t, `/api/updates/${update.id}/runs`);
    expect(genRun!.status).toBe('error');
    const checklist = await qa(t, update.id);
    expect(checklist.items).toEqual([]);
    expect(checklist.problem).toMatch(/usage limit was reached/);

    const regenerated = await post(t, `/api/updates/${update.id}/qa/generate`);
    await waitEnded(t, update.id, regenerated.json<QaRunResponse>().run.id);
    expect((await qa(t, update.id)).problem).toBeNull();
  });

  it('refuses checklist changes outside QA', async () => {
    const { t, update } = await inReview();
    const add = await post(t, `/api/updates/${update.id}/qa/items`, {
      title: 'x',
      steps: [],
      expected: '',
      risk: 'low',
    });
    expect(add.statusCode).toBe(409);
    expect((await post(t, `/api/updates/${update.id}/qa/generate`)).statusCode).toBe(409);
    expect((await post(t, `/api/updates/${update.id}/qa/complete`)).statusCode).toBe(409);
  });
});
