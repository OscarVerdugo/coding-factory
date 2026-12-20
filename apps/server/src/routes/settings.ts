import {
  UpdateSettingsRequest,
  type ClaudeCliStatus,
  type FsListResponse,
  type Settings,
} from '@factory/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { getClaudeCliStatus, type ExecFn } from '../claude/cli';
import type { Db } from '../db';
import { settings } from '../db/schema';
import { listFolders } from '../fs/browser';
import { canonicalRoot } from '../fs/paths';
import { HttpError, parseInput } from '../http/errors';
import { audit, getOwner, getSettings, toSettings } from '../services/owner';

const FsListQuery = z.object({ path: z.string().min(1).optional() });

export interface SettingsRoutesOptions {
  db: Db;
  /** Injected in tests so they never run the real `claude` binary. */
  claudeExec?: ExecFn;
}

export async function settingsRoutes(
  app: FastifyInstance,
  { db, claudeExec }: SettingsRoutesOptions,
): Promise<void> {
  app.patch('/api/settings', async (request): Promise<Settings> => {
    const owner = getOwner(db);
    const body = parseInput(UpdateSettingsRequest, request.body);
    const changes: Partial<typeof settings.$inferInsert> = { updatedAt: new Date() };

    if (body.allowedRoots !== undefined) {
      changes.allowedRoots = [...new Set(body.allowedRoots.map(canonicalRoot))];
    }
    if (body.worktreesDir !== undefined) {
      if (body.worktreesDir !== null && !isAbsolute(body.worktreesDir)) {
        throw new HttpError('bad_request', 'The worktrees folder must be an absolute path');
      }
      changes.worktreesDir = body.worktreesDir === null ? null : resolve(body.worktreesDir);
    }
    if (body.defaultModel !== undefined) changes.defaultModel = body.defaultModel;
    if (body.autoPermissions !== undefined) changes.autoPermissions = body.autoPermissions;

    db.update(settings).set(changes).where(eq(settings.userId, owner.id)).run();
    const row = getSettings(db, owner.id);
    audit(db, owner.id, 'settings.update', 'settings', {
      fields: Object.keys(body),
      ...(body.autoPermissions !== undefined ? { autoPermissions: body.autoPermissions } : {}),
    });
    return toSettings(row);
  });

  app.get('/api/fs/list', async (request): Promise<FsListResponse> => {
    const owner = getOwner(db);
    const { path } = parseInput(FsListQuery, request.query);
    return listFolders(path, getSettings(db, owner.id).allowedRoots);
  });

  app.get('/api/system/claude', async (): Promise<ClaudeCliStatus> =>
    getClaudeCliStatus(claudeExec),
  );
}
