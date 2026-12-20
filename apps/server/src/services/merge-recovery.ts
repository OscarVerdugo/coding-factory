import { and, eq, isNotNull } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import type { Db } from '../db';
import { projects, repos, updates } from '../db/schema';
import { resolveInsideRoots } from '../fs/paths';
import { gitErrorLine, removeWorktree, runGit } from '../git/git';
import { findMergeCommit } from '../git/update-git';
import { audit, getOwner, getSettings } from './owner';
import { setTargetWorktree, setUpdate, updateTargets } from './updates';

/**
 * Finishes merges that a previous server process left halfway. The merge commit changes the
 * files of the checkout, so when that checkout runs this server in watch mode, the server
 * restarts before it can record the merge or delete the worktree. A multi-repo update
 * (ADR 0011) counts as merged only when every one of its repos is.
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
      const merges: { repo: string; sha: string }[] = [];
      for (const target of updateTargets(db, update, repo)) {
        if (target.branch === null) break;
        const repoPath = resolveInsideRoots(target.repo.path, roots);
        const sha = await findMergeCommit(repoPath, target.repo.baseBranch, target.branch);
        if (sha === null) break;
        merges.push({ repo: target.repo.name, sha });
      }
      const all = updateTargets(db, update, repo).length;
      if (merges.length < all) continue;
      setUpdate(db, update.id, { state: 'merged' });
      audit(db, owner.id, 'git.merge', `update:${update.id}`, {
        sha: merges[0]!.sha,
        base: repo.baseBranch,
        branch: update.branch,
        recovered: true,
        ...(all > 1 ? { repos: merges } : {}),
      });
    } catch {
      // The repo cannot be read now (moved, not allowed): the update stays as it is.
    }
  }

  const cleanup = async (): Promise<void> => {
    for (const { update, repo } of inState('merged')) {
      // Linked repos first, the main one last: the main worktree marks the update as pending.
      for (const target of updateTargets(db, update, repo).reverse()) {
        const worktree = target.worktreePath;
        if (worktree === null) continue;
        try {
          const repoPath = resolveInsideRoots(target.repo.path, roots);
          if (existsSync(worktree)) await removeWorktree(repoPath, worktree);
          // The folder is gone, but git may still list it. Not listed: nothing to do.
          else {
            await runGit(repoPath, ['worktree', 'remove', '--force', worktree]).catch(() => '');
          }
          setTargetWorktree(db, update.id, target, { worktreePath: null });
        } catch (error) {
          audit(db, owner.id, 'worktree.remove.failed', `update:${update.id}`, {
            worktree,
            error: gitErrorLine(error),
          });
        }
      }
    }
  };
  return { cleanup: cleanup() };
}
