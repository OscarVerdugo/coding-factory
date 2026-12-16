import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { ApiError } from '@factory/shared';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { ExecFn } from './claude/cli';
import type { Db } from './db';
import { HttpError } from './http/errors';
import { registerSecurity } from './http/security';
import { projectRoutes } from './routes/projects';
import { settingsRoutes } from './routes/settings';
import { systemRoutes } from './routes/system';
import { updateRoutes } from './routes/updates';

export interface BuildAppOptions {
  db: Db;
  token: string;
  port: number;
  extraAllowedOrigins?: string[];
  webDistDir?: string | null;
  logger?: FastifyServerOptions['logger'];
  /** Where update worktrees go when Settings has no worktrees folder. */
  defaultWorktreesDir: string;
  /** Replaces the real `claude` binary in tests. */
  claudeExec?: ExecFn;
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

  await app.register(fastifyWebsocket);
  await app.register(systemRoutes, { db: options.db, token: options.token });
  await app.register(projectRoutes, { db: options.db });
  await app.register(updateRoutes, {
    db: options.db,
    defaultWorktreesDir: options.defaultWorktreesDir,
  });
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
