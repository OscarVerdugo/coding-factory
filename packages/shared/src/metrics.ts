import { z } from 'zod';
import { RunKind } from './runs';

/**
 * Why a figure is null. The web app shows the reason and never a 0 in its place.
 * - `not_recorded`: it happened, but the logs do not have it.
 * - `not_merged`: the update is not merged, so there is no end to measure to.
 * - `not_reached`: the update has not got that far.
 */
export const MissingReason = z.enum(['not_recorded', 'not_merged', 'not_reached']);
export type MissingReason = z.infer<typeof MissingReason>;

/** Sums over a group of runs. A figure is null when the logs have no value for any of them. */
export const RunTotals = z.object({
  /** Every run, whatever its status. */
  runs: z.number().int(),
  costUsdEstimate: z.number().nullable(),
  numTurns: z.number().int().nullable(),
  /** How long the agent processes were open. Setup commands are not included. */
  agentMs: z.number().nullable(),
  /** Tokens sent for the first time (input and cache writes): most of what a run costs. */
  newTokens: z.number().int().nullable(),
  /**
   * Points of the 5-hour plan limit that went by during the runs. Whatever else used the
   * plan at the same time is included: the CLI reports only the account's total.
   */
  limitPoints: z.number().nullable(),
  /** Why the null figures of this group are missing. Null when none is. */
  missing: MissingReason.nullable(),
  /** Ended runs whose time, cost or turns may be missing from the sums. */
  incomplete: z.number().int(),
});
export type RunTotals = z.infer<typeof RunTotals>;

export const QaCounts = z.object({
  passed: z.number().int(),
  failed: z.number().int(),
  pending: z.number().int(),
});
export type QaCounts = z.infer<typeof QaCounts>;

/** What the factory's own logs say about one update (design-v0.1 §9). */
export const UpdateMetrics = z.object({
  /** From the start of the spec to the merge, with a precision of one second. */
  totalTime: z.object({ ms: z.number().nullable(), missing: MissingReason.nullable() }),
  runs: z.object({
    /** One entry per kind that has runs, in the order of `RunKind`. */
    kinds: z.array(RunTotals.extend({ kind: RunKind })),
    total: RunTotals,
    /** Runs of kind `fix`: requested changes and QA failures. */
    fixes: z.number().int(),
    /** A run is in progress: the figures are so far. */
    active: z.boolean(),
  }),
  qa: z.object({
    /** The checklist now. All zeros when QA finished without checks. */
    now: QaCounts.nullable(),
    nowMissing: MissingReason.nullable(),
    /** QA was finished with an empty checklist. */
    finishedWithoutChecks: z.boolean(),
    /** Distinct checks that failed at any time, replaced checklists included. */
    failedOnce: z.number().int().nullable(),
    failedOnceMissing: MissingReason.nullable(),
  }),
  /** Skills the agents loaded, the most used first. */
  skills: z.array(z.object({ name: z.string(), uses: z.number().int() })),
});
export type UpdateMetrics = z.infer<typeof UpdateMetrics>;
