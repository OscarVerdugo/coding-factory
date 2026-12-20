import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { CliDriver, type AgentDriver } from '@factory/engine';
import type { ApiError } from '@factory/shared';
import { eq } from 'drizzle-orm';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ChatManager } from './chats/chat-manager';
import type { ExecFn } from './claude/cli';
import type { Db } from './db';
import { updates } from './db/schema';
import { HttpError } from './http/errors';
import { registerSecurity } from './http/security';
import { chatRoutes } from './routes/chats';
import { projectRoutes } from './routes/projects';
import { gitRoutes } from './routes/git';
import { metricsRoutes } from './routes/metrics';
import { qaRoutes } from './routes/qa';
import { runRoutes } from './routes/runs';
import { settingsRoutes } from './routes/settings';
import { skillRoutes } from './routes/skills';
import { systemRoutes } from './routes/system';
import { updateRoutes } from './routes/updates';
import { TopicHub } from './runs/hub';
import { RunManager } from './runs/run-manager';
import { recoverMerges } from './services/merge-recovery';
import { SkillCatalog } from './skills/catalog';
import { SkillStore } from './skills/skill-store';

export interface BuildAppOptions {
  db: Db;
  token: string;
  port: number;
  extraAllowedOrigins?: string[];
  webDistDir?: string | null;
  logger?: FastifyServerOptions['logger'];
  /** Where update worktrees go when Settings has no worktrees folder. */
  defaultWorktreesDir: string;
  /** Where the skills of each project are kept, and the copy of the public ones. */
  skillsDir: string;
  /** The user's `~/.claude`, to offer the skills they have installed. */
  claudeDir: string;
  /** The git repo of public skills. Tests pass a local one. */
  skillCatalogUrl?: string;
  /** Replaces the real `claude` binary in tests. */
  claudeExec?: ExecFn;
  /** Agent driver for runs. Default: the CLI driver with the user's own login. Tests pass a FakeDriver. */
  driver?: AgentDriver;
  /** How long a permission request waits for the user. Default: 10 minutes. */
  permissionTimeoutMs?: number;
  /** How long a repo's setup command may take. Default: 10 minutes. */
  setupTimeoutMs?: number;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      const body: ApiError = { error: error.code, message: error.message };
      return reply.code(error.statusCode).send(body);
    }
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    const status = typeof statusCode === 'number' ? statusCode : 500;
    if (status >= 500) request.log.error(error);
    const body: ApiError =
      status < 500
        ? { error: 'bad_request', message: error instanceof Error ? error.message : 'Bad request' }
        : { error: 'internal', message: 'Internal server error' };
    return reply.code(status < 500 ? 400 : 500).send(body);
  });

  registerSecurity(app, {
    port: options.port,
    token: options.token,
    extraAllowedOrigins: options.extraAllowedOrigins ?? [],
  });

  const hub = new TopicHub();
  const skills = new SkillStore(join(options.skillsDir, 'projects'));
  const catalog = new SkillCatalog(
    join(options.skillsDir, 'catalog'),
    options.claudeDir,
    options.skillCatalogUrl,
  );
  const driver = options.driver ?? new CliDriver();
  const chats = new ChatManager(options.db, driver, hub);
  chats.recover();
  const runs = new RunManager(
    options.db,
    driver,
    hub,
    undefined,
    options.permissionTimeoutMs,
    options.setupTimeoutMs,
  );
  // Runs cannot outlive the process that started them: close the ones left open.
  for (const run of runs.recover()) {
    // implement → spec_approved, fix → in_review: the state the run started from.
    const state =
      run.kind === 'implement' ? 'spec_approved' : run.kind === 'fix' ? 'in_review' : null;
    if (state !== null) {
      options.db
        .update(updates)
        .set({ state, updatedAt: new Date() })
        .where(eq(updates.id, run.updateId))
        .run();
    }
  }
  const { cleanup } = await recoverMerges(options.db);
  app.addHook('onClose', async () => {
    await Promise.all([runs.stopAll(), chats.stopAll()]);
    await cleanup;
  });

  await app.register(fastifyWebsocket);
  await app.register(systemRoutes, { db: options.db, token: options.token, hub });
  await app.register(projectRoutes, { db: options.db, chats });
  await app.register(chatRoutes, { db: options.db, chats, skills });
  await app.register(skillRoutes, { db: options.db, skills, catalog });
  await app.register(updateRoutes, {
    db: options.db,
    defaultWorktreesDir: options.defaultWorktreesDir,
    runs,
  });
  await app.register(runRoutes, {
    db: options.db,
    runs,
    skills,
    defaultWorktreesDir: options.defaultWorktreesDir,
  });
  await app.register(gitRoutes, { db: options.db, runs, skills });
  await app.register(qaRoutes, { db: options.db, runs, skills });
  await app.register(metricsRoutes, { db: options.db });
  await app.register(settingsRoutes, {
    db: options.db,
    ...(options.claudeExec ? { claudeExec: options.claudeExec } : {}),
  });

  const webDistDir = options.webDistDir ?? null;
  if (webDistDir !== null) {
    await app.register(fastifyStatic, { root: webDistDir, wildcard: false });
  }

  app.setNotFoundHandler((request, reply) => {
    const isApi = request.url.startsWith('/api/') || request.url === '/ws';
    if (webDistDir !== null && request.method === 'GET' && !isApi) {
      // Single-page app: unknown routes load index.html and the Angular router takes over.
      return reply.sendFile('index.html');
    }
    const body: ApiError = {
      error: 'not_found',
      message: `Route ${request.method} ${request.url} not found`,
    };
    return reply.code(404).send(body);
  });

  return app;
}
