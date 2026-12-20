import { z } from 'zod';

/** How a file changed between the merge base and the update's worktree. */
export const DiffFileStatus = z.enum(['added', 'modified', 'deleted', 'renamed']);
export type DiffFileStatus = z.infer<typeof DiffFileStatus>;

/** One changed file of an update (design-v0.1 §6, ADR 0005). */
export const DiffFile = z.object({
  path: z.string(),
  /** The path at the merge base, for renames. */
  oldPath: z.string().nullable(),
  status: DiffFileStatus,
  /** Has changes in the worktree that are not committed yet. */
  uncommitted: z.boolean(),
  binary: z.boolean(),
  /** Null for binary files. */
  additions: z.number().int().nullable(),
  deletions: z.number().int().nullable(),
});
export type DiffFile = z.infer<typeof DiffFile>;

/** A commit of the update's branch that is not on the base branch. */
export const BranchCommit = z.object({
  sha: z.string(),
  subject: z.string(),
});
export type BranchCommit = z.infer<typeof BranchCommit>;

/**
 * `GET /api/updates/:id/diff`: what the update changed, from the merge base with the base
 * branch to the worktree, committed or not.
 */
export const UpdateDiff = z.object({
  /** The repo this diff is about: the main repo or a linked one. */
  repoId: z.number().int(),
  repoName: z.string(),
  baseBranch: z.string(),
  branch: z.string(),
  mergeBase: z.string(),
  head: z.string(),
  files: z.array(DiffFile),
  /** Commits on the branch, newest first. */
  commits: z.array(BranchCommit),
  /** Commits on the base branch since the merge base. */
  behindBase: z.number().int(),
});
export type UpdateDiff = z.infer<typeof UpdateDiff>;

/** Files larger than this show a summary instead of their content. */
export const DIFF_FILE_MAX_BYTES = 1_000_000;

/** `GET /api/updates/:id/diff/file?path=`: both sides of one file, for the merge view. */
export const DiffFileContent = z.object({
  path: z.string(),
  /** Null when the file did not exist at the merge base, or is binary or too large. */
  oldContent: z.string().nullable(),
  /** Null when the file was deleted, or is binary or too large. */
  newContent: z.string().nullable(),
  binary: z.boolean(),
  tooLarge: z.boolean(),
});
export type DiffFileContent = z.infer<typeof DiffFileContent>;

export const CommitRequest = z.object({
  message: z.string().trim().min(1).max(5_000),
});
export type CommitRequest = z.infer<typeof CommitRequest>;

export const RequestChangesRequest = z.object({
  comment: z.string().trim().min(1).max(20_000),
});
export type RequestChangesRequest = z.infer<typeof RequestChangesRequest>;

/** Where the base branch is checked out, as Merge needs it (Oscar's call, 2026-12-17). */
export const BaseCheckout = z.object({
  /** Folder that has the base branch checked out; null when none does. */
  path: z.string().nullable(),
  /** Uncommitted changes in that folder (Merge refuses then). */
  dirty: z.boolean(),
});
export type BaseCheckout = z.infer<typeof BaseCheckout>;

/**
 * `GET /api/updates/:id/git`: what Push and Merge would do, shown in their confirmations
 * (ADR 0004).
 */
export const GitSummary = z.object({
  /** The repo this summary is about: the main repo or a linked one. */
  repoId: z.number().int(),
  repoName: z.string(),
  branch: z.string(),
  baseBranch: z.string(),
  /** `origin` when it exists, else the first remote; null without remotes. */
  remote: z.string().nullable(),
  remoteUrl: z.string().nullable(),
  /** Commits of the branch the remote does not have yet, newest first. */
  unpushed: z.array(BranchCommit),
  /** The remote has the branch. */
  branchOnRemote: z.boolean(),
  /** Commits of the base branch the remote does not have yet (after a merge). */
  baseUnpushed: z.array(BranchCommit),
  /** Commits of the branch not on the base branch, newest first. */
  commits: z.array(BranchCommit),
  baseCheckout: BaseCheckout,
  /** Uncommitted files in the update's worktree. */
  uncommitted: z.number().int(),
  /** Uncommitted files in the worktrees of the update's other repos (ADR 0011). Commit takes them too. */
  otherUncommitted: z.array(
    z.object({ repoId: z.number().int(), repoName: z.string(), files: z.number().int() }),
  ),
  /** The committed code is not the approved one any more: it must be approved again. */
  changedSinceApproval: z.boolean(),
});
export type GitSummary = z.infer<typeof GitSummary>;

export const PushRequest = z.object({
  /** `branch`: the update's branch. `base`: the base branch, after the merge. */
  target: z.enum(['branch', 'base']),
  /** Which repo of the update. Default: the main repo. */
  repoId: z.number().int().positive().optional(),
});
export type PushRequest = z.infer<typeof PushRequest>;

/** Query of the diff and git routes: which repo of the update. Default: the main repo. */
export const RepoQuery = z.object({
  repoId: z.coerce.number().int().positive().optional(),
});
export type RepoQuery = z.infer<typeof RepoQuery>;
