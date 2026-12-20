import {
  SETUP_OUTPUT_MAX_LENGTH,
  formatReset,
  type EndReason,
  type RunEvent,
  type RunEventOf,
  type RunEventRecord,
  type RunKind,
  type RunStatus,
} from '@factory/shared';
import type { ChipTone } from '../../shared/update-state';

/**
 * Stored events of a run plus streaming text not yet final. Stored events come from REST
 * and WebSocket; both carry `seq`, so merging them is "append if newer".
 */
export interface RunLog {
  events: RunEventRecord[];
  lastSeq: number;
  /** Streaming assistant text by message id, until its final `message` event arrives. */
  streaming: ReadonlyMap<string, string>;
  /** Live output of the setup command, until `setup.ended` brings the stored end of it. */
  setupOutput: string;
  /** What the agent is thinking about or writing now, until its stored event arrives. */
  activity: { event: RunEventOf<'activity'>; at: string } | null;
}

export const EMPTY_LOG: RunLog = {
  events: [],
  lastSeq: 0,
  streaming: new Map(),
  setupOutput: '',
  activity: null,
};

export function logFrom(events: RunEventRecord[]): RunLog {
  return addStored(EMPTY_LOG, events);
}

/** Adds stored events in `seq` order, ignoring ones already seen. */
export function addStored(log: RunLog, records: RunEventRecord[]): RunLog {
  const fresh = records.filter((r) => r.seq > log.lastSeq).sort((a, b) => a.seq - b.seq);
  if (fresh.length === 0) return log;
  let streaming = log.streaming;
  for (const record of fresh) {
    if (record.event.type === 'message' && streaming.has(record.event.messageId)) {
      const next = new Map(streaming);
      next.delete(record.event.messageId);
      streaming = next;
    }
  }
  return {
    events: [...log.events, ...fresh],
    lastSeq: fresh.at(-1)!.seq,
    streaming,
    setupOutput: fresh.some((r) => r.event.type === 'setup.ended') ? '' : log.setupOutput,
    // The limit is reported at any time; it does not mean the agent finished a step.
    activity: fresh.every((r) => r.event.type === 'limit') ? log.activity : null,
  };
}

/** The agent started to think or to write a tool call. */
export function addActivity(log: RunLog, event: RunEventOf<'activity'>, at: string): RunLog {
  return { ...log, activity: { event, at } };
}

/** The QA checklist that ends a message is JSON for the app: the QA tab shows it. */
function withoutChecklist(text: string): string {
  return text.replace(
    /<qa>\s*(?:```(?:json)?\s*)?\{[\s\S]*?(?:<\/qa>|$)/g,
    '*The manual checks are in the QA tab once you approve the code.*',
  );
}

/** Appends a streaming delta, unless the final message for it is already stored. */
export function addDelta(log: RunLog, messageId: string, text: string): RunLog {
  const done = log.events.some(
    (r) => r.event.type === 'message' && r.event.messageId === messageId,
  );
  if (done) return log;
  const streaming = new Map(log.streaming);
  streaming.set(messageId, (streaming.get(messageId) ?? '') + text);
  return { ...log, streaming, activity: null };
}

/** Appends live output of the setup command, unless it already ended. */
export function addSetupOutput(log: RunLog, text: string): RunLog {
  if (log.events.some((r) => r.event.type === 'setup.ended')) return log;
  return { ...log, setupOutput: (log.setupOutput + text).slice(-SETUP_OUTPUT_MAX_LENGTH) };
}

export type RunItem =
  | { kind: 'user'; key: string; text: string; prompt: boolean }
  | { kind: 'assistant'; key: string; text: string; streaming: boolean }
  | {
      kind: 'tool';
      key: string;
      name: string;
      summary: string;
      input: string;
      result: { ok: boolean; summary: string } | null;
      denied: string | null;
    }
  | PermissionItem
  | SetupItem
  | { kind: 'turn'; key: string; reason: EndReason; costUsd: number; durationMs: number }
  | { kind: 'ended'; key: string; reason: EndReason; error: string | null };

/** The repo's setup command, which runs before the agent. */
export interface SetupItem {
  kind: 'setup';
  key: string;
  command: string;
  output: string;
  /** Null while it runs, or if the server stopped before it ended. */
  result: { ok: boolean; durationMs: number; error: string | null } | null;
}

/** The setup command has started and has not ended. */
export function isSettingUp(items: readonly RunItem[]): boolean {
  return items.some((i) => i.kind === 'setup' && i.result === null);
}

/** A permission request and, once answered, its answer. */
export interface PermissionItem {
  kind: 'permission';
  key: string;
  requestId: string;
  tool: string;
  summary: string;
  description: string | null;
  reason: string | null;
  rule: string | null;
  answer: Omit<Extract<RunEvent, { type: 'permission.resolved' }>, 'type' | 'requestId'> | null;
}

/** Label of an answered request, for the log. */
export function permissionOutcome(answer: NonNullable<PermissionItem['answer']>): {
  label: string;
  tone: ChipTone;
} {
  switch (answer.by) {
    case 'rule':
      return { label: 'Allowed by a rule of this update', tone: 'ok' };
    case 'timeout':
      return { label: 'Denied: no answer in 10 min', tone: 'warn' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral' };
    default:
      if (answer.decision === 'deny') return { label: 'Denied by you', tone: 'warn' };
      return { label: answer.always ? 'Allowed always' : 'Allowed once', tone: 'ok' };
  }
}

/** Requests still waiting for an answer, in order. */
export function pendingPermissions(items: readonly RunItem[]): PermissionItem[] {
  return items.filter((i): i is PermissionItem => i.kind === 'permission' && i.answer === null);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Path relative to the run's folder, so tool cards show `src/app.ts`, not a long absolute path. */
function relative(path: string, cwd: string | null): string {
  if (cwd === null || cwd === '') return path;
  const norm = (p: string) => p.replace(/\\/g, '/');
  const base = norm(cwd).replace(/\/$/, '') + '/';
  const target = norm(path);
  return target.toLowerCase().startsWith(base.toLowerCase()) ? target.slice(base.length) : path;
}

/** One line that says what a tool call does: the command, the file or the pattern. */
export function toolSummary(name: string, input: unknown, cwd: string | null = null): string {
  if (!isObject(input)) return '';
  const str = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : null);
  const path = str('file_path') ?? str('notebook_path') ?? str('path');
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return str('command') ?? '';
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return path !== null ? relative(path, cwd) : '';
    case 'Grep':
    case 'Glob':
      return [str('pattern'), path !== null ? relative(path, cwd) : null]
        .filter(Boolean)
        .join('  in  ');
    case 'Task':
    case 'Agent':
      return str('description') ?? '';
    default: {
      const first = Object.values(input).find((v) => typeof v === 'string');
      return typeof first === 'string' ? first : '';
    }
  }
}

/** Turns the event log into what the Run tab shows, in order. */
export function runItems(log: RunLog): RunItem[] {
  const items: RunItem[] = [];
  const tools = new Map<string, Extract<RunItem, { kind: 'tool' }>>();
  const permissions = new Map<string, PermissionItem>();
  let setup: SetupItem | null = null;
  let cwd: string | null = null;
  let userMessages = 0;

  for (const { seq, event } of log.events) {
    const key = String(seq);
    switch (event.type) {
      case 'run.started':
        cwd = event.cwd;
        break;
      case 'setup.started':
        setup = {
          kind: 'setup',
          key,
          command: event.command,
          output: log.setupOutput,
          result: null,
        };
        items.push(setup);
        break;
      case 'setup.ended':
        if (setup) {
          setup.output = event.output;
          setup.result = { ok: event.ok, durationMs: event.durationMs, error: event.error };
        }
        break;
      case 'user.message':
        items.push({ kind: 'user', key, text: event.text, prompt: userMessages === 0 });
        userMessages += 1;
        break;
      case 'message':
        items.push({
          kind: 'assistant',
          key,
          text: withoutChecklist(event.text),
          streaming: false,
        });
        break;
      case 'tool.call': {
        const item: Extract<RunItem, { kind: 'tool' }> = {
          kind: 'tool',
          key,
          name: event.name,
          summary: toolSummary(event.name, event.input, cwd),
          input: JSON.stringify(event.input, null, 2) ?? '',
          result: null,
          denied: null,
        };
        tools.set(event.id, item);
        items.push(item);
        break;
      }
      case 'tool.result': {
        const tool = tools.get(event.id);
        if (tool) tool.result = { ok: event.ok, summary: event.summary };
        break;
      }
      case 'permission.denied': {
        const tool = tools.get(event.toolUseId);
        if (tool) tool.denied = event.reason;
        break;
      }
      case 'permission.request': {
        const item: PermissionItem = {
          kind: 'permission',
          key,
          requestId: event.requestId,
          tool: event.tool,
          summary: toolSummary(event.tool, event.input, cwd),
          description: event.description,
          reason: event.reason,
          rule: event.rule,
          answer: null,
        };
        permissions.set(event.requestId, item);
        items.push(item);
        break;
      }
      case 'permission.resolved': {
        const item = permissions.get(event.requestId);
        if (item) {
          item.answer = {
            decision: event.decision,
            by: event.by,
            always: event.always,
            message: event.message,
          };
        }
        break;
      }
      case 'turn.ended':
        items.push({
          kind: 'turn',
          key,
          reason: event.reason,
          costUsd: event.costUsdEstimate,
          durationMs: event.durationMs,
        });
        break;
      case 'run.ended':
        items.push({ kind: 'ended', key, reason: event.reason, error: event.error });
        break;
      default:
        break;
    }
  }
  for (const [messageId, text] of log.streaming) {
    items.push({
      kind: 'assistant',
      key: `live-${messageId}`,
      text: withoutChecklist(text),
      streaming: true,
    });
  }
  return items;
}

const WRITING: Record<string, string> = {
  Bash: 'Writing a command',
  PowerShell: 'Writing a command',
  Edit: 'Writing an edit',
  Write: 'Writing a file',
  NotebookEdit: 'Writing an edit',
  StructuredOutput: 'Writing the answer',
};

/**
 * What the agent is doing now and since when. The log shows a step only when it is
 * complete, so a long command or a long thought would look like a run that is stuck.
 * Null when the log already shows it: streaming text, or a question for the user.
 */
export function liveStatus(log: RunLog): { label: string; since: string } | null {
  if (log.streaming.size > 0) return null;
  if (log.activity !== null) {
    const { kind, tool } = log.activity.event;
    const label = kind === 'thinking' ? 'Thinking' : (WRITING[tool ?? ''] ?? `Preparing ${tool}`);
    return { label, since: log.activity.at };
  }
  const running = new Map<string, { label: string; since: string }>();
  const asking = new Set<string>();
  let last: string | null = null;
  for (const { event, at } of log.events) {
    if (event.type === 'limit') continue;
    last = at;
    if (event.type === 'tool.call') {
      const command = event.name === 'Bash' || event.name === 'PowerShell';
      running.set(event.id, {
        label: command ? 'Running a command' : `Running ${event.name}`,
        since: at,
      });
    } else if (event.type === 'tool.result') running.delete(event.id);
    else if (event.type === 'permission.denied') running.delete(event.toolUseId);
    else if (event.type === 'permission.request') asking.add(event.requestId);
    else if (event.type === 'permission.resolved') asking.delete(event.requestId);
    else if (event.type === 'turn.ended') running.clear();
  }
  if (asking.size > 0 || last === null) return null;
  return [...running.values()].at(-1) ?? { label: 'Working', since: last };
}

/** A warning when the user's Claude plan limit is close, until it resets. */
export function limitWarning(log: RunLog, now: Date): string | null {
  const limit = log.events.findLast((r) => r.event.type === 'limit')?.event;
  if (limit?.type !== 'limit' || limit.status !== 'warning') return null;
  if (limit.resetsAt !== null && new Date(limit.resetsAt) <= now) return null;
  const name =
    limit.window === 'five_hour'
      ? '5-hour usage limit'
      : limit.window?.startsWith('seven_day')
        ? 'weekly usage limit'
        : 'usage limit';
  const used =
    limit.usedPercent !== null
      ? `${limit.usedPercent}% of your ${name} is used.`
      : `You are close to your ${name}.`;
  const reset = limit.resetsAt !== null ? ` It resets at ${formatReset(limit.resetsAt, now)}.` : '';
  return `${used}${reset} If it runs out, the run stops; an implementation can be continued later.`;
}

/** What a run was for. */
export const RUN_KIND_LABEL: Record<RunKind, string> = {
  spec: 'Spec draft',
  implement: 'Implementation',
  fix: 'Fix',
  qa_gen: 'QA checklist',
};

export const RUN_STATUS: Record<RunStatus, { label: string; tone: ChipTone }> = {
  running: { label: 'Running', tone: 'violet' },
  waiting: { label: 'Interrupted', tone: 'warn' },
  done: { label: 'Done', tone: 'ok' },
  stopped: { label: 'Stopped', tone: 'neutral' },
  interrupted: { label: 'Interrupted', tone: 'warn' },
  budget: { label: 'Budget reached', tone: 'warn' },
  error: { label: 'Error', tone: 'danger' },
};

export const END_REASON_LABEL: Record<EndReason, string> = {
  done: 'Turn finished',
  interrupted: 'Interrupted',
  budget: 'Budget reached',
  error: 'Error',
  stopped: 'Stopped',
};

/** `$0.0057` below a cent, `$1.24` above. Always an estimate under a subscription. */
export function formatCost(usd: number): string {
  if (usd === 0) return '$0.00';
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s % 60)}s`;
}

/**
 * Long times in their two largest units, without decimals: `45s`, `3m 12s`, `2h 5m`, `1d 3h`.
 * Rounds before it splits, so 59.9 s is `1m` and never `60s`.
 */
export function formatLongDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return '<1s';
  if (seconds < 60) return `${seconds}s`;
  const join = (big: number, bigUnit: string, small: number, smallUnit: string) =>
    small === 0 ? `${big}${bigUnit}` : `${big}${bigUnit} ${small}${smallUnit}`;
  if (seconds < 3600) return join(Math.floor(seconds / 60), 'm', seconds % 60, 's');
  const minutes = Math.round(seconds / 60);
  if (minutes < 24 * 60) return join(Math.floor(minutes / 60), 'h', minutes % 60, 'm');
  const hours = Math.round(minutes / 60);
  return join(Math.floor(hours / 24), 'd', hours % 24, 'h');
}

/** Whole seconds, for a counter that ticks: `45s`, `1m 44s`. */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function isActive(status: RunStatus): boolean {
  return status === 'running' || status === 'waiting';
}
