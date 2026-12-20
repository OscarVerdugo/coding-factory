import { FakeDriver, loadFixture, type FixtureName } from '@factory/engine';
import type { QaChecklist, QaState, Risk, Run, RunDetail, Spec, Update } from '@factory/shared';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect } from 'vitest';
import { git, makeApp, makeRepo, tempDir, type TestApp } from './helpers';

/** Shared by the tests that take an update through review, QA and merge with real git. */

// Commits made by the server use the user's git identity: give the tests one.
const ENV = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
};
/** Registers the git identity for the test file. */
export function useGitIdentity(): void {
  const saved: Record<string, string | undefined> = {};
  beforeAll(() => {
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

// These tests run real git (dozens of processes each, slow to spawn on Windows).
export const GIT_TIMEOUT_MS = 30_000;

export interface Ctx {
  t: TestApp;
  driver: FakeDriver;
  repo: string;
  update: Update;
  worktree: string;
}

/**
 * An update whose implement run has ended: in review, with its worktree. Runs play
 * `fixtures` in order, then `text-only`. `track` gets the app at once, to close it. The
 * risk is high unless `risk` says otherwise, so approving the code starts a `qa_gen` run.
 * `edit` changes the lines of a run, by its position.
 */
export async function inReview(
  track: (t: TestApp) => void,
  fixtures: FixtureName[] = ['text-only'],
  {
    risk = 'high',
    edit = (lines) => lines,
  }: { risk?: Risk; edit?: (lines: string[], run: number) => string[] } = {},
): Promise<Ctx> {
  const queue = [...fixtures];
  let started = 0;
  const driver = new FakeDriver(() => ({
    lines: edit(loadFixture(queue.shift() ?? 'text-only'), started++),
  }));
  const t = await makeApp(undefined, driver);
  track(t);
  const root = tempDir();
  const repo = makeRepo(root, 'shop');
  writeFileSync(join(repo, 'hours.js'), "export const HOURS = { mon: '8-18' };\n");
  writeFileSync(
    join(repo, 'old-name.js'),
    'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n',
  );
  writeFileSync(join(repo, 'gone.txt'), 'bye\n');
  git(repo, ['add', '.']);
  git(repo, ['commit', '-q', '-m', 'files']);

  await t.call({ method: 'PATCH', url: '/api/settings', payload: { allowedRoots: [root] } });
  const projectId = (
    await t.call({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Bakery', keyPrefix: 'BAK' },
    })
  ).json<{ id: number }>().id;
  const repoId = (
    await t.call({
      method: 'POST',
      url: `/api/projects/${projectId}/repos`,
      payload: { path: repo },
    })
  ).json<{ id: number }>().id;
  const { id } = (
    await t.call({
      method: 'POST',
      url: `/api/projects/${projectId}/updates`,
      payload: { title: 'Weekend hours', repoId },
    })
  ).json<Update>();
  await t.call({ method: 'PATCH', url: `/api/updates/${id}`, payload: { risk } });
  await t.call({ method: 'POST', url: `/api/updates/${id}/spec/start` });
  const spec = (await t.call({ method: 'GET', url: `/api/updates/${id}/spec` })).json<Spec>();
  await t.call({
    method: 'POST',
    url: `/api/updates/${id}/spec/approve`,
    payload: { hash: spec.hash },
  });
  const run = (await t.call({ method: 'POST', url: `/api/updates/${id}/run` })).json<Run>();
  await waitEnded(t, id, run.id);
  const update = (await t.call({ method: 'GET', url: `/api/updates/${id}` })).json<Update>();
  expect(update.state).toBe('in_review');
  return { t, driver, repo, update, worktree: update.worktreePath! };
}

/** The text-only fixture with another answer from the agent. */
export const answering = (lines: string[], text: string): string[] =>
  lines.map((line) => {
    const event = JSON.parse(line) as {
      type: string;
      result?: string;
      message?: { content: { type: string; text?: string }[] };
    };
    if (event.type === 'result') event.result = text;
    if (event.type === 'assistant') {
      for (const block of event.message!.content) if (block.type === 'text') block.text = text;
    }
    return JSON.stringify(event);
  });

export async function waitEnded(t: TestApp, updateId: number, runId: number): Promise<RunDetail> {
  for (let i = 0; i < 300; i++) {
    const d = (
      await t.call({ method: 'GET', url: `/api/updates/${updateId}/runs/${runId}` })
    ).json<RunDetail>();
    if (d.run.endedAt !== null) return d;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('run did not end');
}

/** What the agent would have done: one commit with an edit, a rename and a deletion. */
export function agentCommits(worktree: string): void {
  writeFileSync(join(worktree, 'hours.js'), "export const HOURS = { mon: '8-18', sat: '9-14' };\n");
  renameSync(join(worktree, 'old-name.js'), join(worktree, 'new-name.js'));
  rmSync(join(worktree, 'gone.txt'));
  git(worktree, ['add', '--all']);
  git(worktree, ['commit', '-q', '-m', 'Add Saturday hours']);
}

export const get = async <T>(t: TestApp, url: string) =>
  (await t.call({ method: 'GET', url })).json<T>();
export const post = (t: TestApp, url: string, payload: object = {}) =>
  t.call({ method: 'POST', url, payload });

/**
 * Approves the code, waits for the checklist (the `qa-gen` fixture must be next in the
 * queue) and passes every check: the update is then ready to merge.
 */
export async function passQa(t: TestApp, updateId: number): Promise<QaChecklist> {
  const res = await post(t, `/api/updates/${updateId}/review/approve`);
  expect(res.statusCode, res.body).toBe(200);
  const [run] = await get<Run[]>(t, `/api/updates/${updateId}/runs`);
  expect(run!.kind).toBe('qa_gen');
  await waitEnded(t, updateId, run!.id);
  const checklist = await get<QaChecklist>(t, `/api/updates/${updateId}/qa`);
  expect(checklist.items.length).toBeGreaterThan(0);
  let state: QaState | null = null;
  for (const item of checklist.items) {
    const passed = await post(t, `/api/updates/${updateId}/qa/items/${item.id}/result`, {
      status: 'passed',
    });
    expect(passed.statusCode, passed.body).toBe(200);
    state = passed.json<QaState>();
  }
  expect(state!.update.state).toBe('ready_to_merge');
  return state!.checklist;
}
