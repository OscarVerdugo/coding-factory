import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
  ) {
    super(message);
  }
}

/**
 * Runs git with an argument array (never a shell string) inside `cwd`.
 * Optional locks are off so background status checks never block the user's own git commands.
 */
export async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
      timeout: 15_000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    });
    return stdout;
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    throw new GitError(`git ${args[0] ?? ''} failed`, typeof stderr === 'string' ? stderr : '');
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
