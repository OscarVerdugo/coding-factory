import type { CreateUpdateRequest, LinkedRepo, Risk, Spec, Update } from '@factory/shared';
import { and, asc, eq } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { resolveInsideRoots } from '../fs/paths';
import { addWorktree, branchExists, gitErrorLine, removeWorktree, runGit } from '../git/git';
import { headTree } from '../git/update-git';
import type { Db } from '../db';
import { projects, repos, updateRepos, updates } from '../db/schema';
import { HttpError } from '../http/errors';
import { audit, getSettings } from './owner';
import { branchName, sha256, specTemplate } from './specs';

export type UpdateRow = typeof updates.$inferSelect;
export type RepoRow = typeof repos.$inferSelect;
export type LinkRow = typeof updateRepos.$inferSelect;

/** The linked repos of an update (ADR 0011), in the order they were added. */
export function linkedRows(db: Db, updateId: number): { link: LinkRow; repo: RepoRow }[] {
  return db
    .select({ link: updateRepos, repo: repos })
    .from(updateRepos)
    .innerJoin(repos, eq(updateRepos.repoId, repos.id))
    .where(eq(updateRepos.updateId, updateId))
    .orderBy(asc(updateRepos.id))
    .all();
}

export function toUpdate(db: Db, row: UpdateRow, repo: RepoRow): Update {
  const linkedRepos = linkedRows(db, row.id).map(({ link, repo: linked }): LinkedRepo => ({
    repoId: linked.id,
    name: linked.name,
    baseBranch: linked.baseBranch,
    branch: link.branch,
    worktreePath: link.worktreePath,
  }));
  return {
    id: row.id,
    projectId: row.projectId,
    repoId: row.repoId,
    repoName: repo.name,
    key: row.key,
    title: row.title,
    notes: row.notes,
    state: row.state,
    risk: row.risk ?? null,
    branch: row.branch,
    baseBranch: repo.baseBranch,
    worktreePath: row.worktreePath,
    specPath: row.specPath,
    linkedRepos,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** One repo of an update: the main one first, then the linked ones. */
export interface UpdateTarget {
  repo: RepoRow;
  /** The `update_repos` row; null for the main repo. */
  linkId: number | null;
  branch: string | null;
  worktreePath: string | null;
}

/** Every repo of an update, main first. Paths are not checked: see `resolveTargets`. */
export function updateTargets(db: Db, update: UpdateRow, repo: RepoRow): UpdateTarget[] {
  return [
    { repo, linkId: null, branch: update.branch, worktreePath: update.worktreePath },
    ...linkedRows(db, update.id).map(({ link, repo: linked }) => ({
      repo: linked,
      linkId: link.id,
      branch: link.branch,
      worktreePath: link.worktreePath,
    })),
  ];
}

export type ResolvedTarget = UpdateTarget & { repoPath: string };

/** Every repo of an update with its folder checked against the allowed roots, main first. */
export function resolveTargets(
  db: Db,
  userId: number,
  update: UpdateRow,
  repo: RepoRow,
): ResolvedTarget[] {
  const roots = getSettings(db, userId).allowedRoots;
  return updateTargets(db, update, repo).map((target) => ({
    ...target,
    repoPath: resolveInsideRoots(target.repo.path, roots),
  }));
}

/** Records where a repo of an update has its worktree now (null after removing it). */
export function setTargetWorktree(
  db: Db,
  updateId: number,
  target: Pick<UpdateTarget, 'linkId'>,
  changes: { branch?: string | null; worktreePath: string | null },
): void {
  if (target.linkId === null) {
    setUpdate(db, updateId, changes);
  } else {
    db.update(updateRepos)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(updateRepos.id, target.linkId))
      .run();
  }
}

/**
 * Replaces the linked repos of an update that is still an idea. They must be other repos of
 * the same project, each at most once.
 */
export function setLinkedRepos(db: Db, update: UpdateRow, repoIds: readonly number[]): void {
  if (update.state !== 'idea') {
    throw new HttpError(
      'conflict',
      `The repos of ${update.key} are fixed once its spec has started.`,
    );
  }
  checkLinkedRepoIds(db, update.projectId, update.repoId, repoIds);
  db.transaction((tx) => {
    tx.delete(updateRepos).where(eq(updateRepos.updateId, update.id)).run();
    for (const repoId of repoIds) {
      tx.insert(updateRepos).values({ updateId: update.id, repoId }).run();
    }
  });
}

/** Refuses duplicates, the main repo and repos of another project. */
export function checkLinkedRepoIds(
  db: Pick<Db, 'select'>,
  projectId: number,
  mainRepoId: number,
  repoIds: readonly number[],
): void {
  if (new Set(repoIds).size !== repoIds.length) {
    throw new HttpError('bad_request', 'A linked repo is listed more than once.');
  }
  if (repoIds.includes(mainRepoId)) {
    throw new HttpError('bad_request', 'The main repo cannot also be a linked repo.');
  }
  for (const repoId of repoIds) {
    const found = db
      .select({ id: repos.id })
      .from(repos)
      .where(and(eq(repos.id, repoId), eq(repos.projectId, projectId)))
      .get();
    if (!found) throw new HttpError('bad_request', `Repo ${repoId} is not in this project`);
  }
}

/** An update of the owner with its repo, joined through the project so ownership is checked. */
export function findUpdate(
  db: Db,
  userId: number,
  id: number,
): { update: UpdateRow; repo: RepoRow } {
  const row = db
    .select({ update: updates, repo: repos })
    .from(updates)
    .innerJoin(repos, eq(updates.repoId, repos.id))
    .innerJoin(projects, eq(updates.projectId, projects.id))
    .where(and(eq(updates.id, id), eq(projects.userId, userId)))
    .get();
  if (!row) throw new HttpError('not_found', `Update ${id} not found`);
  return row;
}

/** Creates an idea with the project's next key and its linked repos. Call it inside a transaction. */
export function createUpdate(
  tx: Pick<Db, 'select' | 'insert' | 'update'>,
  userId: number,
  projectId: number,
  body: CreateUpdateRequest & { risk?: Risk | null },
): { update: UpdateRow; repo: RepoRow } {
  const project = tx
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .get();
  if (!project) throw new HttpError('not_found', `Project ${projectId} not found`);
  const repo = tx
    .select()
    .from(repos)
    .where(and(eq(repos.id, body.repoId), eq(repos.projectId, projectId)))
    .get();
  if (!repo) throw new HttpError('bad_request', `Repo ${body.repoId} is not in this project`);
  const linkedRepoIds = body.linkedRepoIds ?? [];
  checkLinkedRepoIds(tx, projectId, repo.id, linkedRepoIds);

  const number = project.nextNumber;
  tx.update(projects)
    .set({ nextNumber: number + 1 })
    .where(eq(projects.id, projectId))
    .run();
  const update = tx
    .insert(updates)
    .values({
      projectId,
      repoId: repo.id,
      number,
      key: `${project.keyPrefix}-${number}`,
      title: body.title,
      notes: body.notes?.trim() ?? '',
      risk: body.risk ?? null,
    })
    .returning()
    .get();
  for (const repoId of linkedRepoIds) {
    tx.insert(updateRepos).values({ updateId: update.id, repoId }).run();
  }
  return { update, repo };
}

export function setUpdate(
  db: Db,
  id: number,
  changes: Partial<typeof updates.$inferInsert>,
): UpdateRow {
  const row = db
    .update(updates)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(updates.id, id))
    .returning()
    .get();
  if (!row) throw new HttpError('not_found', `Update ${id} not found`);
  return row;
}

/** Absolute path of the spec file, after checking the worktree still exists. */
export function specFile(update: UpdateRow): string {
  if (update.worktreePath === null || update.specPath === null) {
    throw new HttpError('conflict', `${update.key} has no spec yet. Start the spec first.`);
  }
  if (!existsSync(update.worktreePath)) {
    throw new HttpError(
      'conflict',
      `The worktree of ${update.key} is missing: ${update.worktreePath}`,
    );
  }
  return join(update.worktreePath, update.specPath);
}

export async function readSpec(update: UpdateRow): Promise<Omit<Spec, 'agentDraft'>> {
  const file = specFile(update);
  let content: string;
  try {
    content = await readFile(file, 'utf8');
  } catch {
    throw new HttpError('conflict', `The spec file of ${update.key} is missing: ${file}`);
  }
  const hash = sha256(content);
  return { content, hash, approved: update.specHashApproved === hash };
}

/**
 * idea → spec_draft: creates the branch and its worktree from the base branch in every repo
 * of the update, then writes the spec skeleton to `specs/<KEY>.md` in the main worktree.
 * Every repo is checked first; if a worktree cannot be created, the ones already created are
 * removed with their branches, so nothing is left behind.
 */
export async function startSpecFiles(
  db: Db,
  userId: number,
  update: UpdateRow,
  repo: RepoRow,
  defaultWorktreesDir: string,
): Promise<UpdateRow> {
  if (update.state !== 'idea') {
    throw new HttpError('conflict', `The spec of ${update.key} was already started`);
  }
  const settingsRow = getSettings(db, userId);
  // Roots can change after a repo was added: check again before running git.
  const targets = resolveTargets(db, userId, update, repo);
  const branch = branchName(update.key, update.title);
  const worktreesDir = settingsRow.worktreesDir ?? defaultWorktreesDir;
  const plans = targets.map((target) => ({
    ...target,
    worktreePath: join(worktreesDir, String(target.repo.id), update.key),
  }));

  for (const plan of plans) {
    if (await branchExists(plan.repoPath, branch)) {
      throw new HttpError('conflict', `Branch ${branch} already exists in ${plan.repo.name}`);
    }
    if (!(await branchExists(plan.repoPath, plan.repo.baseBranch))) {
      throw new HttpError(
        'conflict',
        `Base branch ${plan.repo.baseBranch} does not exist in ${plan.repo.name}`,
      );
    }
    if (existsSync(plan.worktreePath)) {
      throw new HttpError('conflict', `The worktree folder already exists: ${plan.worktreePath}`);
    }
  }

  const created: typeof plans = [];
  try {
    for (const plan of plans) {
      await mkdir(dirname(plan.worktreePath), { recursive: true });
      await addWorktree(plan.repoPath, plan.worktreePath, branch, plan.repo.baseBranch);
      created.push(plan);
    }
  } catch (error) {
    for (const plan of created) {
      await removeWorktree(plan.repoPath, plan.worktreePath).catch(() => undefined);
      await runGit(plan.repoPath, ['branch', '-D', branch]).catch(() => '');
    }
    throw new HttpError('conflict', `Could not create the worktree: ${gitErrorLine(error)}`);
  }

  const [main, ...linked] = plans;
  const specPath = `specs/${update.key}.md`;
  const file = join(main!.worktreePath, specPath);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, specTemplate(update.key, update.title, update.notes, update.risk), 'utf8');

  for (const plan of linked) {
    setTargetWorktree(db, update.id, plan, { branch, worktreePath: plan.worktreePath });
  }
  const worktreePath = main!.worktreePath;
  const row = setUpdate(db, update.id, { state: 'spec_draft', branch, worktreePath, specPath });
  audit(db, userId, 'update.spec.start', `update:${update.id}`, {
    branch,
    worktreePath,
    ...(linked.length > 0 ? { linkedWorktrees: linked.map((plan) => plan.worktreePath) } : {}),
  });
  return row;
}

/**
 * The code that QA checks and the merge gate compares (ADR 0011). For a single repo it is
 * the tree of HEAD, as before; for several, the sha256 of one `repoId:tree` line per repo,
 * main first. Every worktree must exist.
 */
export async function codeHash(targets: readonly UpdateTarget[]): Promise<string> {
  const trees = await Promise.all(
    targets.map(async (target) => {
      if (target.worktreePath === null || !existsSync(target.worktreePath)) {
        throw new HttpError('conflict', `The worktree of ${target.repo.name} is missing.`);
      }
      return `${target.repo.id}:${await headTree(target.worktreePath)}`;
    }),
  );
  if (targets.length === 1) return trees[0]!.slice(trees[0]!.indexOf(':') + 1);
  return sha256(trees.join('\n'));
}
