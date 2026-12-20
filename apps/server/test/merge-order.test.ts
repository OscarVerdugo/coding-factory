import type { GitSummary, QaChecklist, Update } from '@factory/shared';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as GitModule from '../src/git/git';
import { GIT_TIMEOUT_MS, agentCommits, get, inReview, passQa, post, useGitIdentity } from './flow';
import { cleanupTemp, type TestApp } from './helpers';

/** Runs in place of the real removal, while the merge request waits for it. */
const removal = vi.hoisted(() => ({ run: null as ((path: string) => Promise<void>) | null }));

vi.mock('../src/git/git', async (importOriginal) => ({
  ...(await importOriginal<typeof GitModule>()),
  removeWorktree: (_repo: string, path: string) => removal.run!(path),
}));

useGitIdentity();

let t: TestApp | null = null;
afterEach(async () => {
  await t?.close();
  t = null;
  cleanupTemp();
});

async function ready() {
  const ctx = await inReview((app) => (t = app), ['text-only', 'qa-gen']);
  agentCommits(ctx.worktree);
  await passQa(ctx.t, ctx.update.id);
  return ctx;
}

describe('worktree removal after a merge', { timeout: GIT_TIMEOUT_MS }, () => {
  it('shows the update as merged while the folder is being deleted', async () => {
    const { t, update } = await ready();
    const url = `/api/updates/${update.id}`;
    let seen: unknown;
    removal.run = async (path) => {
      // Half deleted: the folder exists but is no longer a repository.
      rmSync(join(path, '.git'));
      seen = {
        state: (await get<Update>(t, url)).state,
        uncommitted: (await get<GitSummary>(t, `${url}/git`)).uncommitted,
        qaCurrent: (await get<QaChecklist>(t, `${url}/qa`)).current,
        diff: (await get<{ message: string }>(t, `${url}/diff`)).message,
      };
    };
    const res = await post(t, `${url}/merge`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Update>()).toMatchObject({ state: 'merged', worktreePath: null });
    expect(seen).toEqual({
      state: 'merged',
      uncommitted: 0,
      qaCurrent: true,
      diff: `${update.key} has no worktree.`,
    });
  });

  it('keeps the merge and the worktree path when the folder cannot be deleted', async () => {
    const { t, update, worktree } = await ready();
    removal.run = () => Promise.reject(new Error('EBUSY: file in use'));
    const res = await post(t, `/api/updates/${update.id}/merge`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Update>()).toMatchObject({ state: 'merged', worktreePath: worktree });
  });
});
