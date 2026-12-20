import { and, eq, isNotNull } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import type { Db } from '../db';
import { projects, repos, updates } from '../db/schema';
import { resolveInsideRoots } from '../fs/paths';
import { gitErrorLine, removeWorktree, runGit } from '../git/git';
import { findMergeCommit } from '../git/update-git';
import { audit, getOwner, getSettings } from './owner';
import { setUpdate } from './updates';

/**
 * Finishes merges that a previous server process left halfway. The merge commit changes the
 * files of the checkout, so when that checkout runs this server in watch mode, the server
 * restarts before it can record the merge or delete the worktree.
 *
 * Records the merges before it returns. Deleting worktrees can take a while: that goes on in
 * the returned `cleanup`, which never rejects.
 */
export async function recoverMerges(db: Db): Promise<{ cleanup: Promise<void> }> {
  const owner = getOwner(db);
  const inState = (state: 'ready_to_merge' | 'merged') =>
    db
      .select({ update: updates, repo: repos })
      .from(updates)
      .innerJoin(repos, eq(updates.repoId, repos.id))
      .innerJoin(projects, eq(updates.projectId, projects.id))
      .where(
        and(
          eq(projects.userId, owner.id),
          eq(updates.state, state),
          isNotNull(updates.worktreePath),
        ),
      )
      .all();
  const roots = getSettings(db, owner.id).allowedRoots;

  for (const { update, repo } of inState('ready_to_merge')) {
    if (update.branch === null) continue;
    try {
      const repoPath = resolveInsideRoots(repo.path, roots);
      const sha = await findMergeCommit(repoPath, repo.baseBranch, update.branch);
      if (sha === null) continue;
      setUpdate(db, update.id, { state: 'merged' });
      audit(db, owner.id, 'git.merge', `update:${update.id}`, {
        sha,
        base: repo.baseBranch,
        branch: update.branch,
        recovered: true,
      });
    } catch {
      // The repo cannot be read now (moved, not allowed): the update stays as it is.
    }
  }

  const cleanup = async (): Promise<void> => {
    for (const { update, repo } of inState('merged')) {
      const worktree = update.worktreePath!;
      try {
        const repoPath = resolveInsideRoots(repo.path, roots);
        if (existsSync(worktree)) await removeWorktree(repoPath, worktree);
        // The folder is gone, but git may still list it. Not listed: nothing to do.
        else {
          await runGit(repoPath, ['worktree', 'remove', '--force', worktree]).catch(() => '');
        }
        setUpdate(db, update.id, { worktreePath: null });
      } catch (error) {
        audit(db, owner.id, 'worktree.remove.failed', `update:${update.id}`, {
          worktree,
          error: gitErrorLine(error),
        });
      }
    }
  };
  return { cleanup: cleanup() };
}
