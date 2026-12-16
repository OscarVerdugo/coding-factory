import { z } from 'zod';

/** Update keys look like `VBA-12`: the project's prefix plus a number. */
export const KEY_PREFIX_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;

export const Project = z.object({
  id: z.number().int(),
  name: z.string(),
  keyPrefix: z.string(),
  repoCount: z.number().int(),
  createdAt: z.string(),
});
export type Project = z.infer<typeof Project>;

export const CreateProjectRequest = z.object({
  name: z.string().trim().min(1).max(80),
  keyPrefix: z
    .string()
    .trim()
    .regex(KEY_PREFIX_PATTERN, '2–10 characters: an uppercase letter, then letters or digits'),
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequest>;

/** Only the name can change: the key prefix is part of every update key. */
export const UpdateProjectRequest = z.object({
  name: z.string().trim().min(1).max(80),
});
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequest>;

export const Repo = z.object({
  id: z.number().int(),
  projectId: z.number().int(),
  name: z.string(),
  path: z.string(),
  baseBranch: z.string(),
  createdAt: z.string(),
});
export type Repo = z.infer<typeof Repo>;

export const ProjectDetail = Project.extend({
  repos: z.array(Repo),
});
export type ProjectDetail = z.infer<typeof ProjectDetail>;

export const AddRepoRequest = z.object({
  path: z.string().min(1),
  /** Defaults to the remote's default branch, or the current branch. */
  baseBranch: z.string().trim().min(1).optional(),
});
export type AddRepoRequest = z.infer<typeof AddRepoRequest>;

/** Snapshot of `git status`, refreshed while a project view is open. */
export const RepoStatus = z.object({
  repoId: z.number().int(),
  /** Null when HEAD is detached. */
  branch: z.string().nullable(),
  headSha: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int(),
  behind: z.number().int(),
  staged: z.number().int(),
  unstaged: z.number().int(),
  untracked: z.number().int(),
  conflicted: z.number().int(),
  clean: z.boolean(),
  checkedAt: z.string(),
});
export type RepoStatus = z.infer<typeof RepoStatus>;
