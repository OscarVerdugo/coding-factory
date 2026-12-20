import { RunKind, type MissingReason, type RunTotals, type UpdateMetrics } from '@factory/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db';
import { auditLog, runs } from '../db/schema';
import { listQa } from './qa';
import type { UpdateRow } from './updates';

type RunRow = typeof runs.$inferSelect;
type AuditRow = typeof auditLog.$inferSelect;

/** States an update can be in after QA was finished. In the others, QA is open again. */
const AFTER_QA: ReadonlySet<string> = new Set(['ready_to_merge', 'merged', 'discarded']);

/** The agent ran and ended. A run whose setup failed has no session: no agent, nothing to miss. */
const agentEnded = (run: RunRow): boolean => run.endedAt !== null && run.sessionId !== null;

/** A server restart leaves no duration, and a failure inside the server stores 0. */
const hasDuration = (run: RunRow): boolean => agentEnded(run) && (run.durationMs ?? 0) > 0;

/** Cost and turns arrive when a turn ends, so a run cut mid-turn can lack its last turn. */
const isIncomplete = (run: RunRow): boolean =>
  agentEnded(run) && (!hasDuration(run) || run.numTurns === 0 || run.status === 'stopped');

function sumRuns(rows: readonly RunRow[]): RunTotals {
  const sum = (value: (run: RunRow) => number) => rows.reduce((total, r) => total + value(r), 0);
  const incomplete = rows.filter(isIncomplete).length;
  // Zero is a real figure only when every run has reported its own.
  const unreported = incomplete > 0 || rows.some((run) => run.endedAt === null);
  const reported = (total: number) => (total === 0 && unreported ? null : total);

  const costUsdEstimate = reported(sum((run) => run.costUsdEstimate));
  const numTurns = reported(sum((run) => run.numTurns));
  const agentMs = rows.some(hasDuration)
    ? sum((run) => (hasDuration(run) ? run.durationMs! : 0))
    : null;
  const complete = costUsdEstimate !== null && numTurns !== null && agentMs !== null;
  return {
    runs: rows.length,
    costUsdEstimate,
    numTurns,
    agentMs,
    missing: complete ? null : incomplete > 0 ? 'not_recorded' : 'not_reached',
    incomplete,
  };
}

function totalTime(update: UpdateRow, audit: readonly AuditRow[]): UpdateMetrics['totalTime'] {
  if (update.state !== 'merged') return { ms: null, missing: 'not_merged' };
  const start = audit.find((entry) => entry.action === 'update.spec.start');
  const merge = audit.findLast((entry) => entry.action === 'git.merge');
  // A recovered merge has the time of the server's restart, not of the merge.
  if (!start || !merge || merge.details?.['recovered'] === true) {
    return { ms: null, missing: 'not_recorded' };
  }
  return { ms: merge.createdAt.getTime() - start.createdAt.getTime(), missing: null };
}

function qaMetrics(db: Db, update: UpdateRow, audit: readonly AuditRow[]): UpdateMetrics['qa'] {
  const items = listQa(db, update.id);
  const count = (status: string) => items.filter((item) => item.status === status).length;
  const finishedWithoutChecks =
    items.length === 0 &&
    AFTER_QA.has(update.state) &&
    audit.some((entry) => entry.action === 'qa.complete');
  // Item ids are never reused, so checks of a replaced checklist still count once each.
  const failedOnce = new Set(
    audit
      .filter((e) => e.action === 'qa.item.result' && e.details?.['status'] === 'failed')
      .map((e) => e.details!['itemId']),
  ).size;
  const missing: MissingReason = update.state === 'merged' ? 'not_recorded' : 'not_reached';
  const hasNow = items.length > 0 || finishedWithoutChecks;
  // While the checklist is being replaced there are no items, but QA has a history.
  const hasHistory = hasNow || audit.some((entry) => entry.action.startsWith('qa.'));
  return {
    now: hasNow
      ? { passed: count('passed'), failed: count('failed'), pending: count('pending') }
      : null,
    nowMissing: hasNow ? null : missing,
    finishedWithoutChecks,
    failedOnce: hasHistory ? failedOnce : null,
    failedOnceMissing: hasHistory ? null : missing,
  };
}

/** The figures of one update, from `runs`, `qa_items` and `audit_log` only. */
export function updateMetrics(db: Db, userId: number, update: UpdateRow): UpdateMetrics {
  const rows = db.select().from(runs).where(eq(runs.updateId, update.id)).all();
  const audit = db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.userId, userId), eq(auditLog.target, `update:${update.id}`)))
    .orderBy(asc(auditLog.id))
    .all();
  const kinds = RunKind.options.flatMap((kind) => {
    const ofKind = rows.filter((run) => run.kind === kind);
    return ofKind.length > 0 ? [{ kind, ...sumRuns(ofKind) }] : [];
  });
  return {
    totalTime: totalTime(update, audit),
    runs: {
      kinds,
      total: sumRuns(rows),
      fixes: rows.filter((run) => run.kind === 'fix').length,
      active: rows.some((run) => run.endedAt === null),
    },
    qa: qaMetrics(db, update, audit),
  };
}
