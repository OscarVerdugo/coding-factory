import {
  SessionRequest,
  WsClientMessage,
  type HealthResponse,
  type MeResponse,
  type WsHello,
} from '@factory/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { VERSION } from '../config';
import type { Db } from '../db';
import { settings, users } from '../db/schema';
import { HttpError, parseInput } from '../http/errors';
import type { TopicHub } from '../runs/hub';
import { sessionCookie } from '../http/security';
import { tokensMatch } from '../token';

export interface SystemRoutesOptions {
  db: Db;
  token: string;
  hub: TopicHub;
}

export async function systemRoutes(
  app: FastifyInstance,
  { db, token, hub }: SystemRoutesOptions,
): Promise<void> {
  app.get('/api/health', async (): Promise<HealthResponse> => ({ status: 'ok', version: VERSION }));

  app.post('/api/session', async (request, reply) => {
    const body = parseInput(SessionRequest, request.body);
    if (!tokensMatch(token, body.token)) {
      throw new HttpError('unauthorized', 'Invalid access token');
    }
    reply.header('set-cookie', sessionCookie(token));
    return reply.code(204).send();
  });

  app.get('/api/me', async (): Promise<MeResponse> => {
    // v0.1 has a single local user (ADR 0001).
    const user = db.select().from(users).orderBy(users.id).limit(1).get();
    if (!user) throw new HttpError('internal', 'Owner user is missing');
    const row = db.select().from(settings).where(eq(settings.userId, user.id)).get();
    if (!row) throw new HttpError('internal', 'Owner settings are missing');
    return {
      user: { id: user.id, name: user.name },
      settings: {
        allowedRoots: row.allowedRoots,
        worktreesDir: row.worktreesDir,
        defaultModel: row.defaultModel,
      },
    };
  });

  app.get('/ws', { websocket: true }, (socket) => {
    const hello: WsHello = { type: 'hello', version: VERSION };
    socket.send(JSON.stringify(hello));
    // Single local user (ADR 0001): an authenticated client may follow any update's topic.
    socket.on('message', (data: Buffer) => {
      let message: WsClientMessage;
      try {
        const parsed = WsClientMessage.safeParse(JSON.parse(data.toString('utf8')));
        if (!parsed.success) return;
        message = parsed.data;
      } catch {
        return;
      }
      if (message.type === 'subscribe') hub.subscribe(message.topic, socket);
      else hub.unsubscribe(message.topic, socket);
    });
    socket.on('close', () => hub.drop(socket));
  });
}
