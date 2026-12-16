import { SESSION_COOKIE } from '@factory/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { tokensMatch } from '../token';
import { HttpError } from './errors';

export interface SecurityOptions {
  port: number;
  token: string;
  extraAllowedOrigins: string[];
}

/** Routes under /api and /ws that work without a session. */
const PUBLIC_ROUTES = new Set(['GET /api/health', 'POST /api/session']);

/**
 * Local-only protection (design-v0.1 §11):
 * - Host header must be the loopback address, against DNS rebinding.
 * - Origin header, when present, must be one of ours, against cross-site requests.
 * - /api and /ws require the session cookie, except the public routes.
 */
export function registerSecurity(app: FastifyInstance, options: SecurityOptions): void {
  const allowedHosts = new Set([`127.0.0.1:${options.port}`, `localhost:${options.port}`]);
  const allowedOrigins = new Set([
    `http://127.0.0.1:${options.port}`,
    `http://localhost:${options.port}`,
    ...options.extraAllowedOrigins,
  ]);

  app.addHook('onRequest', async (request) => {
    const host = request.headers.host;
    if (host === undefined || !allowedHosts.has(host)) {
      throw new HttpError('forbidden', 'Host not allowed');
    }

    const origin = request.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      throw new HttpError('forbidden', 'Origin not allowed');
    }

    const path = request.url.split('?')[0] ?? '';
    const isProtected = path === '/ws' || path.startsWith('/api/');
    if (!isProtected || PUBLIC_ROUTES.has(`${request.method} ${path}`)) return;

    if (!tokensMatch(options.token, readCookie(request, SESSION_COOKIE))) {
      throw new HttpError('unauthorized', 'Open the link printed by the server to sign in');
    }
  });
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict`;
}

function readCookie(request: FastifyRequest, name: string): string | undefined {
  const header = request.headers.cookie;
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}
