import {
  CommitRequest,
  PushRequest,
  RepoQuery,
  type DiffFileContent,
  type GitSummary,
  type Update,
  type UpdateDiff,
} from '@factory/shared';
import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { Db } from '../db';
import { gitErrorLine, removeWorktree } from '../git/git';
import {
  MergeConflictError,
  MergeRefusedError,
  baseCheckout,
  canMerge,
  commitAll,
  diffFiles,
  fileContent,
  findMergeCommit,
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
import type { SkillStore } from '../skills/skill-store';
import { audit, getOwner } from '../services/owner';
import {
  codeHash,
  findUpdate,
  resolveTargets,
  setTargetWorktree,
  setUpdate,
  toUpdate,
  type ResolvedTarget,
} from '../services/updates';
import { listQa, qaPassed, resetQa } from '../services/qa';
import { separateQa, startQaGen } from './qa';
import { REVIEWABLE } from './runs';

/** States after the code was approved: QA is bound to the approved code. */
const APPROVED: ReadonlySet<string> = new Set(['qa', 'ready_to_merge']);

const IdParams = z.object({ id: z.coerce.number().int().positive() });
const FileQuery = RepoQuery.extend({ path: z.string().min(1).max(4096) });

export interface GitRoutesOptions {
  db: Db;
  runs: RunManager;
  skills: SkillStore;
}

/**
 * The update's diff, commits, review approval, push and merge (design-v0.1 §5–6).
 * Push and merge are human actions behind a confirmation in the UI (ADR 0004).
 */
export async function gitRoutes(
  app: FastifyInstance,
  { db, runs, skills }: GitRoutesOptions,
): Promise<void> {
  /** The update and its repo, owned by the user. Repo folders are checked in `targetsOf`. */
  function load(params: unknown) {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, params);
    const { update, repo } = findUpdate(db, owner.id, id);
    return { owner, id, update, repo };
  }

  /** Every repo of the update, main first, with folders checked against the allowed roots. */
  function targetsOf({ owner, update, repo }: ReturnType<typeof load>): ResolvedTarget[] {
    return resolveTargets(db, owner.id, update, repo);
  }

  /** The repo of the update that a request names; the main repo by default. */
  function pick(
    update: { key: string },
    targets: ResolvedTarget[],
    repoId: number | undefined,
  ): ResolvedTarget {
    if (repoId === undefined) return targets[0]!;
    const found = targets.find((target) => target.repo.id === repoId);
    if (!found) throw new HttpError('bad_request', `Repo ${repoId} is not part of ${update.key}.`);
    return found;
  }

  /** "the worktree" for a single repo, "the worktree of api" when there are several. */
  const worktreeName = (targets: readonly ResolvedTarget[], target: ResolvedTarget): string =>
    targets.length === 1 ? 'The worktree' : `The worktree of ${target.repo.name}`;

  function worktreeOf(
    update: { key: string; state: string },
    targets: readonly ResolvedTarget[],
    target: ResolvedTarget,
  ) {
    if (
      // Merged: the folder may still be there, half deleted.
      update.state === 'merged' ||
      target.worktreePath === null ||
      target.branch === null ||
      !existsSync(target.worktreePath)
    ) {
      throw new HttpError(
        'conflict',
        targets.length === 1
          ? `${update.key} has no worktree.`
          : `${update.key} has no worktree in ${target.repo.name}.`,
      );
    }
    return { worktree: target.worktreePath, branch: target.branch };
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
    const found = load(request.params);
    const { update } = found;
    const { repoId } = parseInput(RepoQuery, request.query);
    const targets = targetsOf(found);
    const target = pick(update, targets, repoId);
    const { worktree, branch } = worktreeOf(update, targets, target);
    const baseBranch = target.repo.baseBranch;
    try {
      const base = await mergeBase(worktree, baseBranch);
      const [head, files, commits, behindBase] = await Promise.all([
        revParse(worktree, 'HEAD'),
        diffFiles(worktree, base),
        listCommits(worktree, `${base}..HEAD`),
        countCommits(worktree, `${base}..refs/heads/${baseBranch}`),
      ]);
      return {
        repoId: target.repo.id,
        repoName: target.repo.name,
        baseBranch,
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
    const found = load(request.params);
    const { update } = found;
    const { path, repoId } = parseInput(FileQuery, request.query);
    const targets = targetsOf(found);
    const target = pick(update, targets, repoId);
    const { worktree } = worktreeOf(update, targets, target);
    const base = await mergeBase(worktree, target.repo.baseBranch).catch((error: unknown) => {
      throw gitFailure('Could not read the diff', error);
    });
    // Only files of the diff can be read: the path is matched, never joined as given.
    const file = (await diffFiles(worktree, base)).find((f) => f.path === path);
    if (!file) throw new HttpError('not_found', `${path} is not part of the diff`);
    return fileContent(worktree, base, file);
  });

  /** Whether the committed code of any repo is not the approved one any more. */
  async function changedSinceApproval(
    update: ReturnType<typeof load>['update'],
    targets: readonly ResolvedTarget[],
  ): Promise<boolean> {
    if (update.state === 'merged' || !APPROVED.has(update.state)) return false;
    if (targets.some((t) => t.worktreePath === null || !existsSync(t.worktreePath))) return false;
    return (await codeHash(targets)) !== update.diffHashQa;
  }

  /** Uncommitted files in the other repos of the update: Commit takes them too. */
  async function otherUncommitted(
    update: ReturnType<typeof load>['update'],
    targets: readonly ResolvedTarget[],
    shown: ResolvedTarget,
  ): Promise<GitSummary['otherUncommitted']> {
    if (update.state === 'merged') return [];
    const result: GitSummary['otherUncommitted'] = [];
    for (const target of targets) {
      if (target === shown || target.worktreePath === null || !existsSync(target.worktreePath)) {
        continue;
      }
      const files = (await uncommittedPaths(target.worktreePath)).size;
      if (files > 0) result.push({ repoId: target.repo.id, repoName: target.repo.name, files });
    }
    return result;
  }

  async function summary(
    update: ReturnType<typeof load>['update'],
    targets: readonly ResolvedTarget[],
    target: ResolvedTarget,
  ): Promise<GitSummary> {
    if (target.branch === null) {
      throw new HttpError('conflict', `${update.key} has no branch yet.`);
    }
    const branch = target.branch;
    const base = target.repo.baseBranch;
    const repoPath = target.repoPath;
    try {
      const remote = await pickRemote(repoPath);
      const branchRemote = remote ? await remoteRef(repoPath, remote.name, branch) : null;
      const baseRemote = remote ? await remoteRef(repoPath, remote.name, base) : null;
      const commits =
        update.state === 'merged'
          ? []
          : await listCommits(repoPath, `refs/heads/${base}..refs/heads/${branch}`);
      const worktreeExists =
        update.state !== 'merged' &&
        target.worktreePath !== null &&
        existsSync(target.worktreePath);
      return {
        repoId: target.repo.id,
        repoName: target.repo.name,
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
        uncommitted: worktreeExists ? (await uncommittedPaths(target.worktreePath!)).size : 0,
        otherUncommitted: await otherUncommitted(update, targets, target),
        changedSinceApproval: await changedSinceApproval(update, targets),
      };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw gitFailure('Could not read the git state', error);
    }
  }

  app.get('/api/updates/:id/git', async (request): Promise<GitSummary> => {
    const found = load(request.params);
    const { repoId } = parseInput(RepoQuery, request.query);
    const targets = targetsOf(found);
    return summary(found.update, targets, pick(found.update, targets, repoId));
  });

  /**
   * The user commits what is in the worktrees, every repo with changes with the same message.
   * A commit after approval sends the update back to review.
   */
  app.post('/api/updates/:id/commit', async (request): Promise<Update> => {
    const found = load(request.params);
    const { owner, id, update, repo } = found;
    const { message } = parseInput(CommitRequest, request.body);
    refuseWhileRunning(update);
    if (!REVIEWABLE.has(update.state)) {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Commit once the agent is done.`,
      );
    }
    const targets = targetsOf(found);
    const pending: { target: ResolvedTarget; worktree: string; files: number }[] = [];
    for (const target of targets) {
      const { worktree } = worktreeOf(update, targets, target);
      const files = (await uncommittedPaths(worktree)).size;
      if (files > 0) pending.push({ target, worktree, files });
    }
    if (pending.length === 0) throw new HttpError('conflict', 'There is nothing to commit.');
    const commits: { repo: string; sha: string; files: number }[] = [];
    for (const { target, worktree, files } of pending) {
      try {
        commits.push({ repo: target.repo.name, sha: await commitAll(worktree, message), files });
      } catch (error) {
        throw gitFailure(
          targets.length === 1 ? 'Could not commit' : `Could not commit in ${target.repo.name}`,
          error,
        );
      }
    }
    const row = setUpdate(db, id, { state: 'in_review' });
    audit(db, owner.id, 'update.commit', `update:${id}`, {
      sha: commits[0]!.sha,
      files: commits.reduce((sum, c) => sum + c.files, 0),
      ...(targets.length > 1 ? { repos: commits } : {}),
    });
    return toUpdate(db, row, repo);
  });

  /**
   * in_review → qa. QA is bound to the committed code (`codeHash`: the tree of HEAD, or of
   * every repo of a multi-repo update): if it is the code QA already checked, the results
   * stand; otherwise every check goes back to pending. With no checklist yet and high risk, a
   * `qa_gen` run writes it (design-v0.1 §7). An approved update can be approved again only
   * when its code changed since, e.g. by a commit made outside the app.
   */
  app.post('/api/updates/:id/review/approve', async (request): Promise<Update> => {
    const found = load(request.params);
    const { owner, id, update, repo } = found;
    refuseWhileRunning(update);
    const approved = APPROVED.has(update.state);
    if (!approved && update.state !== 'in_review' && update.state !== 'agent_done') {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Only an update in review can be approved.`,
      );
    }
    const targets = targetsOf(found);
    for (const target of targets) {
      const { worktree } = worktreeOf(update, targets, target);
      if ((await uncommittedPaths(worktree)).size > 0) {
        throw new HttpError(
          'conflict',
          `${worktreeName(targets, target)} has uncommitted changes. Commit them before approving.`,
        );
      }
    }
    const [head, tree] = await Promise.all([
      revParse(targets[0]!.worktreePath!, 'HEAD'),
      codeHash(targets),
    ]);
    if (approved && update.diffHashQa === tree) {
      throw new HttpError('conflict', `The code of ${update.key} is already approved.`);
    }
    const items = listQa(db, id);
    const run =
      items.length === 0 && separateQa(update)
        ? await startQaGen(db, runs, skills, owner.id, { update, repo })
        : null;
    if (update.diffHashQa !== tree) resetQa(db, id);
    const passed = run === null && update.diffHashQa === tree && qaPassed(items);
    const row = setUpdate(db, id, {
      state: passed ? 'ready_to_merge' : 'qa',
      diffHashQa: tree,
    });
    audit(db, owner.id, 'review.approve', `update:${id}`, {
      head,
      tree,
      qaRunId: run?.id ?? null,
    });
    if (run !== null) {
      audit(db, owner.id, 'run.start', `update:${id}`, { runId: run.id, kind: run.kind });
    }
    return toUpdate(db, row, repo);
  });

  /** Pushes the update's branch, or the base branch after the merge, of one repo. Never forced. */
  app.post('/api/updates/:id/push', async (request): Promise<GitSummary> => {
    const found = load(request.params);
    const { owner, id, update } = found;
    const { target: what, repoId } = parseInput(PushRequest, request.body);
    refuseWhileRunning(update);
    const targets = targetsOf(found);
    const target = pick(update, targets, repoId);
    if (target.branch === null) {
      throw new HttpError('conflict', `${update.key} has no branch yet.`);
    }
    if (what === 'base' && update.state !== 'merged') {
      throw new HttpError(
        'conflict',
        `Push ${target.repo.baseBranch} after merging ${update.key}.`,
      );
    }
    const remote = await pickRemote(target.repoPath);
    if (remote === null) {
      throw new HttpError('conflict', `${target.repo.name} has no remote to push to.`);
    }
    const branch = what === 'base' ? target.repo.baseBranch : target.branch;
    try {
      await push(target.repoPath, remote.name, branch);
    } catch (error) {
      throw gitFailure(`Could not push ${branch}`, error);
    }
    audit(db, owner.id, 'git.push', `update:${id}`, {
      remote: remote.name,
      branch,
      target: what,
      ...(targets.length > 1 ? { repo: target.repo.name } : {}),
    });
    return summary(update, targets, target);
  });

  /**
   * ready_to_merge → merged: a merge commit into the base branch of every repo, then the
   * worktrees are removed. Every repo is checked before any is merged (ADR 0011); a repo
   * already merged by an earlier, interrupted attempt is skipped.
   */
  app.post('/api/updates/:id/merge', async (request): Promise<Update> => {
    const found = load(request.params);
    const { owner, id, update, repo } = found;
    refuseWhileRunning(update);
    if (update.state !== 'ready_to_merge') {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Approve the code and pass QA before merging.`,
      );
    }
    const targets = targetsOf(found);
    const multi = targets.length > 1;
    const named = (target: ResolvedTarget, message: string) =>
      multi ? `${target.repo.name}: ${message}` : message;
    for (const target of targets) {
      const { worktree } = worktreeOf(update, targets, target);
      if ((await uncommittedPaths(worktree)).size > 0) {
        throw new HttpError(
          'conflict',
          `${worktreeName(targets, target)} has uncommitted changes. Commit them first.`,
        );
      }
    }
    // The merge gate: only the code QA passed is merged (design-v0.1 §13, M7).
    if ((await codeHash(targets)) !== update.diffHashQa) {
      throw new HttpError(
        'conflict',
        'The code changed after QA passed. Approve it again so QA checks the new code.',
      );
    }

    const message = (branch: string) => `Merge ${branch}: ${update.key} ${update.title}`;
    const conflict = (target: ResolvedTarget, branch: string, error: unknown): HttpError => {
      if (error instanceof MergeConflictError) {
        audit(db, owner.id, 'git.merge.conflict', `update:${id}`, {
          files: error.files,
          ...(multi ? { repo: target.repo.name } : {}),
        });
        return new HttpError(
          'conflict',
          named(
            target,
            `${branch} conflicts with ${target.repo.baseBranch} in ${error.files.join(', ')}. Nothing was changed. Resolve it on the branch, then merge again.`,
          ),
        );
      }
      if (error instanceof MergeRefusedError) {
        return new HttpError('conflict', named(target, error.message));
      }
      return gitFailure(multi ? `Could not merge ${target.repo.name}` : 'Could not merge', error);
    };

    // Checks every repo first, so a conflict in one leaves all of them unmerged.
    const plans: { target: ResolvedTarget; branch: string; merged: string | null }[] = [];
    for (const target of targets) {
      const branch = target.branch!;
      let merged: string | null = null;
      if (multi) {
        merged = await findMergeCommit(target.repoPath, target.repo.baseBranch, branch).catch(
          () => null,
        );
      }
      if (merged === null && multi) {
        try {
          await canMerge(target.repoPath, target.repo.baseBranch, branch);
        } catch (error) {
          throw conflict(target, branch, error);
        }
      }
      plans.push({ target, branch, merged });
    }

    const results: { repo: string; sha: string; checkout: string | null }[] = [];
    for (const plan of plans) {
      if (plan.merged !== null) {
        results.push({ repo: plan.target.repo.name, sha: plan.merged, checkout: null });
        continue;
      }
      try {
        const result = await mergeIntoBase(
          plan.target.repoPath,
          plan.target.repo.baseBranch,
          plan.branch,
          message(plan.branch),
        );
        results.push({ repo: plan.target.repo.name, ...result });
      } catch (error) {
        const failure = conflict(plan.target, plan.branch, error);
        if (results.length === 0) throw failure;
        const reason =
          error instanceof MergeConflictError
            ? `conflicts in ${error.files.join(', ')}.`
            : error instanceof MergeRefusedError
              ? error.message
              : gitErrorLine(error);
        audit(db, owner.id, 'git.merge.partial', `update:${id}`, {
          merged: results.map((r) => r.repo),
          failed: plan.target.repo.name,
        });
        throw new HttpError(
          'conflict',
          `Merged ${results.map((r) => r.repo).join(', ')}, but not ${plan.target.repo.name}: ${reason} Merge again to finish: the repos already merged are skipped.`,
        );
      }
    }

    // Recorded before the cleanup: deleting a worktree with dependencies takes a while, and a
    // page loaded meanwhile must see the merge, not a folder that is no longer a repository.
    let row = setUpdate(db, id, { state: 'merged' });
    const main = results[0]!;
    audit(db, owner.id, 'git.merge', `update:${id}`, {
      sha: main.sha,
      base: repo.baseBranch,
      branch: plans[0]!.branch,
      checkout: main.checkout,
      ...(multi ? { repos: results } : {}),
    });
    // The branches are merged and the worktrees are clean: removing them loses nothing. The
    // branches stay. Linked repos first, the main one last.
    for (const target of [...targets].reverse()) {
      const worktree = target.worktreePath!;
      try {
        await removeWorktree(target.repoPath, worktree);
        if (target.linkId !== null) setTargetWorktree(db, id, target, { worktreePath: null });
        else row = setUpdate(db, id, { worktreePath: null });
      } catch (error) {
        audit(db, owner.id, 'worktree.remove.failed', `update:${id}`, {
          worktree,
          error: gitErrorLine(error),
        });
      }
    }
    return toUpdate(db, row, repo);
  });
}
