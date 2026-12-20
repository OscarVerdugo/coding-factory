import {
  ApproveSpecRequest,
  CreateUpdateRequest,
  PatchUpdateRequest,
  SaveSpecRequest,
  type Spec,
  type Update,
  type UpdateListItem,
} from '@factory/shared';
import { and, eq, getTableColumns } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Db } from '../db';
import { auditLog, projects, repos, runs as runRows, updates } from '../db/schema';
import { resolveInsideRoots } from '../fs/paths';
import { gitErrorLine, removeWorktree } from '../git/git';
import { HttpError, parseInput } from '../http/errors';
import { runsCost } from '../services/metrics';
import { audit, getOwner, getSettings } from '../services/owner';
import { riskFromSpec, sha256 } from '../services/specs';
import {
  createUpdate,
  findUpdate as findOwned,
  readSpec,
  setLinkedRepos,
  setTargetWorktree,
  setUpdate as setRow,
  specFile,
  startSpecFiles,
  toUpdate,
  updateTargets,
} from '../services/updates';
import type { RunManager } from '../runs/run-manager';
import { draftQuestions } from './runs';

const IdParams = z.object({ id: z.coerce.number().int().positive() });

export interface UpdateRoutesOptions {
  db: Db;
  /** Used when the user has not set a worktrees folder in Settings. */
  defaultWorktreesDir: string;
  runs: RunManager;
}

export async function updateRoutes(
  app: FastifyInstance,
  { db, defaultWorktreesDir, runs }: UpdateRoutesOptions,
): Promise<void> {
  const findUpdate = (userId: number, id: number) => findOwned(db, userId, id);
  const setUpdate = (id: number, changes: Parameters<typeof setRow>[2]) => setRow(db, id, changes);
  /** The spec and the worktree stay still while an agent works on the update. */
  const refuseWhileRunning = (update: { id: number; key: string }): void => {
    if (runs.isUpdateBusy(update.id)) {
      throw new HttpError(
        'conflict',
        `An agent is working on ${update.key}. Wait for it or stop the run.`,
      );
    }
  };

  app.get('/api/projects/:id/updates', async (request): Promise<UpdateListItem[]> => {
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
    const ofProject = db
      .select(getTableColumns(runRows))
      .from(runRows)
      .innerJoin(updates, eq(runRows.updateId, updates.id))
      .where(eq(updates.projectId, id))
      .all();
    const merges = new Map(
      db
        .select({ target: auditLog.target, at: auditLog.createdAt })
        .from(auditLog)
        .where(and(eq(auditLog.userId, owner.id), eq(auditLog.action, 'git.merge')))
        .orderBy(auditLog.id)
        .all()
        .map(({ target, at }) => [target, at.toISOString()]),
    );
    return rows.map(({ update, repo }) => {
      const own = ofProject.filter((run) => run.updateId === update.id);
      return {
        ...toUpdate(db, update, repo),
        costUsdEstimate: runsCost(own),
        mergedAt: update.state === 'merged' ? (merges.get(`update:${update.id}`) ?? null) : null,
        activeRun: own.find((run) => run.endedAt === null)?.kind ?? null,
      };
    });
  });

  app.post('/api/projects/:id/updates', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(CreateUpdateRequest, request.body);

    const { update, repo } = db.transaction((tx) => createUpdate(tx, owner.id, id, body));

    audit(db, owner.id, 'update.create', `update:${update.id}`, {
      key: update.key,
      ...(body.linkedRepoIds?.length ? { linkedRepoIds: body.linkedRepoIds } : {}),
    });
    return reply.code(201).send(toUpdate(db, update, repo));
  });

  app.get('/api/updates/:id', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { update, repo } = findUpdate(owner.id, id);
    return toUpdate(db, update, repo);
  });

  app.patch('/api/updates/:id', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(PatchUpdateRequest, request.body);
    const { update, repo } = findUpdate(owner.id, id);
    if (update.state === 'discarded' || update.state === 'merged') {
      throw new HttpError('conflict', `${update.key} is ${update.state} and can no longer change`);
    }
    // One transaction: the linked repos and the fields change together, or not at all.
    const row = db.transaction(() => {
      if (body.linkedRepoIds !== undefined) setLinkedRepos(db, update, body.linkedRepoIds);
      return setUpdate(id, {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.notes !== undefined ? { notes: body.notes.trim() } : {}),
        ...(body.risk !== undefined ? { risk: body.risk } : {}),
      });
    });
    audit(db, owner.id, 'update.edit', `update:${id}`, { fields: Object.keys(body) });
    return toUpdate(db, row, repo);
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

    const row = await startSpecFiles(db, owner.id, update, repo, defaultWorktreesDir);
    return toUpdate(db, row, repo);
  });

  /** The agent's last draft, while the user can still answer it. */
  function agentDraft(update: { id: number; state: string }): Spec['agentDraft'] {
    const run = update.state === 'spec_draft' ? runs.lastDraft(update.id) : null;
    return run === null ? null : { questions: draftQuestions(runs, run.id) };
  }

  app.get('/api/updates/:id/spec', async (request): Promise<Spec> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { update } = findUpdate(owner.id, id);
    return { ...(await readSpec(update)), agentDraft: agentDraft(update) };
  });

  /** Saves the spec. Changing an approved spec sends the update back to spec_draft. */
  app.put('/api/updates/:id/spec', async (request): Promise<Spec> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(SaveSpecRequest, request.body);
    const { update } = findUpdate(owner.id, id);
    refuseWhileRunning(update);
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
    return {
      content: body.content,
      hash,
      approved: update.specHashApproved === hash,
      agentDraft: agentDraft(findUpdate(owner.id, id).update),
    };
  });

  /**
   * spec_draft → spec_approved, only if the spec on disk is the one the user read.
   * The spec's risk becomes the update's; without a valid one, the current risk stays.
   */
  app.post('/api/updates/:id/spec/approve', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(ApproveSpecRequest, request.body);
    const { update, repo } = findUpdate(owner.id, id);
    refuseWhileRunning(update);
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
    const risk = riskFromSpec(spec.content);
    const row = setUpdate(id, {
      state: 'spec_approved',
      specHashApproved: spec.hash,
      ...(risk !== null ? { risk } : {}),
    });
    audit(db, owner.id, 'update.spec.approve', `update:${id}`, {
      hash: spec.hash,
      ...(row.risk !== update.risk ? { risk: { from: update.risk, to: row.risk } } : {}),
    });
    return toUpdate(db, row, repo);
  });

  /** Any open state → discarded. Removes the worktree (uncommitted files included), keeps the branch. */
  app.post('/api/updates/:id/discard', async (request): Promise<Update> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { update, repo } = findUpdate(owner.id, id);
    if (update.state === 'discarded' || update.state === 'merged') {
      throw new HttpError('conflict', `${update.key} is already ${update.state}`);
    }
    if (update.state === 'running' || runs.isUpdateBusy(update.id)) {
      throw new HttpError('conflict', `An agent is working on ${update.key}. Stop the run first.`);
    }
    // Linked repos first, the main one last: the update keeps its worktree until the end.
    const targets = updateTargets(db, update, repo).reverse();
    for (const target of targets) {
      if (target.worktreePath !== null && existsSync(target.worktreePath)) {
        const roots = getSettings(db, owner.id).allowedRoots;
        const repoPath = resolveInsideRoots(target.repo.path, roots);
        try {
          await removeWorktree(repoPath, target.worktreePath);
        } catch (error) {
          throw new HttpError(
            'conflict',
            `Could not remove the worktree of ${target.repo.name}: ${gitErrorLine(error)}`,
          );
        }
      }
    }
    // Recorded once every worktree is gone: after a failure the update keeps them all, and
    // discarding again skips the folders already removed.
    for (const target of targets) {
      if (target.linkId !== null) setTargetWorktree(db, id, target, { worktreePath: null });
    }
    const row = setUpdate(id, { state: 'discarded', worktreePath: null });
    audit(db, owner.id, 'update.discard', `update:${id}`, { branch: update.branch });
    return toUpdate(db, row, repo);
  });
}
