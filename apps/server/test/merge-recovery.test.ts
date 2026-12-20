import type { Update } from '@factory/shared';
import { eq } from 'drizzle-orm';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { auditLog, updates } from '../src/db/schema';
import { recoverMerges } from '../src/services/merge-recovery';
import { GIT_TIMEOUT_MS, agentCommits, get, inReview, passQa, post, useGitIdentity } from './flow';
import { cleanupTemp, git, type TestApp } from './helpers';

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
  const read = () => get<Update>(ctx.t, `/api/updates/${ctx.update.id}`);
  return { ...ctx, read };
}

describe('merges a restart left halfway', { timeout: GIT_TIMEOUT_MS }, () => {
  it('records a merge that was done but not saved, then removes the worktree', async () => {
    const { t, update, repo, worktree, read } = await ready();
    // What the merge route does before the server is killed.
    git(repo, ['merge', '-q', '--no-ff', '--no-edit', update.branch!]);
    const sha = git(repo, ['rev-parse', 'HEAD']).trim();

    const { cleanup } = await recoverMerges(t.db);
    expect((await read()).state).toBe('merged');
    await cleanup;
    expect(await read()).toMatchObject({ state: 'merged', worktreePath: null });
    expect(existsSync(worktree)).toBe(false);
    expect(git(repo, ['branch', '--list', update.branch!])).toContain(update.branch!);
    const entry = t.db.select().from(auditLog).where(eq(auditLog.action, 'git.merge')).get();
    expect(entry?.details).toMatchObject({ sha, recovered: true });
  });

  it('leaves an update alone when its branch tip was not merged', async () => {
    const { t, update, repo, worktree, read } = await ready();
    git(repo, ['merge', '-q', '--no-ff', '--no-edit', update.branch!]);
    git(worktree, ['commit', '-q', '--allow-empty', '-m', 'Later work']);
    await (
      await recoverMerges(t.db)
    ).cleanup;
    expect(await read()).toMatchObject({ state: 'ready_to_merge', worktreePath: worktree });
    expect(existsSync(worktree)).toBe(true);
    expect((await post(t, `/api/updates/${update.id}/merge`)).statusCode).toBe(200);
  });

  it.each(['half deleted', 'gone'])('finishes a cleanup whose folder is %s', async (how) => {
    const { t, update, repo, worktree, read } = await ready();
    git(repo, ['merge', '-q', '--no-ff', '--no-edit', update.branch!]);
    t.db.update(updates).set({ state: 'merged' }).where(eq(updates.id, update.id)).run();
    rmSync(how === 'gone' ? worktree : join(worktree, '.git'), { recursive: true });
    await (
      await recoverMerges(t.db)
    ).cleanup;
    expect(await read()).toMatchObject({ state: 'merged', worktreePath: null });
    expect(existsSync(worktree)).toBe(false);
    expect(git(repo, ['worktree', 'list'])).not.toContain(update.key);
  });
});
