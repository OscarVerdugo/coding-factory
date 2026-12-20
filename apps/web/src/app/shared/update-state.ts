import type { Risk, RunKind, UpdateState } from '@factory/shared';

export type ChipTone = 'neutral' | 'ok' | 'warn' | 'danger' | 'violet';

interface StateInfo {
  label: string;
  /** Color carries state only (DESIGN.md): amber needs the user, violet in flight, green done. */
  tone: ChipTone;
}

export const STATE_INFO: Record<UpdateState, StateInfo> = {
  idea: { label: 'Idea', tone: 'neutral' },
  spec_draft: { label: 'Spec draft', tone: 'warn' },
  spec_approved: { label: 'Spec approved', tone: 'ok' },
  running: { label: 'Running', tone: 'violet' },
  agent_done: { label: 'Agent done', tone: 'violet' },
  in_review: { label: 'In review', tone: 'warn' },
  qa: { label: 'QA', tone: 'warn' },
  ready_to_merge: { label: 'Ready to merge', tone: 'ok' },
  merged: { label: 'Merged', tone: 'neutral' },
  discarded: { label: 'Discarded', tone: 'neutral' },
};

/** The steps of an update, as the project page shows them. */
export const STAGES = ['Spec', 'Code', 'Review', 'QA', 'Merge'] as const;

/** For each state of an open update: its step and what the user does next. */
const NEXT: Partial<Record<UpdateState, { stage: number; action: string }>> = {
  spec_draft: { stage: 0, action: 'Review the spec' },
  spec_approved: { stage: 1, action: 'Run the agent' },
  running: { stage: 1, action: 'Watch the run' },
  agent_done: { stage: 2, action: 'Review the diff' },
  in_review: { stage: 2, action: 'Review the diff' },
  qa: { stage: 3, action: 'Do the manual checks' },
  ready_to_merge: { stage: 4, action: 'Merge' },
};

/** Null for an update with no work in progress: an idea, merged or discarded. */
export function nextStep(
  state: UpdateState,
  activeRun: RunKind | null,
): { stage: number; action: string } | null {
  const next = NEXT[state];
  if (next === undefined) return null;
  if (activeRun === 'spec') return { ...next, action: 'Watch the draft' };
  if (activeRun === 'qa_gen') return { ...next, action: 'Open the checks' };
  return next;
}

export const RISK_LABEL: Record<Risk, string> = { low: 'Low', medium: 'Medium', high: 'High' };

export function chipClass(tone: ChipTone): string {
  return tone === 'neutral' ? 'chip' : `chip chip--${tone}`;
}
