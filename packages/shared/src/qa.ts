import { z } from 'zod';
import { Run } from './runs';
import { Risk, Update } from './updates';

/** Where a QA item comes from: an acceptance criterion, a risky area of the diff, or the user. */
export const QaSource = z.enum(['criterion', 'diff', 'user']);
export type QaSource = z.infer<typeof QaSource>;

export const QaStatus = z.enum(['pending', 'passed', 'failed']);
export type QaStatus = z.infer<typeof QaStatus>;

const Title = z.string().trim().min(1).max(300);
const Steps = z.array(z.string().trim().min(1).max(1000)).max(30);
const Expected = z.string().trim().max(2000);
const Note = z.string().trim().max(5000);

/** One manual check of the QA checklist (design-v0.1 §7). */
export const QaItem = z.object({
  id: z.number().int(),
  title: z.string(),
  steps: z.array(z.string()),
  expected: z.string(),
  source: QaSource,
  risk: Risk,
  status: QaStatus,
  note: z.string(),
});
export type QaItem = z.infer<typeof QaItem>;

/**
 * The checklist of an update. `generating` is true while a `qa_gen` run writes it.
 * `current` is false when the code changed after the checklist was checked: the statuses
 * shown are from the earlier code and go back to pending when the code is approved again.
 * `problem` says why the agent's last attempt wrote no checklist, while there are no items.
 */
export const QaChecklist = z.object({
  items: z.array(QaItem),
  generating: z.boolean(),
  current: z.boolean(),
  problem: z.string().nullable(),
});
export type QaChecklist = z.infer<typeof QaChecklist>;

/** What the `qa_gen` agent answers, through `--json-schema` and again checked here. */
export const QaGenItem = z.object({
  title: Title,
  steps: Steps.min(1),
  expected: Expected.min(1),
  source: z.enum(['criterion', 'diff']),
  risk: Risk,
});
export const QaGenOutput = z.object({ items: z.array(QaGenItem).max(40) });
export type QaGenOutput = z.infer<typeof QaGenOutput>;

/** A new item written by the user, or an edit of an item's text. */
export const QaItemInput = z.object({
  title: Title,
  steps: Steps,
  expected: Expected,
  risk: Risk,
});
export type QaItemInput = z.infer<typeof QaItemInput>;

/** Pass or fail an item, or set it back to pending. A failure needs a note for the agent. */
export const QaResultRequest = z
  .object({ status: QaStatus, note: Note.default('') })
  .refine((r) => r.status !== 'failed' || r.note !== '', {
    message: 'Say what failed: the note is sent to the agent.',
    path: ['note'],
  });
export type QaResultRequest = z.input<typeof QaResultRequest>;

/** Response of the checklist edits: the checklist and the update, whose state may have moved. */
export const QaState = z.object({ checklist: QaChecklist, update: Update });
export type QaState = z.infer<typeof QaState>;

/** Response of the actions that start a run from QA: generating the checklist, or sending failures. */
export const QaRunResponse = z.object({ run: Run, update: Update });
export type QaRunResponse = z.infer<typeof QaRunResponse>;
