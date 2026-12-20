import {
  AddRepoRequest,
  ScanReposRequest,
  type ScanReposResponse,
  CreateProjectRequest,
  UpdateProjectRequest,
  UpdateRepoRequest,
  parseSetupCommand,
  type Project,
  type ProjectDetail,
  type Repo,
  type RepoStatus,
} from '@factory/shared';
import { and, count, eq, isNotNull, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { ChatManager } from '../chats/chat-manager';
import type { Db } from '../db';
import { projects, repos, updateRepos, updates } from '../db/schema';
import { childFolders, MAX_ENTRIES } from '../fs/browser';
import { resolveInsideRoots } from '../fs/paths';
import { branchExists, detectBaseBranch, getStatus, gitErrorLine, isRepoRoot } from '../git/git';
import { HttpError, parseInput } from '../http/errors';
import { audit, getOwner, getSettings } from '../services/owner';

const IdParams = z.object({ id: z.coerce.number().int().positive() });

type ProjectRow = typeof projects.$inferSelect;
type RepoRow = typeof repos.$inferSelect;

const ALREADY_IN_PROJECT = 'This repo is already in the project';

function toProject(row: ProjectRow, repoCount: number): Project {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    repoCount,
    createdAt: row.createdAt.toISOString(),
  };
}

function toRepo(row: RepoRow): Repo {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    path: row.path,
    baseBranch: row.baseBranch,
    setupCommand: row.setupCommand,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function projectRoutes(
  app: FastifyInstance,
  { db, chats }: { db: Db; chats: ChatManager },
): Promise<void> {
  /** Deleting a repo deletes its chats: not while an agent answers in one. */
  function assertNoActiveChat(projectId: number): void {
    if (chats.isProjectActive(projectId)) {
      throw new HttpError(
        'conflict',
        'The agent is answering in a chat of this project. Stop it first.',
      );
    }
  }

  function findProject(userId: number, id: number): ProjectRow {
    const row = db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.userId, userId)))
      .get();
    if (!row) throw new HttpError('not_found', `Project ${id} not found`);
    return row;
  }

  /** A repo of the owner, joined through its project so ownership is always checked. */
  function findRepo(userId: number, id: number): RepoRow {
    const row = db
      .select({ repo: repos })
      .from(repos)
      .innerJoin(projects, eq(repos.projectId, projects.id))
      .where(and(eq(repos.id, id), eq(projects.userId, userId)))
      .get();
    if (!row) throw new HttpError('not_found', `Repo ${id} not found`);
    return row.repo;
  }

  function repoCount(projectId: number): number {
    return (
      db.select({ n: count() }).from(repos).where(eq(repos.projectId, projectId)).get()?.n ?? 0
    );
  }

  /**
   * Refuses to unregister repos that still have update worktrees on disk:
   * their folders would be left behind with nothing in the app pointing to them.
   */
  function assertNoWorktrees(where: SQL, what: string): void {
    const open = db
      .select({ key: updates.key })
      .from(updates)
      .where(and(where, isNotNull(updates.worktreePath)))
      .all();
    if (open.length > 0) {
      throw new HttpError(
        'conflict',
        `${what} still has worktrees for ${open.map((u) => u.key).join(', ')}. Discard those updates first.`,
      );
    }
  }

  app.get('/api/projects', async (): Promise<Project[]> => {
    const owner = getOwner(db);
    const rows = db
      .select()
      .from(projects)
      .where(eq(projects.userId, owner.id))
      .orderBy(projects.name)
      .all();
    return rows.map((row) => toProject(row, repoCount(row.id)));
  });

  app.post('/api/projects', async (request, reply) => {
    const owner = getOwner(db);
    const body = parseInput(CreateProjectRequest, request.body);
    const clash = db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.userId, owner.id), eq(projects.keyPrefix, body.keyPrefix)))
      .get();
    if (clash) throw new HttpError('conflict', `Key prefix ${body.keyPrefix} is already used`);

    const row = db
      .insert(projects)
      .values({ userId: owner.id, name: body.name, keyPrefix: body.keyPrefix })
      .returning()
      .get();
    audit(db, owner.id, 'project.create', `project:${row.id}`, { name: row.name });
    const result: Project = toProject(row, 0);
    return reply.code(201).send(result);
  });

  app.get('/api/projects/:id', async (request): Promise<ProjectDetail> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const row = findProject(owner.id, id);
    const repoRows = db
      .select()
      .from(repos)
      .where(eq(repos.projectId, id))
      .orderBy(repos.name)
      .all();
    return { ...toProject(row, repoRows.length), repos: repoRows.map(toRepo) };
  });

  app.patch('/api/projects/:id', async (request): Promise<Project> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(UpdateProjectRequest, request.body);
    findProject(owner.id, id);
    const row = db
      .update(projects)
      .set({ name: body.name, updatedAt: new Date() })
      .where(eq(projects.id, id))
      .returning()
      .get();
    if (!row) throw new HttpError('not_found', `Project ${id} not found`);
    audit(db, owner.id, 'project.rename', `project:${id}`, { name: body.name });
    return toProject(row, repoCount(id));
  });

  /** Unregisters the project and its repos. Never touches files on disk. */
  app.delete('/api/projects/:id', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const row = findProject(owner.id, id);
    assertNoWorktrees(eq(updates.projectId, id), 'This project');
    assertNoActiveChat(id);
    db.delete(projects).where(eq(projects.id, id)).run();
    audit(db, owner.id, 'project.delete', `project:${id}`, { name: row.name });
    return reply.code(204).send();
  });

  /**
   * Adds the repo at `path`, already resolved inside the allowed roots. Used by the single
   * add and by the folder scan.
   */
  async function addRepoAt(
    userId: number,
    projectId: number,
    path: string,
    requestedBase?: string,
  ): Promise<Repo> {
    if (!(await isRepoRoot(path))) {
      throw new HttpError('bad_request', 'Not the top folder of a git repository');
    }
    const existing = db
      .select({ id: repos.id })
      .from(repos)
      .where(and(eq(repos.projectId, projectId), eq(repos.path, path)))
      .get();
    if (existing) throw new HttpError('conflict', ALREADY_IN_PROJECT);

    let baseBranch: string;
    if (requestedBase !== undefined) {
      if (!(await branchExists(path, requestedBase))) {
        throw new HttpError('bad_request', `Branch ${requestedBase} does not exist in this repo`);
      }
      baseBranch = requestedBase;
    } else {
      baseBranch = await detectBaseBranch(path);
    }

    const row = db
      .insert(repos)
      .values({ projectId, path, name: basename(path), baseBranch })
      .returning()
      .get();
    audit(db, userId, 'repo.add', `repo:${row.id}`, { projectId, path });
    return toRepo(row);
  }

  app.post('/api/projects/:id/repos', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(AddRepoRequest, request.body);
    findProject(owner.id, id);

    const { allowedRoots } = getSettings(db, owner.id);
    const path = resolveInsideRoots(body.path, allowedRoots);
    const result: Repo = await addRepoAt(owner.id, id, path, body.baseBranch);
    return reply.code(201).send(result);
  });

  /**
   * Adds every git repo directly inside a folder. Only the folder's own children are read,
   * never deeper, with the same filter as the folder picker.
   */
  app.post('/api/projects/:id/repos/scan', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(ScanReposRequest, request.body);
    findProject(owner.id, id);

    const { allowedRoots } = getSettings(db, owner.id);
    const folder = resolveInsideRoots(body.path, allowedRoots);
    const candidates: string[] = [];
    for (const name of childFolders(folder).slice(0, MAX_ENTRIES)) {
      let child: string;
      try {
        child = resolveInsideRoots(join(folder, name), allowedRoots);
      } catch {
        continue;
      }
      if (await isRepoRoot(child)) candidates.push(child);
    }
    if (candidates.length === 0) {
      throw new HttpError('bad_request', 'No git repos directly inside this folder');
    }

    const result: ScanReposResponse = { added: [], skipped: [] };
    for (const path of candidates) {
      try {
        result.added.push(await addRepoAt(owner.id, id, path));
      } catch (error) {
        const reason =
          error instanceof HttpError
            ? error.message === ALREADY_IN_PROJECT
              ? 'already in the project'
              : error.message
            : gitErrorLine(error);
        result.skipped.push({ path, reason });
      }
    }
    return reply.code(201).send(result);
  });

  /** Sets or clears the repo's setup command. It runs on the user's machine: see ADR 0009. */
  app.patch('/api/repos/:id', async (request): Promise<Repo> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(UpdateRepoRequest, request.body);
    const repo = findRepo(owner.id, id);

    let setupCommand: string | null = null;
    if (body.setupCommand !== null && !/^ *$/.test(body.setupCommand)) {
      const parsed = parseSetupCommand(body.setupCommand);
      if (!parsed.ok) throw new HttpError('bad_request', parsed.message);
      setupCommand = [parsed.program, ...parsed.args].join(' ');
    }
    if (setupCommand === repo.setupCommand) return toRepo(repo);

    const row = db
      .update(repos)
      .set({ setupCommand, updatedAt: new Date() })
      .where(eq(repos.id, id))
      .returning()
      .get()!;
    audit(db, owner.id, 'repo.setup_command', `repo:${id}`, {
      from: repo.setupCommand,
      to: setupCommand,
    });
    return toRepo(row);
  });

  /** Unregisters the repo. Never touches files on disk. */
  app.delete('/api/repos/:id', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const repo = findRepo(owner.id, id);
    assertNoWorktrees(eq(updates.repoId, id), 'This repo');
    assertNoActiveChat(repo.projectId);
    // A repo linked to another repo's update can have a worktree too.
    const linked = db
      .select({ key: updates.key })
      .from(updateRepos)
      .innerJoin(updates, eq(updateRepos.updateId, updates.id))
      .where(and(eq(updateRepos.repoId, id), isNotNull(updateRepos.worktreePath)))
      .all();
    if (linked.length > 0) {
      throw new HttpError(
        'conflict',
        `This repo still has worktrees for ${linked.map((u) => u.key).join(', ')}. Discard those updates first.`,
      );
    }
    db.delete(repos).where(eq(repos.id, id)).run();
    audit(db, owner.id, 'repo.remove', `repo:${id}`, { path: repo.path });
    return reply.code(204).send();
  });

  app.get('/api/repos/:id/status', async (request): Promise<RepoStatus> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const repo = findRepo(owner.id, id);
    // Roots can change after a repo was added: check again before running git.
    const path = resolveInsideRoots(repo.path, getSettings(db, owner.id).allowedRoots);
    const status = await getStatus(path);
    return {
      repoId: repo.id,
      ...status,
      clean: status.staged + status.unstaged + status.untracked + status.conflicted === 0,
      checkedAt: new Date().toISOString(),
    };
  });
}
