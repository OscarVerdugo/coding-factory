import type { EndReason, RunEvent } from '@factory/shared';

/**
 * Maps `claude -p --output-format stream-json --verbose --include-partial-messages`
 * events to `RunEvent`s. The format is an external contract (ADR 0003): it is checked
 * against recorded fixtures in `fixtures/cli-<version>/`.
 */

/** The `claude` version the mapping and the CLI flags were checked against. */
export const TESTED_CLAUDE_VERSION = '2.1.351';

const SUMMARY_MAX = 400;

export interface MappedLine {
  events: RunEvent[];
  /** False for high-volume events that are rebuilt from others (streaming deltas). */
  keepRaw: boolean;
}

/** What a `result` event says about the turn that just ended. */
export interface TurnResult {
  subtype: string;
  /** The turn failed. An API error, such as the usage limit, still has the subtype `success`. */
  isError: boolean;
  terminalReason: string | null;
  text: string | null;
  errors: string[];
  costUsd: number;
  durationMs: number;
  numTurns: number;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** Parses one stdout line. Returns null for blank lines and anything that is not a JSON object. */
export function parseLine(line: string): Json | null {
  const trimmed = line.trim();
  if (trimmed === '') return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

export function readTurnResult(raw: Json): TurnResult | null {
  if (raw['type'] !== 'result') return null;
  const isError = raw['is_error'] === true;
  const text = str(raw['result']);
  const errors = Array.isArray(raw['errors'])
    ? raw['errors'].filter((e): e is string => typeof e === 'string')
    : [];
  // An API error has no `errors`: its message is the result text.
  if (isError && errors.length === 0 && text !== null && text !== '') errors.push(text);
  return {
    subtype: str(raw['subtype']) ?? 'unknown',
    isError,
    terminalReason: str(raw['terminal_reason']),
    text,
    errors,
    costUsd: sumModelUsage(raw['model_usage_since_last_result']).costUsdEstimate,
    durationMs: num(raw['duration_ms']),
    numTurns: num(raw['num_turns']),
  };
}

/**
 * Why a turn ended. `interruptRequested` is set by the driver when it sent an interrupt
 * during the turn: the CLI reports that as a generic execution error.
 */
export function turnEndReason(result: TurnResult, interruptRequested: boolean): EndReason {
  if (result.subtype === 'error_max_budget_usd') return 'budget';
  if (
    interruptRequested ||
    result.terminalReason === 'aborted_streaming' ||
    result.terminalReason === 'aborted_tools'
  )
    return 'interrupted';
  return result.subtype === 'success' && !result.isError ? 'done' : 'error';
}

/** Maps a `rate_limit_event`: how much of the user's plan limit is used and when it resets. */
function mapLimit(info: Json): RunEvent {
  const window = str(info['rateLimitType']);
  const windows = info['unifiedWindows'];
  const current = isObject(windows) && window !== null ? windows[window] : null;
  const used = info['utilization'] ?? (isObject(current) ? current['utilization'] : null);
  const resetsAt = info['resetsAt'];
  const status = info['status'];
  return {
    type: 'limit',
    // With extra usage the agent goes on past the limit.
    status:
      status === 'rejected' && info['isUsingOverage'] !== true
        ? 'rejected'
        : status === 'allowed_warning' || status === 'rejected'
          ? 'warning'
          : 'allowed',
    window,
    usedPercent: typeof used === 'number' ? Math.round(used * 100) : null,
    resetsAt: typeof resetsAt === 'number' ? new Date(resetsAt * 1000).toISOString() : null,
  };
}

/**
 * `total_cost_usd` and `modelUsage` are cumulative for the whole session, including what
 * happened before `--resume`. `model_usage_since_last_result` covers only the last turn.
 */
function sumModelUsage(value: unknown): Omit<RunEventUsage, 'type'> {
  const total = {
    inputTokens: 0,
    outputTokens: 0,
    cacheRead: 0,
    cacheWrite: 0,
    costUsdEstimate: 0,
  };
  if (!isObject(value)) return total;
  let main: { name: string; costUsd: number } | null = null;
  for (const [name, model] of Object.entries(value)) {
    if (!isObject(model)) continue;
    const costUsd = num(model['costUSD']);
    if (main === null || costUsd > main.costUsd) main = { name, costUsd };
    total.inputTokens += num(model['inputTokens']);
    total.outputTokens += num(model['outputTokens']);
    total.cacheRead += num(model['cacheReadInputTokens']);
    total.cacheWrite += num(model['cacheCreationInputTokens']);
    total.costUsdEstimate += costUsd;
  }
  return main === null ? total : { ...total, model: main.name };
}
type RunEventUsage = Extract<RunEvent, { type: 'usage' }>;

function summarize(content: unknown): string {
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content
      .map((part) => (isObject(part) && part['type'] === 'text' ? (str(part['text']) ?? '') : ''))
      .filter((part) => part !== '')
      .join('\n');
  }
  return text.length > SUMMARY_MAX ? `${text.slice(0, SUMMARY_MAX)}…` : text;
}

/**
 * The allow rule that matches exactly this request, for "always for this update" (Oscar's
 * call, 2026-12-17: exact commands, never prefixes). For Bash it is built from the command
 * itself; for other tools it is the CLI's suggestion when that has no wildcard. Null when
 * there is no exact rule.
 */
export function exactRule(
  tool: string | null,
  input: unknown,
  suggestions: unknown,
): string | null {
  if (tool === 'Bash') {
    const command = isObject(input) ? str(input['command']) : null;
    if (command === null || command.trim() === '' || /[\r\n]/.test(command)) return null;
    return `Bash(${command})`;
  }
  const rule = suggestedRule(suggestions);
  return rule !== null && !rule.includes('*') ? rule : null;
}

function suggestedRule(suggestions: unknown): string | null {
  if (!Array.isArray(suggestions)) return null;
  for (const suggestion of suggestions) {
    if (!isObject(suggestion) || suggestion['type'] !== 'addRules') continue;
    if (suggestion['behavior'] !== 'allow') continue;
    const rules = suggestion['rules'];
    if (!Array.isArray(rules) || rules.length !== 1 || !isObject(rules[0])) continue;
    const tool = str(rules[0]['toolName']);
    const content = str(rules[0]['ruleContent']);
    if (tool === null || tool === '') continue;
    return content === null || content === '' ? tool : `${tool}(${content})`;
  }
  return null;
}

/**
 * Maps one raw CLI event. `turn.ended` is not produced here: the driver adds it, because
 * the end reason depends on whether it asked for an interrupt.
 */
export function mapCliEvent(raw: Json): MappedLine {
  const type = raw['type'];
  const parentToolUseId = str(raw['parent_tool_use_id']);

  // `--permission-prompt-tool stdio`: the CLI asks the host to approve a tool use.
  const request = raw['request'];
  if (type === 'control_request' && isObject(request) && request['subtype'] === 'can_use_tool') {
    return {
      keepRaw: true,
      events: [
        {
          type: 'permission.request',
          requestId: str(raw['request_id']) ?? '',
          toolUseId: str(request['tool_use_id']),
          tool: str(request['tool_name']) ?? '',
          input: request['input'] ?? null,
          description: str(request['description']),
          reason: str(request['decision_reason']),
          rule: exactRule(
            str(request['tool_name']),
            request['input'],
            request['permission_suggestions'],
          ),
        },
      ],
    };
  }

  if (type === 'system') {
    const subtype = raw['subtype'];
    if (subtype === 'init') {
      return {
        keepRaw: true,
        events: [
          {
            type: 'run.started',
            sessionId: str(raw['session_id']) ?? '',
            model: str(raw['model']) ?? '',
            cwd: str(raw['cwd']) ?? '',
            claudeVersion: str(raw['claude_code_version']) ?? '',
            permissionMode: str(raw['permissionMode']) ?? '',
          },
        ],
      };
    }
    if (subtype === 'permission_denied') {
      return {
        keepRaw: true,
        events: [
          {
            type: 'permission.denied',
            toolUseId: str(raw['tool_use_id']) ?? '',
            tool: str(raw['tool_name']) ?? '',
            reason: str(raw['decision_reason']) ?? str(raw['message']) ?? '',
          },
        ],
      };
    }
    // Status pings and thinking-token estimates are high volume and carry no state.
    const noisy = subtype === 'status' || subtype === 'thinking_tokens';
    return { events: [], keepRaw: !noisy };
  }

  if (type === 'stream_event') {
    const event = raw['event'];
    if (
      parentToolUseId === null &&
      isObject(event) &&
      event['type'] === 'content_block_start' &&
      isObject(event['content_block'])
    ) {
      const block = event['content_block'];
      if (block['type'] === 'tool_use')
        return {
          keepRaw: false,
          events: [{ type: 'activity', kind: 'tool', tool: str(block['name']) }],
        };
      if (block['type'] === 'thinking')
        return { keepRaw: false, events: [{ type: 'activity', kind: 'thinking', tool: null }] };
    }
    if (
      parentToolUseId === null &&
      isObject(event) &&
      event['type'] === 'content_block_delta' &&
      isObject(event['delta']) &&
      event['delta']['type'] === 'text_delta'
    ) {
      const text = str(event['delta']['text']) ?? '';
      const messageId = str(raw['api_message_id']) ?? '';
      return {
        keepRaw: false,
        events: text === '' ? [] : [{ type: 'message.delta', messageId, text }],
      };
    }
    return { events: [], keepRaw: false };
  }

  if (type === 'assistant') {
    const message = raw['message'];
    if (!isObject(message) || !Array.isArray(message['content']))
      return { events: [], keepRaw: true };
    const messageId = str(message['id']) ?? '';
    const events: RunEvent[] = [];
    for (const block of message['content']) {
      if (!isObject(block)) continue;
      if (block['type'] === 'text') {
        const text = str(block['text']) ?? '';
        if (text !== '') events.push({ type: 'message', messageId, text, parentToolUseId });
      } else if (block['type'] === 'tool_use') {
        events.push({
          type: 'tool.call',
          id: str(block['id']) ?? '',
          name: str(block['name']) ?? '',
          input: block['input'] ?? null,
          parentToolUseId,
        });
      }
    }
    return { events, keepRaw: true };
  }

  if (type === 'user') {
    const message = raw['message'];
    const events: RunEvent[] = [];
    if (isObject(message) && Array.isArray(message['content'])) {
      for (const block of message['content']) {
        if (isObject(block) && block['type'] === 'tool_result') {
          events.push({
            type: 'tool.result',
            id: str(block['tool_use_id']) ?? '',
            ok: block['is_error'] !== true,
            summary: summarize(block['content']),
          });
        }
      }
    }
    return { events, keepRaw: true };
  }

  if (type === 'result') {
    return {
      events: [{ type: 'usage', ...sumModelUsage(raw['model_usage_since_last_result']) }],
      keepRaw: true,
    };
  }

  if (type === 'rate_limit_event' && isObject(raw['rate_limit_info'])) {
    return { events: [mapLimit(raw['rate_limit_info'])], keepRaw: true };
  }

  // control_response and future event types: stored, not shown.
  return { events: [], keepRaw: true };
}
