import { z } from 'zod';

/** Lifecycle of an update (design-v0.1 §5). M3 covers idea → spec_approved and discard. */
export const UpdateState = z.enum([
  'idea',
  'spec_draft',
  'spec_approved',
  'running',
  'agent_done',
  'in_review',
  'qa',
  'ready_to_merge',
  'merged',
  'discarded',
]);
export type UpdateState = z.infer<typeof UpdateState>;

export const Risk = z.enum(['low', 'medium', 'high']);
export type Risk = z.infer<typeof Risk>;

/** Largest spec the server accepts, in characters. */
export const SPEC_MAX_LENGTH = 200_000;

/** A repo an update touches besides its main repo (ADR 0011). */
export const LinkedRepo = z.object({
  repoId: z.number().int(),
  name: z.string(),
  baseBranch: z.string(),
  /** Set when the spec is started, like the main repo's. */
  branch: z.string().nullable(),
  worktreePath: z.string().nullable(),
});
export type LinkedRepo = z.infer<typeof LinkedRepo>;

/** Other repos of the same project that one update can touch. */
export const LINKED_REPOS_MAX = 20;
export const LinkedRepoIds = z.array(z.number().int().positive()).max(LINKED_REPOS_MAX);

export const Update = z.object({
  id: z.number().int(),
  projectId: z.number().int(),
  repoId: z.number().int(),
  repoName: z.string(),
  /** `<prefix>-<number>`, e.g. `VBA-12`. Fixed after creation. */
  key: z.string(),
  title: z.string(),
  /** The idea as the user wrote it. Seeds the spec's Goal section. */
  notes: z.string(),
  state: UpdateState,
  risk: Risk.nullable(),
  /** Set when the spec is started: `factory/<KEY>-<slug>`. */
  branch: z.string().nullable(),
  baseBranch: z.string(),
  worktreePath: z.string().nullable(),
  /** Path of the spec relative to the worktree: `specs/<KEY>.md`. */
  specPath: z.string().nullable(),
  /** The other repos the update touches; empty for a single-repo update. */
  linkedRepos: z.array(LinkedRepo),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Update = z.infer<typeof Update>;

/** What an update shows in the project's list: the update plus figures from the app's logs. */
export const UpdateListItem = Update.extend({
  /** Sum of its runs, an estimate from the CLI. Null when no run reported a cost. */
  costUsdEstimate: z.number().nullable(),
  /** When the app recorded the merge. Null when not merged, or not recorded. */
  mergedAt: z.string().nullable(),
  /** What an agent is doing on it now: the kind of its active run. */
  activeRun: z.enum(['spec', 'implement', 'fix', 'qa_gen']).nullable(),
});
export type UpdateListItem = z.infer<typeof UpdateListItem>;

export const CreateUpdateRequest = z.object({
  title: z.string().trim().min(1).max(120),
  /** The main repo: the spec and the agent's session live in it. */
  repoId: z.number().int().positive(),
  notes: z.string().max(10_000).optional(),
  linkedRepoIds: LinkedRepoIds.optional(),
});
export type CreateUpdateRequest = z.infer<typeof CreateUpdateRequest>;

export const PatchUpdateRequest = z
  .object({
    title: z.string().trim().min(1).max(120),
    notes: z.string().max(10_000),
    risk: Risk.nullable(),
    /** Only while the update is an idea. */
    linkedRepoIds: LinkedRepoIds,
  })
  .partial();
export type PatchUpdateRequest = z.infer<typeof PatchUpdateRequest>;

export const Spec = z.object({
  content: z.string(),
  /** sha256 of the content as stored on disk, hex. */
  hash: z.string(),
  /** True when this exact content is the approved one. */
  approved: z.boolean(),
  /** The agent's last finished draft, while the spec is a draft. Null without one. */
  agentDraft: z.object({ questions: z.string().nullable() }).nullable(),
});
export type Spec = z.infer<typeof Spec>;

export const SaveSpecRequest = z.object({
  content: z.string().max(SPEC_MAX_LENGTH),
});
export type SaveSpecRequest = z.infer<typeof SaveSpecRequest>;

/** The user approves the content they saw, identified by its hash. */
export const ApproveSpecRequest = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ApproveSpecRequest = z.infer<typeof ApproveSpecRequest>;
