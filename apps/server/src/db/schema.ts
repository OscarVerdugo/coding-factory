import { sql } from 'drizzle-orm';
import type {
  ChatStep,
  ChatTurn,
  QaSource,
  QaStatus,
  Risk,
  RunEvent,
  RunKind,
  RunStatus,
  UpdateState,
} from '@factory/shared';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const timestamps = {
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(unixepoch())`),
};

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  ...timestamps,
});

/** One row per user. Every owned table carries `user_id` (ADR 0001). */
export const settings = sqliteTable('settings', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  allowedRoots: text('allowed_roots', { mode: 'json' }).$type<string[]>().notNull().default([]),
  worktreesDir: text('worktrees_dir'),
  defaultModel: text('default_model'),
  /** ADR 0008. Off: the agent asks the user, as before. */
  autoPermissions: integer('auto_permissions', { mode: 'boolean' }).notNull().default(false),
  ...timestamps,
});

export const projects = sqliteTable(
  'projects',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    /** Next number for update keys (`<prefix>-<n>`), used from M3. */
    nextNumber: integer('next_number').notNull().default(1),
    ...timestamps,
  },
  (table) => [uniqueIndex('projects_user_key_prefix').on(table.userId, table.keyPrefix)],
);

export const repos = sqliteTable(
  'repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Canonical absolute path (realpath), checked against the allowed roots. */
    path: text('path').notNull(),
    name: text('name').notNull(),
    baseBranch: text('base_branch').notNull(),
    /** Checked by `parseSetupCommand` when saved and again when run (ADR 0009). */
    setupCommand: text('setup_command'),
    ...timestamps,
  },
  (table) => [uniqueIndex('repos_project_path').on(table.projectId, table.path)],
);

/** Every human action and, later, every permission decision (design-v0.1 §11). */
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `user`, or `run:<id>` once agents exist. */
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    target: text('target'),
    details: text('details', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [index('audit_log_user_created').on(table.userId, table.createdAt)],
);

/** One unit of work (design-v0.1 §2). Keys are unique per project and never reused. */
export const updates = sqliteTable(
  'updates',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    key: text('key').notNull(),
    title: text('title').notNull(),
    notes: text('notes').notNull().default(''),
    state: text('state').$type<UpdateState>().notNull().default('idea'),
    risk: text('risk').$type<Risk>(),
    branch: text('branch'),
    worktreePath: text('worktree_path'),
    specPath: text('spec_path'),
    specHashApproved: text('spec_hash_approved'),
    diffHashQa: text('diff_hash_qa'),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('updates_project_key').on(table.projectId, table.key),
    index('updates_project_state').on(table.projectId, table.state),
  ],
);

/**
 * Other repos an update touches besides its main repo (ADR 0011). Each gets its own branch
 * and worktree when the spec starts; the agent reaches them through `--add-dir`.
 */
export const updateRepos = sqliteTable(
  'update_repos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    updateId: integer('update_id')
      .notNull()
      .references(() => updates.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    branch: text('branch'),
    worktreePath: text('worktree_path'),
    ...timestamps,
  },
  (table) => [uniqueIndex('update_repos_update_repo').on(table.updateId, table.repoId)],
);

/** One agent session working on an update (design-v0.1 §8). */
export const runs = sqliteTable(
  'runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    updateId: integer('update_id')
      .notNull()
      .references(() => updates.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<RunKind>().notNull(),
    status: text('status').$type<RunStatus>().notNull().default('running'),
    sessionId: text('session_id'),
    model: text('model'),
    claudeVersion: text('claude_version'),
    costUsdEstimate: real('cost_usd_estimate').notNull().default(0),
    numTurns: integer('num_turns').notNull().default(0),
    durationMs: integer('duration_ms'),
    endMessage: text('end_message'),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    endedAt: integer('ended_at', { mode: 'timestamp_ms' }),
  },
  (table) => [index('runs_update').on(table.updateId)],
);

/**
 * Normalized events of a run, in order, with the raw CLI event they came from.
 * Raw events that map to no normalized event are stored with `type` = `raw` and no payload.
 */
export const runEvents = sqliteTable(
  'run_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: integer('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    payload: text('payload', { mode: 'json' }).$type<RunEvent>(),
    raw: text('raw', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [uniqueIndex('run_events_run_seq').on(table.runId, table.seq)],
);

/**
 * Exact allow rules the user granted with "always for this update" (design-v0.1 §4.3).
 * Passed to later runs of the update as `--allowedTools`; deny rules still win.
 */
export const permissionGrants = sqliteTable(
  'permission_grants',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    updateId: integer('update_id')
      .notNull()
      .references(() => updates.id, { onDelete: 'cascade' }),
    rule: text('rule').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [uniqueIndex('permission_grants_update_rule').on(table.updateId, table.rule)],
);

/** A free, read-only conversation with the agent about a repo. Every message resumes its session. */
export const chats = sqliteTable(
  'chats',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    sessionId: text('session_id'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('chats_project').on(table.projectId, table.updatedAt)],
);

/** A message of the user and the agent's answer. */
export const chatTurns = sqliteTable(
  'chat_turns',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    chatId: integer('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    prompt: text('prompt').notNull(),
    answer: text('answer'),
    steps: text('steps', { mode: 'json' }).$type<ChatStep[]>().notNull().default([]),
    /**
     * Suggested updates. `linkedRepoIds`: the other repos the agent named (missing in turns
     * older than that). `updateId`: the one the user created from it.
     */
    proposals: text('proposals', { mode: 'json' })
      .$type<
        {
          title: string;
          notes: string;
          risk: Risk | null;
          linkedRepoIds?: number[];
          updateId: number | null;
        }[]
      >()
      .notNull()
      .default([]),
    status: text('status').$type<ChatTurn['status']>().notNull().default('running'),
    endMessage: text('end_message'),
    model: text('model'),
    costUsdEstimate: real('cost_usd_estimate'),
    newTokens: integer('new_tokens'),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    endedAt: integer('ended_at', { mode: 'timestamp_ms' }),
  },
  (table) => [index('chat_turns_chat').on(table.chatId)],
);

/**
 * The manual QA checklist of an update (design-v0.1 §7), in display order. Statuses belong
 * to the code they were checked on: `updates.diff_hash_qa`.
 */
export const qaItems = sqliteTable(
  'qa_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    updateId: integer('update_id')
      .notNull()
      .references(() => updates.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    steps: text('steps', { mode: 'json' }).$type<string[]>().notNull(),
    expected: text('expected').notNull(),
    source: text('source').$type<QaSource>().notNull(),
    risk: text('risk').$type<Risk>().notNull(),
    status: text('status').$type<QaStatus>().notNull().default('pending'),
    note: text('note').notNull().default(''),
    ...timestamps,
  },
  (table) => [index('qa_items_update').on(table.updateId, table.position)],
);
