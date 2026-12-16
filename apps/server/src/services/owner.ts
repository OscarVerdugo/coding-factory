import { eq } from 'drizzle-orm';
import type { Db } from '../db';
import { auditLog, settings, users } from '../db/schema';
import { HttpError } from '../http/errors';

/** v0.1 has a single local user (ADR 0001). Every query still filters by this id. */
export function getOwner(db: Db): { id: number; name: string } {
  const user = db.select({ id: users.id, name: users.name }).from(users).orderBy(users.id).get();
  if (!user) throw new HttpError('internal', 'Owner user is missing');
  return user;
}

export function getSettings(db: Db, userId: number) {
  const row = db.select().from(settings).where(eq(settings.userId, userId)).get();
  if (!row) throw new HttpError('internal', 'Owner settings are missing');
  return row;
}

export function audit(
  db: Db,
  userId: number,
  action: string,
  target: string | null,
  details?: Record<string, unknown>,
): void {
  db.insert(auditLog)
    .values({ userId, actor: 'user', action, target, details: details ?? null })
    .run();
}
