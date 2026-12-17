import {
  CommitRequest,
  PushRequest,
  type DiffFileContent,
  type GitSummary,
  type Update,
  type UpdateDiff,
} from '@factory/shared';
import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { Db } from '../db';
import { resolveInsideRoots } from '../fs/paths';
import { gitErrorLine, removeWorktree } from '../git/git';
import {
  MergeConflictError,
  MergeRefusedError,
  baseCheckout,
  commitAll,
  diffFiles,
  fileContent,
  listCommits,
  countCommits,
  mergeBase,
  mergeIntoBase,
  pickRemote,
  push,
  remoteRef,
  revParse,
  uncommittedPaths,
} from '../git/update-git';
import { HttpError, parseInput } from '../http/errors';
import type { RunManager } from '../runs/run-manager';
import { audit, getOwner, getSettings } from '../services/owner';
import { findUpdate, setUpdate, toUpdate } from '../services/updates';
import { REVIEWABLE } from './runs';

const IdParams = z.object({ id: z.coerce.number().int().positive() });
const FileQuery = z.object({ path: z.string().min(1).max(4096) });

export interface GitRoutesOptions {
  db: Db;
  runs: RunManager;
}

/**
 * The update's diff, commits, review approval, push and merge (design-v0.1 §5–6).
 * Push and merge are human actions behind a confirmation in the UI (ADR 0004).
 */
export async function gitRoutes(
  app: FastifyInstance,
  { db, runs }: GitRoutesOptions,
): Promise<void> {
  /** The update with its worktree and repo folder, both checked against the allowed roots. */
  function load(params: unknown) {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, params);
    const { update, repo } = findUpdate(db, owner.id, id);
    const repoPath = resolveInsideRoots(repo.path, getSettings(db, owner.id).allowedRoots);
    return { owner, id, update, repo, repoPath };
  }

  function worktreeOf(update: { key: string; worktreePath: string | null; branch: string | null }) {
    if (
      update.worktreePath === null ||
      update.branch === null ||
      !existsSync(update.worktreePath)
    ) {
      throw new HttpError('conflict', `${update.key} has no worktree.`);
    }
    return { worktree: update.worktreePath, branch: update.branch };
  }

  function refuseWhileRunning(update: { id: number; key: string }): void {
    if (runs.isUpdateBusy(update.id)) {
      throw new HttpError(
        'conflict',
        `An agent is working on ${update.key}. Wait for it or stop the run.`,
      );
    }
  }

  const gitFailure = (what: string, error: unknown) =>
    new HttpError('conflict', `${what}: ${gitErrorLine(error)}`);

  app.get('/api/updates/:id/diff', async (request): Promise<UpdateDiff> => {
    const { update, repo } = load(request.params);
    const { worktree, branch } = worktreeOf(update);
    try {
      const base = await mergeBase(worktree, repo.baseBranch);
      const [head, files, commits, behindBase] = await Promise.all([
        revParse(worktree, 'HEAD'),
        diffFiles(worktree, base),
        listCommits(worktree, `${base}..HEAD`),
        countCommits(worktree, `${base}..refs/heads/${repo.baseBranch}`),
      ]);
      return {
        baseBranch: repo.baseBranch,
        branch,
        mergeBase: base,
        head,
        files,
        commits,
        behindBase,
      };
    } catch (error) {
      throw gitFailure('Could not read the diff', error);
    }
  });

  app.get('/api/updates/:id/diff/file', async (request): Promise<DiffFileContent> => {
    const { update, repo } = load(request.params);
    const { path } = parseInput(FileQuery, request.query);
    const { worktree } = worktreeOf(update);
    const base = await mergeBase(worktree, repo.baseBranch).catch((error: unknown) => {
      throw gitFailure('Could not read the diff', error);
    });
    // Only files of the diff can be read: the path is matched, never joined as given.
    const file = (await diffFiles(worktree, base)).find((f) => f.path === path);
    if (!file) throw new HttpError('not_found', `${path} is not part of the diff`);
    return fileContent(worktree, base, file);
  });

  async function summary(
    update: ReturnType<typeof load>['update'],
    repo: ReturnType<typeof load>['repo'],
    repoPath: string,
  ): Promise<GitSummary> {
    if (update.branch === null) throw new HttpError('conflict', `${update.key} has no branch yet.`);
    const branch = update.branch;
    const base = repo.baseBranch;
    try {
      const remote = await pickRemote(repoPath);
      const branchRemote = remote ? await remoteRef(repoPath, remote.name, branch) : null;
      const baseRemote = remote ? await remoteRef(repoPath, remote.name, base) : null;
      const commits =
        update.state === 'merged'
          ? []
          : await listCommits(repoPath, `refs/heads/${base}..refs/heads/${branch}`);
      const worktreeExists = update.worktreePath !== null && existsSync(update.worktreePath);
      return {
        branch,
        baseBranch: base,
        remote: remote?.name ?? null,
        remoteUrl: remote?.url ?? null,
        branchOnRemote: branchRemote !== null,
        unpushed:
          branchRemote !== null
            ? await listCommits(repoPath, `${branchRemote}..refs/heads/${branch}`)
            : await listCommits(repoPath, `refs/heads/${base}..refs/heads/${branch}`),
        baseUnpushed:
          baseRemote !== null
            ? await listCommits(repoPath, `${baseRemote}..refs/heads/${base}`)
            : [],
        commits,
        baseCheckout: await baseCheckout(repoPath, base),
        uncommitted: worktreeExists ? (await uncommittedPaths(update.worktreePath!)).size : 0,
      };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw gitFailure('Could not read the git state', error);
    }
  }

  app.get('/api/updates/:id/git', async (request): Promise<GitSummary> => {
    const { update, repo, repoPath } = load(request.params);
    return summary(update, repo, repoPath);
  });

  /** The user commits what is in the worktree. A commit after approval sends the update back to review. */
  app.post('/api/updates/:id/commit', async (request): Promise<Update> => {
    const { owner, id, update, repo } = load(request.params);
    const { message } = parseInput(CommitRequest, request.body);
    refuseWhileRunning(update);
    if (!REVIEWABLE.has(update.state)) {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Commit once the agent is done.`,
      );
    }
    const { worktree } = worktreeOf(update);
    const files = (await uncommittedPaths(worktree)).size;
    if (files === 0) throw new HttpError('conflict', 'There is nothing to commit.');
    let sha: string;
    try {
      sha = await commitAll(worktree, message);
    } catch (error) {
      throw gitFailure('Could not commit', error);
    }
    const row = setUpdate(db, id, { state: 'in_review' });
    audit(db, owner.id, 'update.commit', `update:${id}`, { sha, files });
    return toUpdate(row, repo);
  });

  /** in_review → ready_to_merge. In M6 there is no QA step yet (Oscar's call, 2026-12-17). */
  app.post('/api/updates/:id/review/approve', async (request): Promise<Update> => {
    const { owner, id, update, repo } = load(request.params);
    refuseWhileRunning(update);
    if (update.state !== 'in_review' && update.state !== 'agent_done') {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Only an update in review can be approved.`,
      );
    }
    const { worktree } = worktreeOf(update);
    if ((await uncommittedPaths(worktree)).size > 0) {
      throw new HttpError(
        'conflict',
        'The worktree has uncommitted changes. Commit them before approving.',
      );
    }
    const head = await revParse(worktree, 'HEAD');
    const row = setUpdate(db, id, { state: 'ready_to_merge' });
    audit(db, owner.id, 'review.approve', `update:${id}`, { head });
    return toUpdate(row, repo);
  });

  /** Pushes the update's branch, or the base branch after the merge. Never forced. */
  app.post('/api/updates/:id/push', async (request): Promise<GitSummary> => {
    const { owner, id, update, repoPath, repo } = load(request.params);
    const { target } = parseInput(PushRequest, request.body);
    refuseWhileRunning(update);
    if (update.branch === null) throw new HttpError('conflict', `${update.key} has no branch yet.`);
    if (target === 'base' && update.state !== 'merged') {
      throw new HttpError('conflict', `Push ${repo.baseBranch} after merging ${update.key}.`);
    }
    const remote = await pickRemote(repoPath);
    if (remote === null) throw new HttpError('conflict', `${repo.name} has no remote to push to.`);
    const branch = target === 'base' ? repo.baseBranch : update.branch;
    try {
      await push(repoPath, remote.name, branch);
    } catch (error) {
      throw gitFailure(`Could not push ${branch}`, error);
    }
    audit(db, owner.id, 'git.push', `update:${id}`, { remote: remote.name, branch, target });
    return summary(update, repo, repoPath);
  });

  /** ready_to_merge → merged: merge commit into the base branch, then the worktree is removed. */
  app.post('/api/updates/:id/merge', async (request): Promise<Update> => {
    const { owner, id, update, repo, repoPath } = load(request.params);
    refuseWhileRunning(update);
    if (update.state !== 'ready_to_merge') {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Approve the code before merging.`,
      );
    }
    const { worktree, branch } = worktreeOf(update);
    if ((await uncommittedPaths(worktree)).size > 0) {
      throw new HttpError('conflict', 'The worktree has uncommitted changes. Commit them first.');
    }
    let result: { sha: string; checkout: string | null };
    try {
      result = await mergeIntoBase(
        repoPath,
        repo.baseBranch,
        branch,
        `Merge ${branch}: ${update.key} ${update.title}`,
      );
    } catch (error) {
      if (error instanceof MergeConflictError) {
        audit(db, owner.id, 'git.merge.conflict', `update:${id}`, { files: error.files });
        throw new HttpError(
          'conflict',
          `${branch} conflicts with ${repo.baseBranch} in ${error.files.join(', ')}. Nothing was changed. Resolve it on the branch, then merge again.`,
        );
      }
      if (error instanceof MergeRefusedError) throw new HttpError('conflict', error.message);
      throw gitFailure('Could not merge', error);
    }
    // The branch is merged and the worktree is clean: removing it loses nothing. The branch stays.
    let worktreeNote: string | null = null;
    try {
      await removeWorktree(repoPath, worktree);
    } catch (error) {
      worktreeNote = gitErrorLine(error);
    }
    const row = setUpdate(db, id, {
      state: 'merged',
      worktreePath: worktreeNote === null ? null : worktree,
    });
    audit(db, owner.id, 'git.merge', `update:${id}`, {
      sha: result.sha,
      base: repo.baseBranch,
      branch,
      checkout: result.checkout,
      worktreeNote,
    });
    return toUpdate(row, repo);
  });
}
