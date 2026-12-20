import type { QaItem, QaSource, QaStatus, Risk } from '@factory/shared';
import { and, asc, eq, ne } from 'drizzle-orm';
import type { Db } from '../db';
import { qaItems } from '../db/schema';
import { HttpError } from '../http/errors';

export type QaRow = typeof qaItems.$inferSelect;

export interface NewQaItem {
  title: string;
  steps: string[];
  expected: string;
  source: QaSource;
  risk: Risk;
}

export function toQaItem(row: QaRow): QaItem {
  return {
    id: row.id,
    title: row.title,
    steps: row.steps,
    expected: row.expected,
    source: row.source,
    risk: row.risk,
    status: row.status,
    note: row.note,
  };
}

/** The checklist of an update, in display order. */
export function listQa(db: Db, updateId: number): QaRow[] {
  return db
    .select()
    .from(qaItems)
    .where(eq(qaItems.updateId, updateId))
    .orderBy(asc(qaItems.position), asc(qaItems.id))
    .all();
}

/** Appends items after the existing ones. */
export function addQaItems(db: Db, updateId: number, items: readonly NewQaItem[]): QaRow[] {
  const rows = listQa(db, updateId);
  let position = rows.reduce((max, row) => Math.max(max, row.position), -1);
  return items.map((item) =>
    db
      .insert(qaItems)
      .values({ updateId, position: ++position, ...item })
      .returning()
      .get()!,
  );
}

export function findQaItem(db: Db, updateId: number, itemId: number): QaRow {
  const row = db.select().from(qaItems).where(eq(qaItems.id, itemId)).get();
  if (!row || row.updateId !== updateId) {
    throw new HttpError('not_found', `QA item ${itemId} not found`);
  }
  return row;
}

export function setQaItem(
  db: Db,
  itemId: number,
  changes: Partial<Pick<QaRow, 'title' | 'steps' | 'expected' | 'risk' | 'status' | 'note'>>,
): QaRow {
  return db
    .update(qaItems)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(qaItems.id, itemId))
    .returning()
    .get()!;
}

export function deleteQaItem(db: Db, itemId: number): void {
  db.delete(qaItems).where(eq(qaItems.id, itemId)).run();
}

/** The code changed: every item goes back to pending. Items and notes are kept (design-v0.1 §7). */
export function resetQa(db: Db, updateId: number): void {
  db.update(qaItems)
    .set({ status: 'pending' satisfies QaStatus, updatedAt: new Date() })
    .where(eq(qaItems.updateId, updateId))
    .run();
}

/** A new checklist from the agent: it replaces the agent's items and keeps the user's. */
export function replaceAgentQa(db: Db, updateId: number, items: readonly NewQaItem[]): void {
  db.delete(qaItems)
    .where(and(eq(qaItems.updateId, updateId), ne(qaItems.source, 'user')))
    .run();
  addQaItems(db, updateId, items);
}

export function clearQa(db: Db, updateId: number): void {
  db.delete(qaItems).where(eq(qaItems.updateId, updateId)).run();
}

/** QA passes when there is at least one item and every item passed. */
export function qaPassed(rows: readonly QaRow[]): boolean {
  return rows.length > 0 && rows.every((row) => row.status === 'passed');
}
