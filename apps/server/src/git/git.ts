import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
    /** What git printed before failing; some commands (merge-tree) report there. */
    readonly stdout = '',
    readonly exitCode: number | null = null,
  ) {
    super(message);
  }
}

const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };

/**
 * Runs git with an argument array (never a shell string) inside `cwd`.
 * Optional locks are off so background status checks never block the user's own git commands.
 */
export async function runGit(
  cwd: string,
  args: readonly string[],
  { timeoutMs = 15_000 }: { timeoutMs?: number } = {},
): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, ...GIT_ENV },
    });
    return stdout;
  } catch (error) {
    const { stderr, stdout, code } = error as {
      stderr?: unknown;
      stdout?: unknown;
      code?: unknown;
    };
    throw new GitError(
      `git ${args[0] ?? ''} failed`,
      typeof stderr === 'string' ? stderr : '',
      typeof stdout === 'string' ? stdout : '',
      typeof code === 'number' ? code : null,
    );
  }
}

/** Like `runGit`, for file contents: returns raw bytes. */
export async function runGitBuffer(cwd: string, args: readonly string[]): Promise<Buffer> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
      timeout: 15_000,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      encoding: 'buffer',
      env: { ...process.env, ...GIT_ENV },
    });
    return stdout;
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    throw new GitError(
      `git ${args[0] ?? ''} failed`,
      Buffer.isBuffer(stderr) ? stderr.toString('utf8') : '',
    );
  }
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** True when `path` (canonical) is the top folder of a git working tree. */
export async function isRepoRoot(path: string): Promise<boolean> {
  try {
    const top = (await runGit(path, ['rev-parse', '--show-toplevel'])).trim();
    return samePath(realpathSync.native(resolve(top)), path);
  } catch {
    return false;
  }
}

export async function branchExists(repo: string, branch: string): Promise<boolean> {
  if (branch.startsWith('-')) return false;
  try {
    await runGit(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

/** The remote's default branch if known, else the current branch, else `main`. */
export async function detectBaseBranch(repo: string): Promise<string> {
  try {
    const ref = (
      await runGit(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
    ).trim();
    if (ref.startsWith('origin/')) return ref.slice('origin/'.length);
  } catch {
    // No remote HEAD: fall through.
  }
  try {
    const current = (await runGit(repo, ['branch', '--show-current'])).trim();
    if (current.length > 0) return current;
  } catch {
    // Unborn or detached HEAD: fall through.
  }
  return 'main';
}

export interface ParsedStatus {
  branch: string | null;
  headSha: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
}

/** Parses `git status --porcelain=v2 --branch` output. */
export function parseStatusV2(output: string): ParsedStatus {
  const status: ParsedStatus = {
    branch: null,
    headSha: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    staged: 0,
    unstaged: 0,
    untracked: 0,
    conflicted: 0,
  };

  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('# branch.oid ')) {
      const oid = line.slice('# branch.oid '.length);
      status.headSha = oid === '(initial)' ? null : oid;
    } else if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length);
      status.branch = head === '(detached)' ? null : head;
    } else if (line.startsWith('# branch.upstream ')) {
      status.upstream = line.slice('# branch.upstream '.length);
    } else if (line.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
      if (match) {
        status.ahead = Number(match[1]);
        status.behind = Number(match[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const xy = line.slice(2, 4);
      if (xy[0] !== '.') status.staged += 1;
      if (xy[1] !== '.') status.unstaged += 1;
    } else if (line.startsWith('u ')) {
      status.conflicted += 1;
    } else if (line.startsWith('? ')) {
      status.untracked += 1;
    }
  }
  return status;
}

export async function getStatus(repo: string): Promise<ParsedStatus> {
  const output = await runGit(repo, [
    'status',
    '--porcelain=v2',
    '--branch',
    '--untracked-files=normal',
  ]);
  return parseStatusV2(output);
}

/** First non-empty line of git's stderr, for error messages shown to the user. */
export function gitErrorLine(error: unknown): string {
  if (error instanceof GitError) {
    const line = error.stderr
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    return line ?? error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Creates `branch` from `base` and checks it out in a new worktree at `path`.
 * Checkout of a large repo can be slow, so the timeout is longer than for status.
 */
export async function addWorktree(
  repo: string,
  path: string,
  branch: string,
  base: string,
): Promise<void> {
  await runGit(repo, ['worktree', 'add', '-b', branch, path, `refs/heads/${base}`], {
    timeoutMs: 120_000,
  });
}

/** The repo's linked worktree at `path`, as git lists it. Null when there is none. */
async function linkedWorktree(
  repo: string,
  path: string,
): Promise<{ listed: string; locked: boolean } | null> {
  const output = await runGit(repo, ['worktree', 'list', '--porcelain']);
  const folder = realpathSync.native(path);
  // The first entry is the repo itself: never a candidate for removal.
  for (const block of output.split(/\r?\n\r?\n/).slice(1)) {
    const lines = block.split(/\r?\n/);
    const listed = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    if (listed === undefined) continue;
    try {
      if (realpathSync.native(listed) !== folder) continue;
    } catch {
      continue; // The folder is gone.
    }
    return { listed, locked: lines.some((l) => /^locked\b/.test(l)) };
  }
  return null;
}

/**
 * Removes the worktree folder and its git bookkeeping. The branch is kept.
 * Uncommitted files in the worktree are lost: callers confirm that with the user first.
 *
 * The folder is deleted here, not by git: on Windows `git worktree remove` follows junctions
 * and deletes what they point to, also outside the worktree (checked with git 2.49). npm links
 * workspaces with junctions. Node removes the link and leaves its target alone.
 */
export async function removeWorktree(repo: string, path: string): Promise<void> {
  const worktree = await linkedWorktree(repo, path);
  if (worktree === null) throw new Error(`Not a worktree of this repo: ${path}`);
  if (worktree.locked) throw new Error(`The worktree is locked: ${path}`);
  await rm(realpathSync.native(path), {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
  await runGit(repo, ['worktree', 'remove', '--force', worktree.listed]);
}
