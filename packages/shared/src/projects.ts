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
  /** Runs in a new worktree before the first run that writes code. Null = none. */
  setupCommand: z.string().nullable(),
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

/**
 * Body of `POST /api/projects/:id/repos/scan`: adds every git repo directly inside the
 * folder. Only one level is read, never the whole tree.
 */
export const ScanReposRequest = z.object({
  path: z.string().min(1),
});
export type ScanReposRequest = z.infer<typeof ScanReposRequest>;

export const ScanReposResponse = z.object({
  added: z.array(Repo),
  /** Repos found but not added, with the reason. */
  skipped: z.array(z.object({ path: z.string(), reason: z.string() })),
});
export type ScanReposResponse = z.infer<typeof ScanReposResponse>;

/**
 * Body of `PATCH /api/repos/:id`. Null or only spaces clears the command; anything else
 * must pass `parseSetupCommand`.
 */
export const UpdateRepoRequest = z.object({
  setupCommand: z.string().nullable(),
});
export type UpdateRepoRequest = z.infer<typeof UpdateRepoRequest>;

export const SETUP_COMMAND_MAX_LENGTH = 200;
const SETUP_PROGRAM_PATTERN = /^[A-Za-z0-9._-]+$/;
const SETUP_ARGUMENT_PATTERN = /^[A-Za-z0-9._/:=@+,~-]+$/;

export interface SetupProgram {
  /** A name to look up in PATH. */
  program: string;
  args: string[];
}
export type ParsedSetupCommand = ({ ok: true } & SetupProgram) | { ok: false; message: string };

/**
 * Splits a setup command into a program name and its arguments (ADR 0009). It never goes
 * through a shell, so quotes, variables and operators are refused instead of being passed
 * on as plain text. The program is a name to look up in PATH, not a path.
 */
export function parseSetupCommand(command: string): ParsedSetupCommand {
  const refuse = (message: string): ParsedSetupCommand => ({ ok: false, message });
  if (/[\r\n]/.test(command)) return refuse('The setup command must be a single line.');
  const text = command.replace(/^ +| +$/g, '');
  if (text === '') return refuse('The setup command is empty.');
  if (text.length > SETUP_COMMAND_MAX_LENGTH) {
    return refuse(`The setup command can have up to ${SETUP_COMMAND_MAX_LENGTH} characters.`);
  }
  const [program = '', ...args] = text.split(/ +/);
  if (!SETUP_PROGRAM_PATTERN.test(program)) {
    return refuse(
      `The setup command must start with a program name such as npm. Paths, quotes and variables are not allowed: ${program}`,
    );
  }
  const refused = args.find((arg) => !SETUP_ARGUMENT_PATTERN.test(arg));
  if (refused !== undefined) {
    return refuse(
      `The setup command is one program with plain arguments. Quotes, variables and shell operators are not allowed: ${refused}`,
    );
  }
  return { ok: true, program, args };
}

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
