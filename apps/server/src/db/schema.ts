import { sql } from 'drizzle-orm';
import type { Risk, UpdateState } from '@factory/shared';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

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
