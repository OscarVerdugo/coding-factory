import type { CreateUpdateRequest, Risk, Spec, Update } from '@factory/shared';
import { and, eq } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { resolveInsideRoots } from '../fs/paths';
import { addWorktree, branchExists, gitErrorLine } from '../git/git';
import type { Db } from '../db';
import { projects, repos, updates } from '../db/schema';
import { HttpError } from '../http/errors';
import { audit, getSettings } from './owner';
import { branchName, sha256, specTemplate } from './specs';

export type UpdateRow = typeof updates.$inferSelect;
export type RepoRow = typeof repos.$inferSelect;

export function toUpdate(row: UpdateRow, repo: RepoRow): Update {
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
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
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

/** Creates an idea with the project's next key. Call it inside a transaction. */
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
 * idea → spec_draft: creates the branch and its worktree from the repo's base branch,
 * then writes the spec skeleton to `specs/<KEY>.md` inside the worktree.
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
  const repoPath = resolveInsideRoots(repo.path, settingsRow.allowedRoots);
  const branch = branchName(update.key, update.title);
  if (await branchExists(repoPath, branch)) {
    throw new HttpError('conflict', `Branch ${branch} already exists in ${repo.name}`);
  }
  if (!(await branchExists(repoPath, repo.baseBranch))) {
    throw new HttpError(
      'conflict',
      `Base branch ${repo.baseBranch} does not exist in ${repo.name}`,
    );
  }

  const worktreesDir = settingsRow.worktreesDir ?? defaultWorktreesDir;
  const worktreePath = join(worktreesDir, String(repo.id), update.key);
  if (existsSync(worktreePath)) {
    throw new HttpError('conflict', `The worktree folder already exists: ${worktreePath}`);
  }
  await mkdir(dirname(worktreePath), { recursive: true });
  try {
    await addWorktree(repoPath, worktreePath, branch, repo.baseBranch);
  } catch (error) {
    throw new HttpError('conflict', `Could not create the worktree: ${gitErrorLine(error)}`);
  }

  const specPath = `specs/${update.key}.md`;
  const file = join(worktreePath, specPath);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, specTemplate(update.key, update.title, update.notes, update.risk), 'utf8');

  const row = setUpdate(db, update.id, { state: 'spec_draft', branch, worktreePath, specPath });
  audit(db, userId, 'update.spec.start', `update:${update.id}`, { branch, worktreePath });
  return row;
}
