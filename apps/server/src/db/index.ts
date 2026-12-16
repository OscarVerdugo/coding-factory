import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface OpenDbOptions {
  /** File path, or `:memory:` for tests. */
  path: string;
  /** Name of the single local user, created on first launch. */
  ownerName: string;
}

/** Opens the database, applies pending migrations and makes sure the owner exists. */
export function openDb({ path, ownerName }: OpenDbOptions): { db: Db; close: () => void } {
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  ensureOwner(db, ownerName);
  return { db, close: () => sqlite.close() };
}

function ensureOwner(db: Db, ownerName: string): void {
  db.transaction((tx) => {
    const existing = tx.select({ id: schema.users.id }).from(schema.users).limit(1).get();
    if (existing) return;
    const owner = tx
      .insert(schema.users)
      .values({ name: ownerName })
      .returning({ id: schema.users.id })
      .get();
    tx.insert(schema.settings).values({ userId: owner.id }).run();
  });
}
