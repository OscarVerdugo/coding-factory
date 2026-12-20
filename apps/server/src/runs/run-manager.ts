import type { AgentDriver, RunHandle, StartRunInput } from '@factory/engine';
import type {
  EndReason,
  PermissionDecision,
  Run,
  RunDetail,
  RunEvent,
  RunEventOf,
  RunKind,
} from '@factory/shared';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db';
import { auditLog, permissionGrants, runEvents, runs, updates } from '../db/schema';
import { HttpError } from '../http/errors';
import { getOwner } from '../services/owner';
import { SERVER_RESTART_MESSAGE, endMessage } from './end-message';
import type { TopicHub } from './hub';
import { projectTopic, updateTopic } from './hub';
import { setupDonePrompt } from './prompts';
import { SETUP_TIMEOUT_MS, startSetup, type SetupHandle } from './setup';

type RunRow = typeof runs.$inferSelect;

export function toRun(row: RunRow): Run {
  return {
    id: row.id,
    updateId: row.updateId,
    kind: row.kind,
    status: row.status,
    sessionId: row.sessionId,
    model: row.model,
    claudeVersion: row.claudeVersion,
    costUsdEstimate: row.costUsdEstimate,
    numTurns: row.numTurns,
    durationMs: row.durationMs,
    endMessage: row.endMessage,
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
  };
}

/** A setup command and the worktree it runs in. */
export interface SetupStep {
  command: string;
  cwd: string;
}

export interface StartRunParams {
  userId: number;
  updateId: number;
  /** One run per repo at a time in v0.1 (design-v0.1 §1). The main repo of the update. */
  repoId: number;
  /** The update's linked repos (ADR 0011): busy too while the run lasts. */
  linkedRepoIds?: readonly number[];
  kind: RunKind;
  input: StartRunInput;
  resumeSessionId?: string;
  /** Runs in `input.cwd` before the agent, which starts only if it succeeds (ADR 0009). */
  setupCommand?: string;
  /** Setup commands of linked repos, each in its own worktree, after the main one. */
  linkedSetups?: readonly SetupStep[];
  /**
   * Called once when the run ends, before the run row is final. Applies the update's next
   * state. May return a message for the user that replaces the default end message.
   */
  onEnd: (reason: EndReason, result: { lastText: string | null }) => string | null | void;
}

/** Nobody answered a permission request in time (Oscar's call, 2026-12-17: 10 minutes). */
export const PERMISSION_TIMEOUT_MS = 10 * 60 * 1000;
export const PERMISSION_TIMEOUT_MESSAGE =
  'Nobody answered this permission request within 10 minutes, so it was denied. Continue without it, or explain what you need in your final message.';

/** The CLI caches prompts for 1 hour. Five minutes less, so the next run still starts in time. */
export const WARM_SESSION_MS = 55 * 60 * 1000;

interface PendingPermission {
  tool: string;
  rule: string | null;
  timer: NodeJS.Timeout;
}

interface ActiveRun {
  runId: number;
  userId: number;
  updateId: number;
  /** Every repo the run works in. */
  repoIds: readonly number[];
  /** Null while the setup command runs, and if it fails. */
  handle: RunHandle | null;
  setup: SetupHandle | null;
  /** The agent must not start after this, even if the setup just succeeded. */
  stopRequested: boolean;
  /** End message of a run whose setup failed. */
  setupFailure: string | null;
  seq: number;
  /** Errors of the last turn, for the end message. */
  lastTurnErrors: string[];
  /** What the CLI last said about the user's usage limit. */
  limit: RunEventOf<'limit'> | null;
  /** Final text of the last turn, for run kinds that produce a document (spec). */
  lastTurnText: string | null;
  finished: Promise<void>;
  /** Permission requests waiting for the user. */
  pending: Map<string, PendingPermission>;
}

/**
 * Starts agent runs through the driver, stores their events, publishes them live and
 * keeps the run row up to date. Runs live in this process: a server restart ends them.
 */
export class RunManager {
  private readonly active = new Map<number, ActiveRun>();

  constructor(
    private readonly db: Db,
    private readonly driver: AgentDriver,
    private readonly hub: TopicHub,
    private readonly now: () => Date = () => new Date(),
    private readonly permissionTimeoutMs: number = PERMISSION_TIMEOUT_MS,
    private readonly setupTimeoutMs: number = SETUP_TIMEOUT_MS,
  ) {}

  /**
   * Runs left open by a previous server process cannot be continued: they end as errors.
   * Returns them so the caller can restore their updates' state.
   */
  recover(): Run[] {
    const orphans = this.db
      .select()
      .from(runs)
      .where(inArray(runs.status, ['running', 'waiting']))
      .all();
    const userId = orphans.length > 0 ? getOwner(this.db).id : 0;
    return orphans.map((row) => {
      this.auditRun(userId, row.id, 'run.end', {
        reason: 'error',
        endMessage: SERVER_RESTART_MESSAGE,
      });
      return toRun(
        this.db
          .update(runs)
          .set({
            status: 'error',
            endMessage: SERVER_RESTART_MESSAGE,
            endedAt: this.now(),
          })
          .where(eq(runs.id, row.id))
          .returning()
          .get()!,
      );
    });
  }

  isUpdateBusy(updateId: number): boolean {
    return [...this.active.values()].some((run) => run.updateId === updateId);
  }

  /** Whether a run is working in any of these repos. */
  isRepoBusy(repoIds: number | readonly number[]): boolean {
    const ids = typeof repoIds === 'number' ? [repoIds] : repoIds;
    return [...this.active.values()].some((run) => run.repoIds.some((id) => ids.includes(id)));
  }

  /** Returns before the run can end, so the caller can set the update's state after it. */
  start(params: StartRunParams): Run {
    if (this.isRepoBusy(repoIdsOf(params))) {
      throw new HttpError('conflict', 'Another run is already working in this repo.');
    }
    const row = this.db
      .insert(runs)
      .values({
        updateId: params.updateId,
        kind: params.kind,
        status: 'running',
        startedAt: this.now(),
      })
      .returning()
      .get();
    const active: ActiveRun = {
      runId: row.id,
      userId: params.userId,
      updateId: params.updateId,
      repoIds: repoIdsOf(params),
      handle: setupSteps(params).length === 0 ? this.startAgent(params) : null,
      setup: null,
      stopRequested: false,
      setupFailure: null,
      seq: 0,
      lastTurnErrors: [],
      limit: null,
      lastTurnText: null,
      finished: Promise.resolve(),
      pending: new Map(),
    };
    this.active.set(row.id, active);
    active.finished = this.consume(active, params);
    this.publishProject(params.updateId);
    return toRun(row);
  }

  private startAgent(params: StartRunParams): RunHandle {
    return params.resumeSessionId !== undefined
      ? this.driver.resume(params.resumeSessionId, params.input)
      : this.driver.start(params.input);
  }

  async sendMessage(runId: number, text: string): Promise<void> {
    await this.handle(runId).sendUserMessage(text);
  }

  async interrupt(runId: number): Promise<void> {
    await this.handle(runId).interrupt();
  }

  async stop(runId: number): Promise<void> {
    const active = this.active.get(runId);
    if (!active) throw new HttpError('conflict', `Run ${runId} is not active.`);
    await this.stopActive(active);
  }

  private async stopActive(active: ActiveRun): Promise<void> {
    active.stopRequested = true;
    if (active.handle !== null) await active.handle.stop();
    else await active.setup?.stop();
  }

  /** Rules granted with "always for this update", oldest first. */
  grants(updateId: number): string[] {
    return this.db
      .select({ rule: permissionGrants.rule })
      .from(permissionGrants)
      .where(eq(permissionGrants.updateId, updateId))
      .orderBy(asc(permissionGrants.id))
      .all()
      .map((row) => row.rule);
  }

  /**
   * The user's answer to a pending permission request. `always` also grants the request's
   * exact rule to the update: later requests that match it in this run, and later runs,
   * do not ask again.
   */
  answerPermission(
    runId: number,
    requestId: string,
    answer: { decision: PermissionDecision; always: boolean },
  ): void {
    const active = this.active.get(runId);
    const pending = active?.pending.get(requestId);
    if (!active || !pending) {
      throw new HttpError(
        'conflict',
        'This permission request is no longer waiting for an answer.',
      );
    }
    const always = answer.decision === 'allow' && answer.always;
    if (always && pending.rule === null) {
      throw new HttpError('bad_request', 'This request has no exact rule to allow always.');
    }
    if (
      !active.handle?.answerPermission(requestId, { decision: answer.decision, by: 'user', always })
    ) {
      throw new HttpError(
        'conflict',
        'This permission request is no longer waiting for an answer.',
      );
    }
    if (always) this.grant(active.updateId, pending.rule!);
    this.auditRun(active.userId, runId, 'run.permission', {
      requestId,
      tool: pending.tool,
      rule: pending.rule,
      decision: answer.decision,
      by: 'user',
      always,
    });
  }

  private grant(updateId: number, rule: string): void {
    this.db
      .insert(permissionGrants)
      .values({ updateId, rule, createdAt: this.now() })
      .onConflictDoNothing()
      .run();
  }

  /** A new request: allowed at once by a grant of the update, or waits for the user until the timeout. */
  private onPermissionRequest(
    active: ActiveRun,
    event: Extract<RunEvent, { type: 'permission.request' }>,
  ): void {
    if (event.rule !== null) {
      const granted = this.db
        .select({ id: permissionGrants.id })
        .from(permissionGrants)
        .where(
          and(
            eq(permissionGrants.updateId, active.updateId),
            eq(permissionGrants.rule, event.rule),
          ),
        )
        .get();
      if (
        granted &&
        active.handle?.answerPermission(event.requestId, { decision: 'allow', by: 'rule' })
      ) {
        return;
      }
    }
    const timer = setTimeout(() => {
      if (!active.pending.has(event.requestId)) return;
      const answered = active.handle?.answerPermission(event.requestId, {
        decision: 'deny',
        by: 'timeout',
        message: PERMISSION_TIMEOUT_MESSAGE,
      });
      if (answered) {
        this.auditRun(active.userId, active.runId, 'run.permission', {
          requestId: event.requestId,
          tool: event.tool,
          rule: event.rule,
          decision: 'deny',
          by: 'timeout',
          always: false,
        });
      }
    }, this.permissionTimeoutMs);
    timer.unref();
    active.pending.set(event.requestId, { tool: event.tool, rule: event.rule, timer });
  }

  private clearPending(active: ActiveRun, requestId?: string): void {
    for (const [id, pending] of active.pending) {
      if (requestId !== undefined && id !== requestId) continue;
      clearTimeout(pending.timer);
      active.pending.delete(id);
    }
  }

  /** Waits for a run to end; resolves at once if it is not active. For shutdown and tests. */
  async settled(runId: number): Promise<void> {
    await this.active.get(runId)?.finished;
  }

  async stopAll(): Promise<void> {
    const running = [...this.active.values()];
    await Promise.all(running.map((run) => this.stopActive(run)));
    await Promise.all(running.map((run) => run.finished));
  }

  listRuns(updateId: number): Run[] {
    return this.db
      .select()
      .from(runs)
      .where(eq(runs.updateId, updateId))
      .orderBy(desc(runs.id))
      .all()
      .map(toRun);
  }

  getDetail(updateId: number, runId: number): RunDetail {
    const row = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!row || row.updateId !== updateId)
      throw new HttpError('not_found', `Run ${runId} not found`);
    const events = this.db
      .select({ seq: runEvents.seq, payload: runEvents.payload, createdAt: runEvents.createdAt })
      .from(runEvents)
      .where(eq(runEvents.runId, runId))
      .orderBy(asc(runEvents.seq))
      .all()
      .filter((event) => event.payload !== null)
      .map((event) => ({
        seq: event.seq,
        event: event.payload!,
        at: event.createdAt.toISOString(),
      }));
    return { run: toRun(row), events };
  }

  /** Returns the newest run of an update that has a session, for `--resume`. */
  lastSession(updateId: number): string | null {
    // Only sessions that wrote the code: a spec or QA session does not know the work.
    const row = this.db
      .select({ sessionId: runs.sessionId })
      .from(runs)
      .where(and(eq(runs.updateId, updateId), inArray(runs.kind, ['implement', 'fix'])))
      .orderBy(desc(runs.id))
      .all()
      .find((run) => run.sessionId !== null);
    return row?.sessionId ?? null;
  }

  /** The update's last finished spec draft, or null. */
  lastDraft(updateId: number): Run | null {
    return this.listRuns(updateId).find((r) => r.kind === 'spec' && r.status === 'done') ?? null;
  }

  /**
   * The session of the update's last draft while its prompt cache is warm. Later, loading
   * the whole conversation again costs about as much as a new session (ADR 0010).
   */
  warmDraftSession(updateId: number): string | null {
    const draft = this.lastDraft(updateId);
    if (draft === null || draft.endedAt === null) return null;
    const age = this.now().getTime() - new Date(draft.endedAt).getTime();
    return age < WARM_SESSION_MS ? draft.sessionId : null;
  }

  /** What the agent itself said in a run, newest first; not its subagents. */
  answers(runId: number): string[] {
    return this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'message')))
      .orderBy(desc(runEvents.seq))
      .all()
      .flatMap(({ payload }) =>
        payload?.type === 'message' && payload.parentToolUseId === null ? [payload.text] : [],
      );
  }

  private handle(runId: number): RunHandle {
    const active = this.active.get(runId);
    if (!active) throw new HttpError('conflict', `Run ${runId} is not active.`);
    if (active.handle === null) {
      throw new HttpError(
        'conflict',
        'The setup command is still running. Wait for the agent to start, or stop the run.',
      );
    }
    return active.handle;
  }

  /**
   * Runs the setup commands, one after the other, and then starts the agent. Returns null
   * when the agent started, or the end of the run when it must not start.
   */
  private async setUp(
    active: ActiveRun,
    params: StartRunParams,
    steps: readonly SetupStep[],
  ): Promise<RunEventOf<'run.ended'> | null> {
    let durationMs = 0;
    for (const { command, cwd } of steps) {
      this.record(active, { type: 'setup.started', command });
      active.setup = startSetup({
        command,
        cwd,
        timeoutMs: this.setupTimeoutMs,
        onOutput: (text) =>
          this.publishEvent(active, null, { type: 'setup.output', text }, this.now()),
      });
      const result = await active.setup.finished;
      this.record(active, { type: 'setup.ended', ...result });
      const { ok, exitCode } = result;
      durationMs += result.durationMs;
      this.auditRun(active.userId, active.runId, 'run.setup', {
        command,
        ok,
        exitCode,
        durationMs: result.durationMs,
        ...(cwd !== params.input.cwd ? { cwd } : {}),
      });
      if (ok && !active.stopRequested) continue;
      if (!active.stopRequested) {
        active.setupFailure = `The setup command "${command}" failed, so the agent did not start: ${result.error}.`;
      }
      const ended: RunEventOf<'run.ended'> = {
        type: 'run.ended',
        reason: active.stopRequested ? 'stopped' : 'error',
        costUsdEstimate: 0,
        durationMs,
        numTurns: 0,
        exitCode: null,
        error: active.setupFailure,
      };
      this.record(active, ended);
      return ended;
    }

    const done = steps.map(({ command, cwd }) =>
      setupDonePrompt(command, cwd === params.input.cwd ? undefined : cwd),
    );
    active.handle = this.startAgent({
      ...params,
      input: {
        ...params.input,
        // Not in the system prompt: a resumed session keeps the one it started with.
        prompt: [params.input.prompt, ...done].join('\n\n'),
      },
    });
    return null;
  }

  /** Stores an event that the server made itself, and sends it live. */
  private record(active: ActiveRun, event: RunEvent): void {
    this.store(active, event, null, this.now());
  }

  private store(
    active: ActiveRun,
    event: RunEvent,
    raw: Record<string, unknown> | null,
    at: Date,
  ): void {
    active.seq += 1;
    this.db
      .insert(runEvents)
      .values({
        runId: active.runId,
        seq: active.seq,
        type: event.type,
        payload: event,
        raw,
        createdAt: at,
      })
      .run();
    this.publishEvent(active, active.seq, event, at);
  }

  private async consume(active: ActiveRun, params: StartRunParams): Promise<void> {
    let ended: Extract<RunEvent, { type: 'run.ended' }> | null = null;
    try {
      const steps = setupSteps(params);
      if (steps.length > 0) {
        ended = await this.setUp(active, params, steps);
      }
      for await (const output of active.handle?.output ?? []) {
        const at = this.now();
        let rawStored = false;
        for (const event of output.events) {
          if (event.type === 'message.delta' || event.type === 'activity') {
            this.publishEvent(active, null, event, at);
            continue;
          }
          this.store(active, event, rawStored ? null : output.raw, at);
          rawStored = true;
          if (event.type === 'turn.ended') {
            active.lastTurnErrors = event.errors;
            active.lastTurnText = event.text;
          }
          if (event.type === 'limit') active.limit = event;
          if (event.type === 'permission.request') this.onPermissionRequest(active, event);
          if (event.type === 'permission.resolved') this.clearPending(active, event.requestId);
          if (event.type === 'run.ended') ended = event;
          else this.applyEvent(active.runId, event);
        }
        if (!rawStored && output.raw !== null) {
          active.seq += 1;
          this.db
            .insert(runEvents)
            .values({
              runId: active.runId,
              seq: active.seq,
              type: 'raw',
              payload: null,
              raw: output.raw,
              createdAt: at,
            })
            .run();
        }
      }
    } catch (error) {
      ended = {
        type: 'run.ended',
        reason: 'error',
        costUsdEstimate: 0,
        durationMs: 0,
        numTurns: 0,
        exitCode: null,
        error: `The run failed in the server: ${error instanceof Error ? error.message : String(error)}`,
      };
    } finally {
      this.clearPending(active);
      this.active.delete(active.runId);
    }
    this.finish(active, params, ended);
  }

  private applyEvent(runId: number, event: RunEvent): void {
    let changes: Partial<typeof runs.$inferInsert> | null = null;
    if (event.type === 'run.started') {
      changes = {
        sessionId: event.sessionId,
        model: event.model,
        claudeVersion: event.claudeVersion,
      };
    } else if (event.type === 'turn.ended') {
      const row = this.db.select().from(runs).where(eq(runs.id, runId)).get()!;
      changes = {
        costUsdEstimate: row.costUsdEstimate + event.costUsdEstimate,
        numTurns: row.numTurns + event.numTurns,
        ...(event.reason === 'interrupted' ? { status: 'waiting' as const } : {}),
      };
    } else if (event.type === 'usage' && event.model !== undefined) {
      changes = { model: event.model };
    } else if (event.type === 'user.message') {
      changes = { status: 'running' };
    }
    if (changes === null) return;
    const row = this.db.update(runs).set(changes).where(eq(runs.id, runId)).returning().get()!;
    this.hub.publish({ type: 'run.changed', topic: updateTopic(row.updateId), run: toRun(row) });
  }

  private finish(
    active: ActiveRun,
    params: StartRunParams,
    ended: Extract<RunEvent, { type: 'run.ended' }> | null,
  ): void {
    const reason: EndReason = ended?.reason ?? 'error';
    let override: string | null = null;
    try {
      override = params.onEnd(reason, { lastText: active.lastTurnText }) ?? null;
    } catch (error) {
      override = `The run ended, but applying its result failed: ${error instanceof Error ? error.message : String(error)}`;
    }
    const current = this.db.select().from(runs).where(eq(runs.id, active.runId)).get()!;
    const row = this.db
      .update(runs)
      .set({
        status: reason,
        // The driver's totals are authoritative; keep the running sums if it had none.
        costUsdEstimate:
          ended && ended.costUsdEstimate > 0 ? ended.costUsdEstimate : current.costUsdEstimate,
        numTurns: ended && ended.numTurns > 0 ? ended.numTurns : current.numTurns,
        durationMs: ended?.durationMs ?? null,
        endMessage:
          override ??
          active.setupFailure ??
          endMessage(reason, {
            driverError: ended === null ? 'The run ended without a final event.' : ended.error,
            turnErrors: active.lastTurnErrors,
            limit: active.limit?.status === 'rejected' ? active.limit : null,
            now: this.now(),
          }),
        endedAt: this.now(),
      })
      .where(eq(runs.id, active.runId))
      .returning()
      .get()!;
    const run = toRun(row);
    this.auditRun(params.userId, row.id, 'run.end', {
      reason,
      costUsdEstimate: run.costUsdEstimate,
      endMessage: run.endMessage,
    });
    this.hub.publish({ type: 'run.changed', topic: updateTopic(active.updateId), run });
    this.publishProject(active.updateId);
  }

  /** Tells the project page that a run of one of its updates started or ended. */
  private publishProject(updateId: number): void {
    const row = this.db
      .select({ projectId: updates.projectId })
      .from(updates)
      .where(eq(updates.id, updateId))
      .get();
    if (row) this.hub.publish({ type: 'project.changed', topic: projectTopic(row.projectId) });
  }

  private publishEvent(active: ActiveRun, seq: number | null, event: RunEvent, at: Date): void {
    this.hub.publish({
      type: 'run.event',
      topic: updateTopic(active.updateId),
      runId: active.runId,
      seq,
      event,
      at: at.toISOString(),
    });
  }

  private auditRun(
    userId: number,
    runId: number,
    action: string,
    details: Record<string, unknown>,
  ): void {
    this.db
      .insert(auditLog)
      .values({ userId, actor: `run:${runId}`, action, target: `run:${runId}`, details })
      .run();
  }
}

function repoIdsOf(params: StartRunParams): number[] {
  return [params.repoId, ...(params.linkedRepoIds ?? [])];
}

/** The setup commands of a run: the main repo's first, in `input.cwd`. */
function setupSteps(params: StartRunParams): SetupStep[] {
  return [
    ...(params.setupCommand !== undefined
      ? [{ command: params.setupCommand, cwd: params.input.cwd }]
      : []),
    ...(params.linkedSetups ?? []),
  ];
}
