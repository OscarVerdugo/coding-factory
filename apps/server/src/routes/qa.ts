import {
  QaGenOutput,
  QaItemInput,
  QaResultRequest,
  type QaChecklist,
  type QaRunResponse,
  type QaState,
  type Run,
} from '@factory/shared';
import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { Db } from '../db';
import { diffFiles, mergeBase } from '../git/update-git';
import { HttpError, parseInput } from '../http/errors';
import {
  QA_ALLOWED_TOOLS,
  QA_DISALLOWED_TOOLS,
  RUN_ALLOWED_TOOLS,
  RUN_DISALLOWED_TOOLS,
} from '../runs/permissions';
import { readOnlyProfile, sessionProfile } from '../runs/profile';
import { refuseBusyRepos, runScope, withScope } from '../runs/scope';
import {
  QA_SYSTEM_PROMPT,
  RUN_SYSTEM_PROMPT,
  extractQa,
  qaFixPrompt,
  qaGenPrompt,
} from '../runs/prompts';
import type { RunManager } from '../runs/run-manager';
import type { SkillStore } from '../skills/skill-store';
import { audit, getOwner, getSettings, writePermissionMode } from '../services/owner';
import {
  addQaItems,
  clearQa,
  deleteQaItem,
  findQaItem,
  listQa,
  qaPassed,
  replaceAgentQa,
  setQaItem,
  toQaItem,
} from '../services/qa';
import {
  codeHash,
  findUpdate,
  readSpec,
  setUpdate,
  toUpdate,
  updateTargets,
} from '../services/updates';

const IdParams = z.object({ id: z.coerce.number().int().positive() });
const ItemParams = IdParams.extend({ itemId: z.coerce.number().int().positive() });

/**
 * What the CLI checks the agent's answer against (`--json-schema`). Zod checks it again.
 * Without `$schema`: the CLI's validator (2.1.351) does not know the 2020-12 meta-schema.
 */
export const QA_JSON_SCHEMA: Record<string, unknown> = (() => {
  const schema: Record<string, unknown> = { ...z.toJSONSchema(QaGenOutput) };
  delete schema['$schema'];
  return schema;
})();

/** States where the checklist is used: being checked, or passed and waiting for the merge. */
const QA_STATES: ReadonlySet<string> = new Set(['qa', 'ready_to_merge']);

/** The agent answered, and its answer is that there is nothing to check by hand. */
const NOTHING_TO_CHECK =
  'The agent found nothing that needs a manual check. Add checks by hand, or finish QA.';

type Found = ReturnType<typeof findUpdate>;

/** True while the newest run of the update is a `qa_gen` run that has not ended. */
function generating(runs: RunManager, updateId: number): boolean {
  const [latest] = runs.listRuns(updateId);
  return latest?.kind === 'qa_gen' && latest.endedAt === null;
}

/**
 * Who writes the checklist: the agent that wrote the code, at the end of its run, except
 * for high risk. There a separate `qa_gen` run reads the diff with fresh eyes (Oscar's
 * call, 2026-12-20, ADR 0010).
 */
export const separateQa = (update: Found['update']): boolean => update.risk === 'high';

/** The newest valid `<qa>` checklist of a run that wrote code, or null. */
function writtenChecklist(runs: RunManager, runId: number): QaGenOutput | null {
  for (const text of runs.answers(runId)) {
    const output = parseQaOutput(extractQa(text));
    if (output !== null) return output;
  }
  return null;
}

/** Saves the checklist that a finished `implement` or `fix` run ended with, if it has one. */
export function saveWrittenChecklist(
  db: Db,
  runs: RunManager,
  userId: number,
  updateId: number,
  runId: number,
): void {
  const output = writtenChecklist(runs, runId);
  if (output === null) return;
  replaceAgentQa(db, updateId, output.items);
  audit(db, userId, 'qa.generate', `update:${updateId}`, { runId, items: output.items.length });
}

/** Why the agent's last attempt wrote no checklist, or null when it did its job. */
function generationProblem(runs: RunManager, updateId: number): string | null {
  for (const run of runs.listRuns(updateId)) {
    if (run.kind === 'qa_gen') {
      return run.endedAt === null || run.endMessage === NOTHING_TO_CHECK ? null : run.endMessage;
    }
    // A fix without a checklist leaves the earlier one as it was.
    if (run.kind !== 'spec' && writtenChecklist(runs, run.id) !== null) return null;
  }
  return 'The agent finished without a valid checklist. Generate it, or add the checks by hand.';
}

/**
 * Starts a read-only `qa_gen` run that answers with the checklist (design-v0.1 §7). The
 * items are added when the run ends; until then the checklist is `generating`.
 */
export async function startQaGen(
  db: Db,
  runs: RunManager,
  skills: SkillStore,
  userId: number,
  { update, repo }: Found,
): Promise<Run> {
  refuseBusyRepos(db, runs, update, repo);
  const worktree = update.worktreePath!;
  const spec = await readSpec(update);
  const base = await mergeBase(worktree, repo.baseBranch);
  const files = (await diffFiles(worktree, base)).map((file) => file.path);
  const settings = getSettings(db, userId);
  const id = update.id;
  const scope = runScope(db, userId, update, repo);
  const run = runs.start({
    userId,
    updateId: id,
    repoId: repo.id,
    linkedRepoIds: scope.linkedRepoIds,
    kind: 'qa_gen',
    input: {
      cwd: worktree,
      additionalDirs: scope.additionalDirs,
      prompt: withScope(
        qaGenPrompt({
          key: update.key,
          title: update.title,
          baseBranch: repo.baseBranch,
          mergeBase: base,
          files,
          specPath: update.specPath!,
          spec: spec.content,
        }),
        scope,
      ),
      permissionMode: 'plan',
      appendSystemPrompt: QA_SYSTEM_PROMPT,
      allowedTools: QA_ALLOWED_TOOLS,
      disallowedTools: QA_DISALLOWED_TOOLS,
      jsonSchema: QA_JSON_SCHEMA,
      ...readOnlyProfile(
        worktree,
        settings,
        skills.setup(update.projectId, repo.id, scope.linkedRepoIds),
        scope.additionalDirs,
      ),
    },
    onEnd: (reason, { lastText }) => {
      // However the run ends, clients reload the update: the checklist is no longer generating.
      setUpdate(db, id, {});
      if (reason !== 'done') return null;
      const output = parseQaOutput(lastText);
      if (output === null) {
        return 'The agent did not answer with a valid checklist. Add the checks by hand, or generate it again.';
      }
      addQaItems(db, id, output.items);
      audit(db, userId, 'qa.generate', `update:${id}`, {
        runId: run.id,
        items: output.items.length,
      });
      return output.items.length === 0 ? NOTHING_TO_CHECK : null;
    },
  });
  return run;
}

/** The agent's structured answer, checked with Zod; null when it is missing or invalid. */
export function parseQaOutput(text: string | null): QaGenOutput | null {
  if (text === null) return null;
  try {
    const parsed = QaGenOutput.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface QaRoutesOptions {
  db: Db;
  runs: RunManager;
  skills: SkillStore;
}

/** The manual QA checklist and its merge gate (design-v0.1 §5, §7). */
export async function qaRoutes(
  app: FastifyInstance,
  { db, runs, skills }: QaRoutesOptions,
): Promise<void> {
  function load(params: unknown) {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, params);
    return { owner, id, ...findUpdate(db, owner.id, id) };
  }

  async function checklist(update: Found['update'], repo: Found['repo']): Promise<QaChecklist> {
    const worktree = update.worktreePath;
    // Once merged, the checklist is what was merged; the worktree is gone or being deleted.
    const current =
      update.state === 'merged' ||
      worktree === null ||
      !existsSync(worktree) ||
      update.diffHashQa === null
        ? true
        : (await codeHash(updateTargets(db, update, repo)).catch(() => null)) === update.diffHashQa;
    const items = listQa(db, update.id).map(toQaItem);
    return {
      items,
      generating: generating(runs, update.id),
      current,
      problem: items.length === 0 ? generationProblem(runs, update.id) : null,
    };
  }

  async function state(id: number): Promise<QaState> {
    const { update, repo } = findUpdate(db, getOwner(db).id, id);
    return { checklist: await checklist(update, repo), update: toUpdate(db, update, repo) };
  }

  /** The checklist can change: the update is in QA and no agent is working on it. */
  function editable({ update }: Found): void {
    if (!QA_STATES.has(update.state)) {
      throw new HttpError(
        'conflict',
        `${update.key} is ${update.state}. The checklist is used once the code is approved.`,
      );
    }
    if (runs.isUpdateBusy(update.id)) {
      throw new HttpError(
        'conflict',
        `An agent is working on ${update.key}. Wait for it or stop the run.`,
      );
    }
  }

  /** qa ⇄ ready_to_merge: ready exactly when every item passed. */
  function settle(id: number): void {
    const { update } = findUpdate(db, getOwner(db).id, id);
    const next = qaPassed(listQa(db, id)) ? 'ready_to_merge' : 'qa';
    setUpdate(db, id, next !== update.state ? { state: next } : {});
  }

  app.get('/api/updates/:id/qa', async (request): Promise<QaChecklist> => {
    const { update, repo } = load(request.params);
    return checklist(update, repo);
  });

  app.post('/api/updates/:id/qa/items', async (request, reply) => {
    const found = load(request.params);
    const input = parseInput(QaItemInput, request.body);
    editable(found);
    const [row] = addQaItems(db, found.id, [{ ...input, source: 'user' }]);
    audit(db, found.owner.id, 'qa.item.add', `update:${found.id}`, { itemId: row!.id });
    settle(found.id);
    return reply.code(201).send(await state(found.id));
  });

  app.put('/api/updates/:id/qa/items/:itemId', async (request): Promise<QaState> => {
    const found = load(request.params);
    const { itemId } = parseInput(ItemParams, request.params);
    const input = parseInput(QaItemInput, request.body);
    editable(found);
    findQaItem(db, found.id, itemId);
    setQaItem(db, itemId, input);
    audit(db, found.owner.id, 'qa.item.edit', `update:${found.id}`, { itemId });
    return state(found.id);
  });

  app.delete('/api/updates/:id/qa/items/:itemId', async (request): Promise<QaState> => {
    const found = load(request.params);
    const { itemId } = parseInput(ItemParams, request.params);
    editable(found);
    findQaItem(db, found.id, itemId);
    deleteQaItem(db, itemId);
    audit(db, found.owner.id, 'qa.item.delete', `update:${found.id}`, { itemId });
    settle(found.id);
    return state(found.id);
  });

  /** Pass, fail (with a note) or reset one item. The last pass makes the update ready to merge. */
  app.post('/api/updates/:id/qa/items/:itemId/result', async (request): Promise<QaState> => {
    const found = load(request.params);
    const { itemId } = parseInput(ItemParams, request.params);
    const { status, note } = parseInput(QaResultRequest, request.body);
    editable(found);
    findQaItem(db, found.id, itemId);
    if (!(await checklist(found.update, found.repo)).current) {
      throw new HttpError(
        'conflict',
        'The code changed since QA started. Approve it again from the Diff tab, then check it.',
      );
    }
    setQaItem(db, itemId, { status, note });
    audit(db, found.owner.id, 'qa.item.result', `update:${found.id}`, { itemId, status });
    settle(found.id);
    return state(found.id);
  });

  /** An empty checklist: the user decides nothing needs a manual check. */
  app.post('/api/updates/:id/qa/complete', async (request): Promise<QaState> => {
    const found = load(request.params);
    editable(found);
    const rows = listQa(db, found.id);
    if (rows.some((row) => row.status !== 'passed')) {
      throw new HttpError('conflict', 'Every check must pass before QA is done.');
    }
    setUpdate(db, found.id, { state: 'ready_to_merge' });
    audit(db, found.owner.id, 'qa.complete', `update:${found.id}`, { items: rows.length });
    return state(found.id);
  });

  /** "Regenerate": the checklist is replaced by a new `qa_gen` run. */
  app.post('/api/updates/:id/qa/generate', async (request, reply) => {
    const found = load(request.params);
    editable(found);
    if (found.update.worktreePath === null || !existsSync(found.update.worktreePath)) {
      throw new HttpError('conflict', `${found.update.key} has no worktree.`);
    }
    const run = await startQaGen(db, runs, skills, found.owner.id, found);
    clearQa(db, found.id);
    const row = setUpdate(db, found.id, { state: 'qa' });
    audit(db, found.owner.id, 'run.start', `update:${found.id}`, { runId: run.id, kind: run.kind });
    const body: QaRunResponse = { run, update: toUpdate(db, row, found.repo) };
    return reply.code(201).send(body);
  });

  /**
   * qa → running: one `fix` run with every failed check. It resumes the agent's session;
   * when it ends the update is back in review, and approving the new code resets QA.
   */
  app.post('/api/updates/:id/qa/send-failures', async (request, reply) => {
    const found = load(request.params);
    const { id, update, repo, owner } = found;
    editable(found);
    const failed = listQa(db, id).filter((row) => row.status === 'failed');
    if (failed.length === 0) throw new HttpError('conflict', 'No check has failed.');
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
          qaFixPrompt(
            update.key,
            failed,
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
    const row = setUpdate(db, id, { state: 'running' });
    audit(db, owner.id, 'qa.send_failures', `update:${id}`, {
      runId: run.id,
      resumed: sessionId !== null,
      items: failed.map((item) => item.id),
    });
    const body: QaRunResponse = { run, update: toUpdate(db, row, repo) };
    return reply.code(201).send(body);
  });
}
