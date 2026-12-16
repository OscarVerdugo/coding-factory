import type { Risk, UpdateState } from '@factory/shared';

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

export interface Lane {
  id: string;
  label: string;
  states: readonly UpdateState[];
}

/** Board columns, in lifecycle order (design-v0.1 §5). Discarded updates are listed apart. */
export const LANES: readonly Lane[] = [
  { id: 'idea', label: 'Idea', states: ['idea'] },
  { id: 'spec', label: 'Spec', states: ['spec_draft'] },
  { id: 'approved', label: 'Approved', states: ['spec_approved'] },
  { id: 'running', label: 'Running', states: ['running'] },
  { id: 'review', label: 'Review', states: ['agent_done', 'in_review'] },
  { id: 'qa', label: 'QA', states: ['qa'] },
  { id: 'ready', label: 'Ready', states: ['ready_to_merge'] },
  { id: 'merged', label: 'Merged', states: ['merged'] },
];

export const RISK_LABEL: Record<Risk, string> = { low: 'Low', medium: 'Medium', high: 'High' };

export function chipClass(tone: ChipTone): string {
  return tone === 'neutral' ? 'chip' : `chip chip--${tone}`;
}
