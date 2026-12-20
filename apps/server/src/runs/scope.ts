import { HttpError } from '../http/errors';
import type { Db } from '../db';
import { existsSync } from 'node:fs';
import { linkedRows, resolveTargets, type RepoRow, type UpdateRow } from '../services/updates';
import { linkedReposPrompt } from './prompts';
import type { RunManager, SetupStep } from './run-manager';

/** What a run of a multi-repo update adds to the main repo's run (ADR 0011). */
export interface RunScope {
  linkedRepoIds: number[];
  /** Worktrees of the linked repos, for `--add-dir`. */
  additionalDirs: string[];
  /** Setup commands of the linked repos, each in its worktree. */
  linkedSetups: SetupStep[];
  /** Added to the prompt; null for a single-repo update. */
  note: string | null;
}

/**
 * The linked repos of a run. Their folders are checked against the allowed roots again, as
 * roots can change after the spec started: a repo outside them refuses the run. Worktrees
 * that are gone are left out.
 */
export function runScope(db: Db, userId: number, update: UpdateRow, repo: RepoRow): RunScope {
  const linked = resolveTargets(db, userId, update, repo).slice(1);
  const ready = linked.filter(
    (target) => target.worktreePath !== null && existsSync(target.worktreePath),
  );
  return {
    linkedRepoIds: linked.map((target) => target.repo.id),
    additionalDirs: ready.map((target) => target.worktreePath!),
    linkedSetups: ready
      .filter((target) => target.repo.setupCommand !== null)
      .map((target) => ({ command: target.repo.setupCommand!, cwd: target.worktreePath! })),
    note:
      ready.length === 0 || update.branch === null
        ? null
        : linkedReposPrompt(
            update.branch,
            ready.map((target) => ({ name: target.repo.name, worktreePath: target.worktreePath! })),
          ),
  };
}

export const withScope = (prompt: string, scope: RunScope): string =>
  scope.note === null ? prompt : `${prompt}\n\n${scope.note}`;

/** One run per repo at a time: refuses when any repo of the update is busy. */
export function refuseBusyRepos(db: Db, runs: RunManager, update: UpdateRow, repo: RepoRow): void {
  for (const target of [repo, ...linkedRows(db, update.id).map((row) => row.repo)]) {
    if (runs.isRepoBusy(target.id)) {
      throw new HttpError('conflict', `Another run is already working in ${target.name}.`);
    }
  }
}
