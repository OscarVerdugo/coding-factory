import {
  AnswerPermissionRequest,
  RequestChangesRequest,
  SendRunMessageRequest,
  SpecDraftRequest,
  StartRunRequest,
  unfinishedSession,
  type Run,
  type RunDetail,
} from '@factory/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db';
import { HttpError, parseInput } from '../http/errors';
import { writeFileSync } from 'node:fs';
import {
  RUN_ALLOWED_TOOLS,
  RUN_DISALLOWED_TOOLS,
  SPEC_ALLOWED_TOOLS,
  SPEC_DISALLOWED_TOOLS,
} from '../runs/permissions';
import { sessionProfile } from '../runs/profile';
import { refuseBusyRepos, runScope, withScope } from '../runs/scope';
import {
  RUN_SYSTEM_PROMPT,
  continuePrompt,
  extractQuestions,
  extractSpec,
  fixPrompt,
  implementPrompt,
  specDraftPrompt,
  specReplyPrompt,
} from '../runs/prompts';
import type { RunManager } from '../runs/run-manager';
import type { SkillStore } from '../skills/skill-store';
import { audit, getOwner, getSettings, writePermissionMode } from '../services/owner';
import { sha256 } from '../services/specs';
import {
  findUpdate,
  readSpec,
  setUpdate,
  specFile,
  startSpecFiles,
  toUpdate,
} from '../services/updates';
import { saveWrittenChecklist, separateQa } from './qa';

const IdParams = z.object({ id: z.coerce.number().int().positive() });
/** States where the user reviews the agent's work. */
export const REVIEWABLE: ReadonlySet<string> = new Set([
  'agent_done',
  'in_review',
  'qa',
  'ready_to_merge',
]);

const RunParams = IdParams.extend({ runId: z.coerce.number().int().positive() });
const PermissionParams = z.object({ requestId: z.string().min(1).max(200) });

/** The questions a finished spec draft ended with. */
export function draftQuestions(runs: RunManager, runId: number): string | null {
  return extractQuestions(runs.answers(runId)[0] ?? null);
}

export interface RunRoutesOptions {
  db: Db;
  runs: RunManager;
  skills: SkillStore;
  /** Used when the user has not set a worktrees folder in Settings. */
  defaultWorktreesDir: string;
}

export async function runRoutes(
  app: FastifyInstance,
  { db, runs, skills, defaultWorktreesDir }: RunRoutesOptions,
): Promise<void> {
  /**
   * spec_approved → running: an `implement` run in the update's worktree. The repo's setup
   * command runs first, until a session has written code in this worktree. After a run that
   * did not finish, it continues that session unless the user asks for a fresh one. The first
   * run continues the session that drafted the spec, which has already read the code.
   */
  app.post('/api/updates/:id/run', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { fresh } = parseInput(StartRunRequest, request.body ?? {});
    const { update, repo } = findUpdate(db, owner.id, id);
    if (update.state !== 'spec_approved') {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Approve the spec before running.`,
      );
    }
    // The agent must work from the spec the user approved, not from a later edit on disk.
    const spec = await readSpec(update);
    if (!spec.approved) {
      throw new HttpError(
        'conflict',
        'The spec changed on disk since it was approved. Review and approve it again.',
      );
    }
    refuseBusyRepos(db, runs, update, repo);

    const settings = getSettings(db, owner.id);
    const unfinished = fresh ? null : unfinishedSession(runs.listRuns(id));
    const sessionId =
      unfinished ?? (fresh || runs.lastSession(id) !== null ? null : runs.warmDraftSession(id));
    const scope = runScope(db, owner.id, update, repo);
    const run = runs.start({
      userId: owner.id,
      updateId: id,
      repoId: repo.id,
      linkedRepoIds: scope.linkedRepoIds,
      kind: 'implement',
      ...(sessionId !== null ? { resumeSessionId: sessionId } : {}),
      ...(repo.setupCommand !== null && runs.lastSession(id) === null
        ? { setupCommand: repo.setupCommand }
        : {}),
      ...(runs.lastSession(id) === null ? { linkedSetups: scope.linkedSetups } : {}),
      input: {
        cwd: update.worktreePath!,
        additionalDirs: scope.additionalDirs,
        prompt: withScope(
          (unfinished !== null ? continuePrompt : implementPrompt)(
            update.key,
            update.specPath!,
            spec.content,
            !separateQa(update),
          ),
          scope,
        ),
        permissionMode: writePermissionMode(settings),
        appendSystemPrompt: RUN_SYSTEM_PROMPT,
        // Exact rules the user allowed always for this update, in an earlier run.
        allowedTools: [...RUN_ALLOWED_TOOLS, ...runs.grants(id)],
        askPermissions: true,
        disallowedTools: RUN_DISALLOWED_TOOLS,
        ...sessionProfile(
          update.worktreePath!,
          settings,
          skills.setup(update.projectId, repo.id, scope.linkedRepoIds),
          scope.additionalDirs,
        ),
      },
      onEnd: (reason) => {
        if (reason === 'done' && !separateQa(update)) {
          saveWrittenChecklist(db, runs, owner.id, id, run.id);
        }
        // done → in_review (agent_done is passed through at once: the diff is ready).
        // Anything else returns to spec_approved so the user can run again.
        setUpdate(db, id, { state: reason === 'done' ? 'in_review' : 'spec_approved' });
      },
    });
    setUpdate(db, id, { state: 'running' });
    audit(db, owner.id, 'run.start', `update:${id}`, {
      runId: run.id,
      kind: run.kind,
      resumed: sessionId !== null,
    });
    return reply.code(201).send(run);
  });

  /**
   * "Draft with agent": a read-only `spec` run. With `reply`, the user's answer to the last
   * draft, it goes on from that draft, in its session while that is cheap. Starts the spec first when the
   * update is an idea. When the run ends with a spec, it replaces `specs/<KEY>.md`; the
   * update stays in spec_draft for the user to review and approve.
   */
  app.post('/api/updates/:id/spec/draft', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { reply: answer } = parseInput(SpecDraftRequest, request.body ?? {});
    const found = findUpdate(db, owner.id, id);
    const repo = found.repo;
    let update = found.update;
    if (update.state !== 'idea' && update.state !== 'spec_draft') {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Only a spec draft can be drafted by the agent.`,
      );
    }
    refuseBusyRepos(db, runs, update, repo);
    const lastDraft = runs.lastDraft(id);
    if (answer !== undefined && lastDraft === null) {
      throw new HttpError('conflict', `The agent has not drafted the spec of ${update.key} yet.`);
    }
    if (update.state === 'idea') {
      update = await startSpecFiles(db, owner.id, update, repo, defaultWorktreesDir);
    }
    const current = await readSpec(update);
    const file = specFile(update);
    const key = update.key;

    const sessionId = answer !== undefined ? runs.warmDraftSession(id) : null;
    const settings = getSettings(db, owner.id);
    const scope = runScope(db, owner.id, update, repo);
    const run = runs.start({
      userId: owner.id,
      updateId: id,
      repoId: repo.id,
      linkedRepoIds: scope.linkedRepoIds,
      kind: 'spec',
      ...(sessionId !== null ? { resumeSessionId: sessionId } : {}),
      input: {
        cwd: update.worktreePath!,
        additionalDirs: scope.additionalDirs,
        prompt: withScope(
          answer !== undefined && sessionId !== null
            ? specReplyPrompt(update.specPath!, answer)
            : specDraftPrompt(
                key,
                update.title,
                update.notes,
                update.specPath!,
                current.content,
                answer !== undefined
                  ? { questions: draftQuestions(runs, lastDraft!.id), reply: answer }
                  : undefined,
              ),
          scope,
        ),
        permissionMode: writePermissionMode(settings),
        appendSystemPrompt: RUN_SYSTEM_PROMPT,
        allowedTools: SPEC_ALLOWED_TOOLS,
        disallowedTools: SPEC_DISALLOWED_TOOLS,
        ...sessionProfile(
          update.worktreePath!,
          settings,
          skills.setup(update.projectId, repo.id, scope.linkedRepoIds),
          scope.additionalDirs,
        ),
      },
      onEnd: (reason, { lastText }) => {
        if (reason !== 'done') return null;
        const spec = extractSpec(lastText);
        if (spec === null) {
          return 'The agent finished without a spec in <spec> tags. The draft was not changed.';
        }
        // Written before the run is reported as ended, so a client that reloads then sees it.
        writeFileSync(file, spec, 'utf8');
        setUpdate(db, id, {});
        audit(db, owner.id, 'update.spec.draft', `update:${id}`, {
          hash: sha256(spec),
          runId: run.id,
        });
        return null;
      },
    });
    audit(db, owner.id, 'run.start', `update:${id}`, {
      runId: run.id,
      kind: run.kind,
      resumed: sessionId !== null,
    });
    return reply.code(201).send({ run, update: toUpdate(db, update, repo) });
  });

  /**
   * in_review → running: "Request changes". A `fix` run resumes the agent's last session
   * with the review; when it ends, however it ends, the update is back in review.
   */
  app.post('/api/updates/:id/review/request-changes', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { comment } = parseInput(RequestChangesRequest, request.body);
    const { update, repo } = findUpdate(db, owner.id, id);
    if (!REVIEWABLE.has(update.state)) {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. Only an update in review can get changes.`,
      );
    }
    refuseBusyRepos(db, runs, update, repo);
    const sessionId = runs.lastSession(id);
    const spec = sessionId === null ? await readSpec(update) : null;
    const settings = getSettings(db, owner.id);
    const scope = runScope(db, owner.id, update, repo);
    const run = runs.start({
      userId: owner.id,
      updateId: id,
      repoId: repo.id,
      linkedRepoIds: scope.linkedRepoIds,
      kind: 'fix',
      ...(sessionId !== null ? { resumeSessionId: sessionId } : {}),
      input: {
        cwd: update.worktreePath!,
        additionalDirs: scope.additionalDirs,
        prompt: withScope(
          fixPrompt(
            update.key,
            comment,
            !separateQa(update),
            spec !== null ? { path: update.specPath!, content: spec.content } : undefined,
          ),
          scope,
        ),
        permissionMode: writePermissionMode(settings),
        appendSystemPrompt: RUN_SYSTEM_PROMPT,
        allowedTools: [...RUN_ALLOWED_TOOLS, ...runs.grants(id)],
        askPermissions: true,
        disallowedTools: RUN_DISALLOWED_TOOLS,
        ...sessionProfile(
          update.worktreePath!,
          settings,
          skills.setup(update.projectId, repo.id, scope.linkedRepoIds),
          scope.additionalDirs,
        ),
      },
      onEnd: (reason) => {
        if (reason === 'done' && !separateQa(update)) {
          saveWrittenChecklist(db, runs, owner.id, id, run.id);
        }
        setUpdate(db, id, { state: 'in_review' });
      },
    });
    setUpdate(db, id, { state: 'running' });
    audit(db, owner.id, 'review.request_changes', `update:${id}`, {
      runId: run.id,
      resumed: sessionId !== null,
      length: comment.length,
    });
    return reply.code(201).send(run);
  });

  app.get('/api/updates/:id/runs', async (request): Promise<Run[]> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    findUpdate(db, owner.id, id);
    return runs.listRuns(id);
  });

  app.get('/api/updates/:id/runs/:runId', async (request): Promise<RunDetail> => {
    const owner = getOwner(db);
    const { id, runId } = parseInput(RunParams, request.params);
    findUpdate(db, owner.id, id);
    return runs.getDetail(id, runId);
  });

  /** Checks the run belongs to the owner's update before acting on it. */
  function ownedRun(params: unknown): { userId: number; updateId: number; runId: number } {
    const owner = getOwner(db);
    const { id, runId } = parseInput(RunParams, params);
    findUpdate(db, owner.id, id);
    runs.getDetail(id, runId);
    return { userId: owner.id, updateId: id, runId };
  }

  app.post('/api/updates/:id/runs/:runId/message', async (request, reply) => {
    const { userId, updateId, runId } = ownedRun(request.params);
    const { text } = parseInput(SendRunMessageRequest, request.body);
    try {
      await runs.sendMessage(runId, text);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError('conflict', error instanceof Error ? error.message : String(error));
    }
    audit(db, userId, 'run.message', `update:${updateId}`, { runId, length: text.length });
    return reply.code(204).send();
  });

  app.post('/api/updates/:id/runs/:runId/interrupt', async (request, reply) => {
    const { userId, updateId, runId } = ownedRun(request.params);
    await runs.interrupt(runId);
    audit(db, userId, 'run.interrupt', `update:${updateId}`, { runId });
    return reply.code(204).send();
  });

  app.post('/api/updates/:id/runs/:runId/permissions/:requestId', async (request, reply) => {
    const { runId } = ownedRun(request.params);
    const { requestId } = parseInput(PermissionParams, request.params);
    const body = parseInput(AnswerPermissionRequest, request.body);
    runs.answerPermission(runId, requestId, body);
    return reply.code(204).send();
  });

  app.post('/api/updates/:id/runs/:runId/stop', async (request, reply) => {
    const { userId, updateId, runId } = ownedRun(request.params);
    await runs.stop(runId);
    audit(db, userId, 'run.stop', `update:${updateId}`, { runId });
    return reply.code(204).send();
  });
}
