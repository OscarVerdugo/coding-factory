import type { PermissionDecision, RunEvent, RunPermissionMode } from '@factory/shared';

/** The app talks to agents only through this interface (ADR 0003, design-v0.1 §4.1). */
export interface AgentDriver {
  /** Start a new session. Output streams until a `run.ended` event. */
  start(input: StartRunInput): RunHandle;
  /** Continue an existing session (e.g. "fix review comments"). */
  resume(sessionId: string, input: StartRunInput): RunHandle;
}

export interface StartRunInput {
  /** The update's worktree. */
  cwd: string;
  /** More folders the agent can read and edit: the worktrees of the linked repos (ADR 0011). */
  additionalDirs?: readonly string[];
  /** First user message, built from the spec and the run kind. */
  prompt: string;
  permissionMode: RunPermissionMode;
  /** Undefined = the user's Claude Code default. */
  model?: string;
  maxBudgetUsd?: number;
  /** App-level instructions for this run kind. */
  appendSystemPrompt?: string;
  /** Tool rules allowed without asking, e.g. `Bash(git status:*)`. */
  allowedTools?: readonly string[];
  /** Tool rules always denied; they win over allowed rules and the repo's settings. */
  disallowedTools?: readonly string[];
  /**
   * Send what would prompt to the host as `permission.request` events, to be answered with
   * `answerPermission`. Otherwise it is denied automatically.
   */
  askPermissions?: boolean;
  /**
   * JSON Schema the final answer must match (`--json-schema`). The CLI checks it and the
   * turn's result text is the JSON answer.
   */
  jsonSchema?: Record<string, unknown>;
  /** The built-in tools the agent has. Undefined = the CLI's default set. */
  tools?: readonly string[];
  /**
   * Leave out what the user installed for themselves: settings, plugins, skills, agents and
   * MCP servers. The repo's own settings, hooks, agents and CLAUDE.md still load (ADR 0010).
   */
  repoConfigOnly?: boolean;
  /** Load no skills or commands, the CLI's own included. */
  disableSkills?: boolean;
  /** Skills of the repo to leave out. With `repoConfigOnly`, the CLI's own are always out. */
  skillsOff?: readonly string[];
  /** A Claude Code plugin folder to load in this session, with the host's skills. */
  pluginDir?: string;
}

export interface PermissionAnswer {
  decision: PermissionDecision;
  by: 'user' | 'rule' | 'timeout';
  always?: boolean;
  /** Sent to the agent with a denial. */
  message?: string;
}

/**
 * One line of driver output: the normalized events it maps to and the raw CLI event,
 * kept so the UI can be improved later without losing data. Events the driver makes
 * itself (`user.message`, `run.ended`) have no raw event. Raw events that are not
 * worth storing (streaming deltas) come with `raw: null`.
 */
export interface DriverOutput {
  events: RunEvent[];
  raw: Record<string, unknown> | null;
}

export interface RunHandle {
  readonly output: AsyncIterable<DriverOutput>;
  /** Steer the agent. Queued by the CLI if a turn is running. Rejects once the run is closing. */
  sendUserMessage(text: string): Promise<void>;
  /** Stop the current turn. The run stays open, waiting for a message or `stop()`. */
  interrupt(): Promise<void>;
  /** End the run: closes the session and stops the process. */
  stop(): Promise<void>;
  /**
   * Answer a pending `permission.request`; emits `permission.resolved`. Returns false when
   * the request is not pending (already answered, or cancelled by the CLI).
   */
  answerPermission(requestId: string, answer: PermissionAnswer): boolean;
}
