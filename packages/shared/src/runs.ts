import { z } from 'zod';
import { Update } from './updates';

export const PermissionDecision = z.enum(['allow', 'deny']);
export type PermissionDecision = z.infer<typeof PermissionDecision>;

/** What a run is for (design-v0.1 §8). */
export const RunKind = z.enum(['spec', 'implement', 'fix', 'qa_gen']);
export type RunKind = z.infer<typeof RunKind>;

/**
 * Permission modes the app passes to the CLI. What would prompt goes to the user through
 * the permission bridge (`implement` runs) or is denied automatically (`spec` runs).
 * In `auto` the CLI's own check reviews each action instead of asking (ADR 0008).
 */
export const RunPermissionMode = z.enum(['acceptEdits', 'auto', 'plan']);
export type RunPermissionMode = z.infer<typeof RunPermissionMode>;

/**
 * Why a turn or a run ended.
 * - `done`: the agent finished its turn.
 * - `error`: the CLI reported an error (the usage limit is one), or the process failed.
 * - `interrupted`: the user interrupted the turn.
 * - `budget`: `--max-budget-usd` was reached.
 * - `stopped`: the user stopped the process.
 */
export const EndReason = z.enum(['done', 'error', 'interrupted', 'budget', 'stopped']);
export type EndReason = z.infer<typeof EndReason>;

/** How much of a setup command's output is kept, from its end. */
export const SETUP_OUTPUT_MAX_LENGTH = 20_000;

/**
 * Normalized events from an agent driver (design-v0.1 §4.1).
 * A run is one process; it can have several turns, one per user message.
 */
export const RunEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('run.started'),
    sessionId: z.string(),
    model: z.string(),
    cwd: z.string(),
    claudeVersion: z.string(),
    permissionMode: z.string(),
  }),
  /** The repo's setup command started in the worktree, before the agent (ADR 0009). */
  z.object({ type: z.literal('setup.started'), command: z.string() }),
  /** Live output of the setup command. Sent but not stored; `setup.ended` keeps the end of it. */
  z.object({ type: z.literal('setup.output'), text: z.string() }),
  /** The setup command ended. The agent starts only when `ok`. */
  z.object({
    type: z.literal('setup.ended'),
    ok: z.boolean(),
    /** Null when the command did not start, or was ended by the app or a signal. */
    exitCode: z.number().nullable(),
    durationMs: z.number(),
    /** Why it failed. Null when `ok`. */
    error: z.string().nullable(),
    /** The last `SETUP_OUTPUT_MAX_LENGTH` characters of output. */
    output: z.string(),
  }),
  /** A message the user sent to the agent: the first prompt or a steer message. */
  z.object({ type: z.literal('user.message'), text: z.string() }),
  /** Streaming text of an assistant message. Deltas with the same `messageId` belong together. */
  z.object({ type: z.literal('message.delta'), messageId: z.string(), text: z.string() }),
  /**
   * The agent started to think or to write a tool call, which is only shown when complete.
   * Sent live, not stored.
   */
  z.object({
    type: z.literal('activity'),
    kind: z.enum(['thinking', 'tool']),
    /** The tool whose call is being written. Null for `thinking`. */
    tool: z.string().nullable(),
  }),
  /** Where the user's Claude plan limit stands, as the CLI last reported it. */
  z.object({
    type: z.literal('limit'),
    status: z.enum(['allowed', 'warning', 'rejected']),
    /** The CLI's name of the limit, e.g. `five_hour`. */
    window: z.string().nullable(),
    usedPercent: z.number().nullable(),
    resetsAt: z.string().nullable(),
  }),
  /** A complete assistant text block. */
  z.object({
    type: z.literal('message'),
    messageId: z.string(),
    text: z.string(),
    /** Set when the message comes from a subagent. */
    parentToolUseId: z.string().nullable(),
  }),
  z.object({
    type: z.literal('tool.call'),
    id: z.string(),
    name: z.string(),
    input: z.unknown(),
    parentToolUseId: z.string().nullable(),
  }),
  z.object({
    type: z.literal('tool.result'),
    id: z.string(),
    ok: z.boolean(),
    /** The start of the result text, cut to a few hundred characters. */
    summary: z.string(),
  }),
  /** The agent asks to use a tool that needs approval. Answered by the user, a rule or the timeout. */
  z.object({
    type: z.literal('permission.request'),
    requestId: z.string(),
    toolUseId: z.string().nullable(),
    tool: z.string(),
    input: z.unknown(),
    /** What the agent says the call does. */
    description: z.string().nullable(),
    /** Why the CLI asks, e.g. "This command requires approval". */
    reason: z.string().nullable(),
    /** The exact allow rule the CLI suggests, e.g. `Bash(npm ci)`. Null when it has none. */
    rule: z.string().nullable(),
  }),
  /** The answer to a `permission.request`. */
  z.object({
    type: z.literal('permission.resolved'),
    requestId: z.string(),
    decision: PermissionDecision,
    /** user: answered in the UI; rule: allowed by an "always" rule of this update; timeout: nobody answered; cancelled: the turn ended first. */
    by: z.enum(['user', 'rule', 'timeout', 'cancelled']),
    /** The user also allowed `rule` for the rest of this update. */
    always: z.boolean(),
    /** Sent to the agent with a denial. */
    message: z.string().nullable(),
  }),
  /** A tool use denied because nobody could approve it. */
  z.object({
    type: z.literal('permission.denied'),
    toolUseId: z.string(),
    tool: z.string(),
    reason: z.string(),
  }),
  /** Usage of one turn. Cost is an estimate from the CLI (list prices), not a bill. */
  z.object({
    type: z.literal('usage'),
    inputTokens: z.number(),
    outputTokens: z.number(),
    cacheRead: z.number(),
    cacheWrite: z.number(),
    costUsdEstimate: z.number(),
  }),
  z.object({
    type: z.literal('turn.ended'),
    reason: EndReason,
    /** Final text of the turn, when the CLI reports one. */
    text: z.string().nullable(),
    errors: z.array(z.string()),
    costUsdEstimate: z.number(),
    durationMs: z.number(),
    numTurns: z.number(),
  }),
  z.object({
    type: z.literal('run.ended'),
    reason: EndReason,
    /** Sum of the run's turns. */
    costUsdEstimate: z.number(),
    durationMs: z.number(),
    numTurns: z.number(),
    exitCode: z.number().nullable(),
    error: z.string().nullable(),
  }),
]);
export type RunEvent = z.infer<typeof RunEvent>;
export type RunEventType = RunEvent['type'];
export type RunEventOf<T extends RunEventType> = Extract<RunEvent, { type: T }>;

/** `running`: a turn is in progress. `waiting`: interrupted, open for a message or Stop. Otherwise why it ended. */
export const RunStatus = z.enum(['running', 'waiting', ...EndReason.options]);
export type RunStatus = z.infer<typeof RunStatus>;

export const Run = z.object({
  id: z.number().int(),
  updateId: z.number().int(),
  kind: RunKind,
  status: RunStatus,
  sessionId: z.string().nullable(),
  model: z.string().nullable(),
  claudeVersion: z.string().nullable(),
  /** Estimate from the CLI at list prices; not a bill under a subscription. */
  costUsdEstimate: z.number(),
  numTurns: z.number().int(),
  durationMs: z.number().int().nullable(),
  /**
   * For the user: why the run did not finish (stopped, budget, error, server restart),
   * with the CLI's error text when there is one. Null while running and after `done`.
   */
  endMessage: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type Run = z.infer<typeof Run>;

/** A stored run event. `seq` grows by one per stored event of a run. */
export const RunEventRecord = z.object({
  seq: z.number().int(),
  event: RunEvent,
  at: z.string(),
});
export type RunEventRecord = z.infer<typeof RunEventRecord>;

export const RunDetail = z.object({
  run: Run,
  events: z.array(RunEventRecord),
});
export type RunDetail = z.infer<typeof RunDetail>;

/** Body of `POST /api/updates/:id/spec/draft`. */
export const SpecDraftRequest = z.object({
  /** The user's answer to the agent's draft: it goes on from that draft instead of a new one. */
  reply: z.string().trim().min(1).max(20_000).optional(),
});
export type SpecDraftRequest = z.infer<typeof SpecDraftRequest>;

/** Response of `POST /api/updates/:id/spec/draft`: the spec run and the update (started if it was an idea). */
export const SpecDraftResponse = z.object({ run: Run, update: Update });
export type SpecDraftResponse = z.infer<typeof SpecDraftResponse>;

/** Body of `POST /api/updates/:id/runs/:runId/permissions/:requestId`. */
export const AnswerPermissionRequest = z.object({
  decision: PermissionDecision,
  /** Allow the request's exact rule for the rest of this update. Only with `allow`. */
  always: z.boolean().default(false),
});
export type AnswerPermissionRequest = z.infer<typeof AnswerPermissionRequest>;

/** Body of `POST /api/updates/:id/run`. */
export const StartRunRequest = z.object({
  /** Start a new session even if an unfinished run could be continued. */
  fresh: z.boolean().default(false),
});
export type StartRunRequest = z.infer<typeof StartRunRequest>;

/**
 * The session a new implementation continues, or null to start one: the newest one that
 * wrote code, when the newest of those runs did not finish. `runs` is newest first.
 */
export function unfinishedSession(runs: readonly Run[]): string | null {
  const writers = runs.filter((run) => run.kind === 'implement' || run.kind === 'fix');
  if (writers[0] === undefined || writers[0].status === 'done') return null;
  return writers.find((run) => run.sessionId !== null)?.sessionId ?? null;
}

/** When a limit resets, for the user: `10:40 PM`, with the day when it is not today. */
export function formatReset(resetsAt: string, now: Date): string {
  const date = new Date(resetsAt);
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return time;
  return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`;
}

export const SendRunMessageRequest = z.object({
  text: z.string().trim().min(1).max(20_000),
});
export type SendRunMessageRequest = z.infer<typeof SendRunMessageRequest>;

/** Topics a WebSocket client can subscribe to. */
export const WsTopic = z.string().regex(/^update:[1-9]\d*$/);
export type WsTopic = z.infer<typeof WsTopic>;

export const WsClientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('subscribe'), topic: WsTopic }),
  z.object({ type: z.literal('unsubscribe'), topic: WsTopic }),
]);
export type WsClientMessage = z.infer<typeof WsClientMessage>;

/** Server → client messages on a subscribed topic. */
export const WsTopicMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('run.event'),
    topic: WsTopic,
    runId: z.number().int(),
    /** Null for streaming deltas, activity and setup output, which are sent live but not stored. */
    seq: z.number().int().nullable(),
    event: RunEvent,
    at: z.string(),
  }),
  z.object({ type: z.literal('run.changed'), topic: WsTopic, run: Run }),
]);
export type WsTopicMessage = z.infer<typeof WsTopicMessage>;
