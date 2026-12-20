import { SESSION_COOKIE } from '@factory/shared';
import type { FastifyInstance } from 'fastify';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';

const PORT = 4317;
const TOKEN = 'a'.repeat(43);
const HOST = `127.0.0.1:${PORT}`;
const COOKIE = `${SESSION_COOKIE}=${TOKEN}`;

describe('server app', () => {
  let app: FastifyInstance;
  let closeDb: () => void;

  beforeEach(async () => {
    const { db, close } = openDb({ path: ':memory:', ownerName: 'tester' });
    closeDb = close;
    app = await buildApp({
      db,
      token: TOKEN,
      port: PORT,
      defaultWorktreesDir: join(tmpdir(), 'factory-test-unused-worktrees'),
      skillsDir: join(tmpdir(), 'factory-test-unused-skills'),
      claudeDir: join(tmpdir(), 'factory-test-unused-claude'),
      extraAllowedOrigins: ['http://localhost:4200'],
    });
  });

  afterEach(async () => {
    await app.close();
    closeDb();
  });

  it('serves health without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health', headers: { host: HOST } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', version: expect.any(String) });
  });

  it('rejects API calls without a session cookie', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/me', headers: { host: HOST } });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'unauthorized' });
  });

  it('rejects a wrong token in the session cookie', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { host: HOST, cookie: `${SESSION_COOKIE}=${'b'.repeat(43)}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('exchanges a valid token for an HttpOnly, SameSite=Strict cookie', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/session',
      headers: { host: HOST },
      payload: { token: TOKEN },
    });
    expect(res.statusCode).toBe(204);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain(COOKIE);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('refuses an invalid token exchange', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/session',
      headers: { host: HOST },
      payload: { token: 'nope' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('returns 400 for a malformed session body', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/session',
      headers: { host: HOST },
      payload: { wrong: true },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'bad_request' });
  });

  it('returns the seeded owner and default settings with a session', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { host: HOST, cookie: COOKIE },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      user: { id: 1, name: 'tester' },
      settings: {
        allowedRoots: [],
        worktreesDir: null,
        defaultModel: null,
        autoPermissions: false,
      },
    });
  });

  it('saves and clears the default model', async () => {
    for (const defaultModel of ['sonnet', null]) {
      const headers = { host: HOST, cookie: COOKIE };
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        headers,
        payload: { defaultModel },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ defaultModel });
      const me = await app.inject({ method: 'GET', url: '/api/me', headers });
      expect(me.json()).toMatchObject({ settings: { defaultModel } });
    }
  });

  it('blocks foreign Host headers (DNS rebinding)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'evil.example:4317' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('blocks foreign Origin headers even with a valid cookie', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { host: HOST, cookie: COOKIE, origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('allows the configured dev origin', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { host: HOST, cookie: COOKIE, origin: 'http://localhost:4200' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('answers unknown API routes with a JSON 404', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/nothing-here',
      headers: { host: HOST, cookie: COOKIE },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'not_found' });
  });

  it('refuses the WebSocket upgrade without a session', async () => {
    await app.ready();
    await expect(app.injectWS('/ws', { headers: { host: HOST } })).rejects.toThrow(/401/);
  });

  it('greets authenticated WebSocket clients', async () => {
    await app.ready();
    let resolveMessage: (text: string) => void = () => undefined;
    const message = new Promise<string>((resolve) => (resolveMessage = resolve));
    const ws = await app.injectWS(
      '/ws',
      { headers: { host: HOST, cookie: COOKIE } },
      // Listen before the connection opens: the server sends the greeting immediately.
      { onInit: (socket) => socket.once('message', (data) => resolveMessage(String(data))) },
    );
    expect(JSON.parse(await message)).toEqual({ type: 'hello', version: expect.any(String) });
    ws.terminate();
  });
});
