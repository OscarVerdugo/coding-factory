import {
  ApproveSpecRequest,
  CreateUpdateRequest,
  PatchUpdateRequest,
  SaveSpecRequest,
  type Spec,
  type Update,
} from '@factory/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { Db } from '../db';
import { projects, repos, updates } from '../db/schema';
import { resolveInsideRoots } from '../fs/paths';
import { addWorktree, branchExists, gitErrorLine, removeWorktree } from '../git/git';
import { HttpError, parseInput } from '../http/errors';
import { audit, getOwner, getSettings } from '../services/owner';
import { branchName, sha256, specTemplate } from '../services/specs';

const IdParams = z.object({ id: z.coerce.number().int().positive() });

type UpdateRow = typeof updates.$inferSelect;
type RepoRow = typeof repos.$inferSelect;

export interface UpdateRoutesOptions {
  db: Db;
  /** Used when the user has not set a worktrees folder in Settings. */
  defaultWorktreesDir: string;
}

function toUpdate(row: UpdateRow, repo: RepoRow): Update {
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

export async function updateRoutes(
  app: FastifyInstance,
  { db, defaultWorktreesDir }: UpdateRoutesOptions,
): Promise<void> {
  /** An update of the owner with its repo, joined through the project so ownership is checked. */
  function findUpdate(userId: number, id: number): { update: UpdateRow; repo: RepoRow } {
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

  function setUpdate(id: number, changes: Partial<typeof updates.$inferInsert>): UpdateRow {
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
  function specFile(update: UpdateRow): string {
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

  async function readSpec(update: UpdateRow): Promise<Spec> {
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

  app.get('/api/projects/:id/updates', async (request): Promise<Update[]> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const project = db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.userId, owner.id)))
      .get();
    if (!project) throw new HttpError('not_found', `Project ${id} not found`);
    const rows = db
      .select({ update: updates, repo: repos })
      .from(updates)
      .innerJoin(repos, eq(updates.repoId, repos.id))
      .where(eq(updates.projectId, id))
      .orderBy(updates.number)
      .all();
    return rows.map(({ update, repo }) => toUpdate(update, repo));
  });

  app.post('/api/projects/:id/updates', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(CreateUpdateRequest, request.body);

    const { update, repo } = db.transaction((tx) => {
      const project = tx
        .select()
        .from(projects)
        .where(and(eq(projects.id, id), eq(projects.userId, owner.id)))
        .get();
      if (!project) throw new HttpError('not_found', `Project ${id} not found`);
      const repo = tx
        .select()
        .from(repos)
        .where(and(eq(repos.id, body.repoId), eq(repos.projectId, id)))
        .get();
      if (!repo) throw new HttpError('bad_request', `Repo ${body.repoId} is not in this project`);

      const number = project.nextNumber;
      tx.update(projects)
        .set({ nextNumber: number + 1 })
        .where(eq(projects.id, id))
        .run();
      const update = tx
        .insert(updates)
        .values({
          projectId: id,
          repoId: repo.id,
          number,
          key: `${project.keyPrefix}-${number}`,
          title: body.title,
          notes: body.notes?.trim() ?? '',
        })
        .returning()
        .get();
      return { update, repo };
    });

    audit(db, owner.id, 'update.create', `update:${update.id}`, { key: update.key });
    return reply.code(201).send(toUpdate(update, repo));
  });

  app.get('/api/updates/:id', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { update, repo } = findUpdate(owner.id, id);
    return toUpdate(update, repo);
  });

  app.patch('/api/updates/:id', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(PatchUpdateRequest, request.body);
    const { update, repo } = findUpdate(owner.id, id);
    if (update.state === 'discarded' || update.state === 'merged') {
      throw new HttpError('conflict', `${update.key} is ${update.state} and can no longer change`);
    }
    const row = setUpdate(id, {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.notes !== undefined ? { notes: body.notes.trim() } : {}),
      ...(body.risk !== undefined ? { risk: body.risk } : {}),
    });
    audit(db, owner.id, 'update.edit', `update:${id}`, { fields: Object.keys(body) });
    return toUpdate(row, repo);
  });

  /**
   * idea → spec_draft: creates the branch and its worktree from the repo's base branch,
   * then writes the spec skeleton to `specs/<KEY>.md` inside the worktree.
   */
  app.post('/api/updates/:id/spec/start', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { update, repo } = findUpdate(owner.id, id);
    if (update.state !== 'idea') {
      throw new HttpError('conflict', `The spec of ${update.key} was already started`);
    }

    const settingsRow = getSettings(db, owner.id);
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
    await writeFile(
      file,
      specTemplate(update.key, update.title, update.notes, update.risk),
      'utf8',
    );

    const row = setUpdate(id, { state: 'spec_draft', branch, worktreePath, specPath });
    audit(db, owner.id, 'update.spec.start', `update:${id}`, { branch, worktreePath });
    return toUpdate(row, repo);
  });

  app.get('/api/updates/:id/spec', async (request): Promise<Spec> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    return readSpec(findUpdate(owner.id, id).update);
  });

  /** Saves the spec. Changing an approved spec sends the update back to spec_draft. */
  app.put('/api/updates/:id/spec', async (request): Promise<Spec> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(SaveSpecRequest, request.body);
    const { update } = findUpdate(owner.id, id);
    if (update.state !== 'spec_draft' && update.state !== 'spec_approved') {
      throw new HttpError(
        'conflict',
        `The spec of ${update.key} cannot be edited while it is ${update.state}`,
      );
    }
    const file = specFile(update);
    await writeFile(file, body.content, 'utf8');
    const hash = sha256(body.content);

    if (update.state === 'spec_approved' && update.specHashApproved !== hash) {
      setUpdate(id, { state: 'spec_draft', specHashApproved: null });
      audit(db, owner.id, 'update.spec.reopen', `update:${id}`, { hash });
    } else {
      setUpdate(id, {});
    }
    audit(db, owner.id, 'update.spec.save', `update:${id}`, { hash });
    return { content: body.content, hash, approved: update.specHashApproved === hash };
  });

  /** spec_draft → spec_approved, only if the spec on disk is the one the user read. */
  app.post('/api/updates/:id/spec/approve', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(ApproveSpecRequest, request.body);
    const { update, repo } = findUpdate(owner.id, id);
    if (update.state !== 'spec_draft') {
      throw new HttpError('conflict', `${update.key} is ${update.state}, not a spec draft`);
    }
    const spec = await readSpec(update);
    if (spec.hash !== body.hash) {
      throw new HttpError(
        'conflict',
        'The spec changed on disk since you loaded it. Reload it and review it again.',
      );
    }
    const row = setUpdate(id, { state: 'spec_approved', specHashApproved: spec.hash });
    audit(db, owner.id, 'update.spec.approve', `update:${id}`, { hash: spec.hash });
    return toUpdate(row, repo);
  });

  /** Any open state → discarded. Removes the worktree (uncommitted files included), keeps the branch. */
  app.post('/api/updates/:id/discard', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { update, repo } = findUpdate(owner.id, id);
    if (update.state === 'discarded' || update.state === 'merged') {
      throw new HttpError('conflict', `${update.key} is already ${update.state}`);
    }
    if (update.worktreePath !== null && existsSync(update.worktreePath)) {
      const repoPath = resolveInsideRoots(repo.path, getSettings(db, owner.id).allowedRoots);
      try {
        await removeWorktree(repoPath, update.worktreePath);
      } catch (error) {
        throw new HttpError('conflict', `Could not remove the worktree: ${gitErrorLine(error)}`);
      }
    }
    const row = setUpdate(id, { state: 'discarded', worktreePath: null });
    audit(db, owner.id, 'update.discard', `update:${id}`, { branch: update.branch });
    return toUpdate(row, repo);
  });
}
