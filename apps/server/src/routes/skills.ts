import {
  AddSkillRequest,
  ToggleSkillRequest,
  WriteSkillRequest,
  type ProjectSkill,
  type SkillCandidates,
  type SkillContent,
} from '@factory/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { join } from 'node:path';
import { z } from 'zod';
import type { Db } from '../db';
import { projects, repos } from '../db/schema';
import { resolveInsideRoots } from '../fs/paths';
import { HttpError, parseInput } from '../http/errors';
import { audit, getOwner, getSettings } from '../services/owner';
import { detectStack, rank, type FoundSkill, type SkillCatalog } from '../skills/catalog';
import { SKILL_FILE, skillContent } from '../skills/files';
import { skillFolders, type SkillStore } from '../skills/skill-store';

const IdParams = z.object({ id: z.coerce.number().int().positive() });
/** A folder name. The app's own skills have stricter names, which the store checks. */
const SkillParams = IdParams.extend({
  name: z
    .string()
    .min(1)
    .max(255)
    .regex(/^(?!\.{1,2}$)[^/\\:]+$/, 'Not a valid skill name'),
});
const RepoSkillQuery = z.object({ repoId: z.coerce.number().int().positive().optional() });
const CandidateQuery = z.object({ skill: z.string().min(1).max(500) });

export interface SkillRoutesOptions {
  db: Db;
  skills: SkillStore;
  catalog: SkillCatalog;
}

/** The skills of a project: what its agents can load, and what can be added. */
export async function skillRoutes(
  app: FastifyInstance,
  { db, skills, catalog }: SkillRoutesOptions,
): Promise<void> {
  /** The project's repos that can be opened now. */
  function openRepos(userId: number, projectId: number) {
    const project = db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
      .get();
    if (!project) throw new HttpError('not_found', `Project ${projectId} not found`);
    const roots = getSettings(db, userId).allowedRoots;
    const open = db
      .select()
      .from(repos)
      .where(eq(repos.projectId, projectId))
      .orderBy(repos.name)
      .all()
      .flatMap((repo) => {
        try {
          return [{ id: repo.id, name: repo.name, path: resolveInsideRoots(repo.path, roots) }];
        } catch {
          return []; // Moved, or outside the allowed roots: its skills cannot be read now.
        }
      });
    return { open, roots };
  }

  /** Candidates are found again for each request: the client never sends a path. */
  function candidate(id: string): FoundSkill {
    const found = catalog.find().find((skill) => skill.id === id);
    if (!found) throw new HttpError('not_found', 'This skill is no longer there. Search again.');
    return found;
  }

  app.get('/api/projects/:id/skills', async (request): Promise<ProjectSkill[]> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { open, roots } = openRepos(owner.id, id);
    return skills.list(id, open, roots);
  });

  app.get('/api/projects/:id/skills/candidates', async (request): Promise<SkillCandidates> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { open, roots } = openRepos(owner.id, id);
    const stack = detectStack(open.map((repo) => repo.path));
    const here = new Set(skills.list(id, open, roots).map((skill) => skill.name));
    const found = catalog.find().filter((skill) => !here.has(skill.name));
    return { stack, candidates: rank(found, stack), catalog: catalog.info() };
  });

  /** Downloads Anthropic's public skills. Only on a click: the app does nothing online by itself. */
  app.post('/api/skills/catalog', async (_request, reply) => {
    const owner = getOwner(db);
    const info = await catalog.refresh();
    audit(db, owner.id, 'skill.catalog', null, { sha: info.sha });
    return reply.code(201).send(info);
  });

  app.get('/api/skills/candidate', async (request): Promise<SkillContent> => {
    const { skill } = parseInput(CandidateQuery, request.query);
    const { dir, name, source } = candidate(skill);
    return skillContent(dir, name, source);
  });

  app.post('/api/projects/:id/skills/add', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(AddSkillRequest, request.body);
    const { open, roots } = openRepos(owner.id, id);
    const { dir, name, source } = candidate(body.id);
    skills.add(id, dir, name, source, body.hash);
    audit(db, owner.id, 'skill.add', `project:${id}`, { name, source, hash: body.hash });
    return reply.code(201).send(skills.list(id, open, roots));
  });

  app.get('/api/projects/:id/skills/:name', async (request): Promise<SkillContent> => {
    const owner = getOwner(db);
    const { id, name } = parseInput(SkillParams, request.params);
    const { repoId } = parseInput(RepoSkillQuery, request.query);
    const { open, roots } = openRepos(owner.id, id);
    if (repoId === undefined) return skills.content(id, name);
    const repo = open.find((r) => r.id === repoId);
    const dir = repo && join(repo.path, '.claude', 'skills');
    if (!dir || !skillFolders(dir).includes(name)) {
      throw new HttpError('not_found', `The repo has no skill ${name}`);
    }
    // The folder or its SKILL.md can be a link to anywhere.
    const real = resolveInsideRoots(join(dir, name), roots);
    resolveInsideRoots(join(real, SKILL_FILE), roots);
    return skillContent(real, name, `.claude/skills/${name} in ${repo.name}`);
  });

  app.put('/api/projects/:id/skills/:name', async (request): Promise<ProjectSkill[]> => {
    const owner = getOwner(db);
    const { id, name } = parseInput(SkillParams, request.params);
    const body = parseInput(WriteSkillRequest, request.body);
    const { open, roots } = openRepos(owner.id, id);
    skills.write(id, name, body);
    audit(db, owner.id, 'skill.write', `project:${id}`, { name });
    return skills.list(id, open, roots);
  });

  app.patch('/api/projects/:id/skills/:name', async (request): Promise<ProjectSkill[]> => {
    const owner = getOwner(db);
    const { id, name } = parseInput(SkillParams, request.params);
    const { enabled, repoId } = parseInput(ToggleSkillRequest, request.body);
    const { open, roots } = openRepos(owner.id, id);
    if (repoId === null) skills.setEnabled(id, name, enabled);
    else {
      const repo = open.find((r) => r.id === repoId);
      if (!repo || !skillFolders(join(repo.path, '.claude', 'skills')).includes(name)) {
        throw new HttpError('not_found', `The repo has no skill ${name}`);
      }
      skills.setRepoSkill(id, repoId, name, enabled);
    }
    audit(db, owner.id, enabled ? 'skill.on' : 'skill.off', `project:${id}`, { name, repoId });
    return skills.list(id, open, roots);
  });

  app.delete('/api/projects/:id/skills/:name', async (request): Promise<ProjectSkill[]> => {
    const owner = getOwner(db);
    const { id, name } = parseInput(SkillParams, request.params);
    const { open, roots } = openRepos(owner.id, id);
    skills.remove(id, name);
    audit(db, owner.id, 'skill.remove', `project:${id}`, { name });
    return skills.list(id, open, roots);
  });
}
