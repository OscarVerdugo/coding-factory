import {
  DIFF_FILE_MAX_BYTES,
  type BaseCheckout,
  type BranchCommit,
  type DiffFile,
  type DiffFileContent,
  type DiffFileStatus,
} from '@factory/shared';
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { GitError, gitErrorLine, runGit, runGitBuffer } from './git';

/**
 * Git operations on one update: its diff, commits, push and merge (design-v0.1 §6).
 * Every call uses argument arrays; branch names come from the database, never from a request.
 */

const ref = (branch: string) => `refs/heads/${branch}`;

/** Commit between the base branch and the worktree's HEAD that the diff starts from. */
export async function mergeBase(worktree: string, baseBranch: string): Promise<string> {
  return (await runGit(worktree, ['merge-base', ref(baseBranch), 'HEAD'])).trim();
}

export async function revParse(cwd: string, rev: string): Promise<string> {
  return (await runGit(cwd, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])).trim();
}

/**
 * The tree of `HEAD`: the committed code, whatever commits led to it. QA results are bound
 * to it (design-v0.1 §7), so a rebase that keeps the code keeps QA, and any change resets it.
 */
export async function headTree(cwd: string): Promise<string> {
  return (await runGit(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{tree}'])).trim();
}

/** Commits in `range` (e.g. `a..b`), newest first. */
export async function listCommits(cwd: string, range: string): Promise<BranchCommit[]> {
  const output = await runGit(cwd, ['log', '--format=%H%x09%s', range, '--']);
  return output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const tab = line.indexOf('\t');
      return { sha: line.slice(0, tab), subject: line.slice(tab + 1) };
    });
}

/** The merge commit of `baseBranch` that merged the current tip of `branch`, or null. */
export async function findMergeCommit(
  repo: string,
  baseBranch: string,
  branch: string,
): Promise<string | null> {
  const tip = await revParse(repo, ref(branch));
  const range = `${tip}..${ref(baseBranch)}`;
  const output = await runGit(repo, ['log', '--merges', '--format=%H %P', range, '--']);
  for (const line of output.split('\n')) {
    const [sha, , merged] = line.trim().split(' ');
    if (sha !== undefined && merged === tip) return sha;
  }
  return null;
}

export async function countCommits(cwd: string, range: string): Promise<number> {
  return Number((await runGit(cwd, ['rev-list', '--count', range, '--'])).trim());
}

const STATUS: Record<string, DiffFileStatus> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  T: 'modified',
  C: 'added',
};

/** Paths with uncommitted changes in the worktree, untracked files included. */
export async function uncommittedPaths(worktree: string): Promise<Set<string>> {
  const output = await runGit(worktree, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
  ]);
  const paths = new Set<string>();
  const tokens = output.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]!;
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    paths.add(entry.slice(3));
    // Renames and copies carry the old path as the next token.
    if (xy[0] === 'R' || xy[0] === 'C') i += 1;
  }
  return paths;
}

const isBinary = (bytes: Buffer) => bytes.subarray(0, 8000).includes(0);
const countLines = (text: string) =>
  text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/**
 * Files changed from the merge base to the worktree: committed, staged, unstaged and
 * untracked. Read-only: the index is not touched.
 */
export async function diffFiles(worktree: string, base: string): Promise<DiffFile[]> {
  const [nameStatus, numstat, untracked, uncommitted] = await Promise.all([
    runGit(worktree, ['diff', '--name-status', '-z', '-M', base, '--']),
    runGit(worktree, ['diff', '--numstat', '-z', '-M', base, '--']),
    runGit(worktree, ['ls-files', '--others', '--exclude-standard', '-z']),
    uncommittedPaths(worktree),
  ]);

  const files = new Map<string, DiffFile>();
  const ns = nameStatus.split('\0');
  for (let i = 0; i < ns.length; i++) {
    const code = ns[i]!;
    if (code === '') continue;
    const kind = code[0]!;
    let oldPath: string | null = null;
    let path: string;
    if (kind === 'R' || kind === 'C') {
      oldPath = ns[++i]!;
      path = ns[++i]!;
    } else {
      path = ns[++i]!;
    }
    files.set(path, {
      path,
      oldPath: kind === 'R' ? oldPath : null,
      status: STATUS[kind] ?? 'modified',
      uncommitted: uncommitted.has(path) || (oldPath !== null && uncommitted.has(oldPath)),
      binary: false,
      additions: 0,
      deletions: 0,
    });
  }

  // numstat -z: "add\tdel\tpath\0", or "add\tdel\t\0old\0new\0" for renames.
  const nm = numstat.split('\0');
  for (let i = 0; i < nm.length; i++) {
    const head = nm[i]!;
    if (head === '') continue;
    const [add, del, inline] = head.split('\t') as [string, string, string];
    let path = inline;
    if (inline === '') {
      i += 1;
      path = nm[++i]!;
    }
    const file = files.get(path);
    if (!file) continue;
    if (add === '-') {
      file.binary = true;
      file.additions = null;
      file.deletions = null;
    } else {
      file.additions = Number(add);
      file.deletions = Number(del);
    }
  }

  for (const path of untracked.split('\0')) {
    if (path === '' || files.has(path)) continue;
    const full = insideWorktree(worktree, path);
    const size = (await stat(full)).size;
    let binary = false;
    let additions: number | null = null;
    if (size <= DIFF_FILE_MAX_BYTES) {
      const bytes = await readFile(full);
      binary = isBinary(bytes);
      additions = binary ? null : countLines(bytes.toString('utf8'));
    }
    files.set(path, {
      path,
      oldPath: null,
      status: 'added',
      uncommitted: true,
      binary,
      additions,
      deletions: binary ? null : 0,
    });
  }

  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** Resolves a repo-relative path inside the worktree, refusing anything that leaves it. */
export function insideWorktree(worktree: string, path: string): string {
  const full = resolve(worktree, path);
  const rel = relative(resolve(worktree), full);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path outside the worktree: ${path}`);
  }
  return full;
}

/** Both sides of one changed file. `file` must come from `diffFiles`, not from a request. */
export async function fileContent(
  worktree: string,
  base: string,
  file: DiffFile,
): Promise<DiffFileContent> {
  const result: DiffFileContent = {
    path: file.path,
    oldContent: null,
    newContent: null,
    binary: file.binary,
    tooLarge: false,
  };
  if (file.binary) return result;

  if (file.status !== 'added') {
    const spec = `${base}:${file.oldPath ?? file.path}`;
    const size = Number((await runGit(worktree, ['cat-file', '-s', spec])).trim());
    if (size > DIFF_FILE_MAX_BYTES) return { ...result, tooLarge: true };
    const bytes = await runGitBuffer(worktree, ['cat-file', 'blob', spec]);
    if (isBinary(bytes)) return { ...result, binary: true };
    result.oldContent = bytes.toString('utf8');
  }
  if (file.status !== 'deleted') {
    const full = insideWorktree(worktree, file.path);
    if ((await stat(full)).size > DIFF_FILE_MAX_BYTES)
      return { ...result, tooLarge: true, oldContent: null };
    const bytes = await readFile(full);
    if (isBinary(bytes)) return { ...result, binary: true, oldContent: null };
    result.newContent = bytes.toString('utf8');
  }
  return result;
}

/** Stages every change in the worktree and commits it with the user's git identity. */
export async function commitAll(worktree: string, message: string): Promise<string> {
  await runGit(worktree, ['add', '--all']);
  await runGit(worktree, ['commit', '--quiet', '--message', message]);
  return revParse(worktree, 'HEAD');
}

/** `origin` when the repo has it, else its first remote. */
export async function pickRemote(repo: string): Promise<{ name: string; url: string } | null> {
  const names = (await runGit(repo, ['remote']))
    .split('\n')
    .map((n) => n.trim())
    .filter((n) => n !== '');
  const name = names.includes('origin') ? 'origin' : names[0];
  if (name === undefined) return null;
  const url = (await runGit(repo, ['remote', 'get-url', name])).trim();
  return { name, url };
}

/** The remote-tracking ref for `branch`, if the repo knows it. */
export async function remoteRef(
  repo: string,
  remote: string,
  branch: string,
): Promise<string | null> {
  const name = `refs/remotes/${remote}/${branch}`;
  try {
    await runGit(repo, ['rev-parse', '--verify', '--quiet', name]);
    return name;
  } catch {
    return null;
  }
}

/** Never forced: a rejected push is reported, not retried. */
export async function push(repo: string, remote: string, branch: string): Promise<void> {
  await runGit(repo, ['push', '--set-upstream', remote, `${ref(branch)}:${ref(branch)}`], {
    timeoutMs: 120_000,
  });
}

/** The folder where `branch` is checked out (main checkout or any worktree), if any. */
export async function checkoutOf(repo: string, branch: string): Promise<string | null> {
  const output = await runGit(repo, ['worktree', 'list', '--porcelain']);
  let current: string | null = null;
  for (const line of output.split('\n')) {
    if (line.startsWith('worktree ')) current = line.slice('worktree '.length).trim();
    else if (line.trim() === `branch ${ref(branch)}` && current !== null) return resolve(current);
  }
  return null;
}

/** Tracked changes in a checkout. Untracked files do not count: git refuses on its own if a merge would overwrite them. */
export async function hasTrackedChanges(path: string): Promise<boolean> {
  const output = await runGit(path, ['status', '--porcelain=v1', '--untracked-files=no']);
  return output.trim() !== '';
}

export async function baseCheckout(repo: string, baseBranch: string): Promise<BaseCheckout> {
  const path = await checkoutOf(repo, baseBranch);
  return { path, dirty: path === null ? false : await hasTrackedChanges(path) };
}

export class MergeConflictError extends Error {
  constructor(readonly files: string[]) {
    super(`The merge has conflicts in: ${files.join(', ')}`);
  }
}

export class MergeRefusedError extends Error {}

/**
 * Merges `branch` into `baseBranch` with a merge commit (`--no-ff`), the way Oscar chose
 * on 2026-12-17:
 * - base checked out in a clean folder: `git merge` there;
 * - base checked out in a folder with changes: refused;
 * - base checked out nowhere: merge without a working tree (merge-tree, commit-tree,
 *   update-ref that only moves the branch if nobody moved it meanwhile).
 * Conflicts are never resolved: nothing changes and the files are reported.
 */
export async function mergeIntoBase(
  repo: string,
  baseBranch: string,
  branch: string,
  message: string,
): Promise<{ sha: string; checkout: string | null }> {
  const checkout = await checkoutOf(repo, baseBranch);
  if (checkout !== null) {
    if (await hasTrackedChanges(checkout)) {
      throw new MergeRefusedError(
        `${checkout} has uncommitted changes on ${baseBranch}. Commit or stash them, then merge again.`,
      );
    }
    try {
      await runGit(checkout, ['merge', '--no-ff', '--no-edit', '--message', message, ref(branch)], {
        timeoutMs: 120_000,
      });
    } catch (error) {
      const conflicted = (
        await runGit(checkout, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')
      )
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l !== '');
      await runGit(checkout, ['merge', '--abort']).catch(() => undefined);
      if (conflicted.length > 0) throw new MergeConflictError(conflicted);
      throw new MergeRefusedError(`git merge failed: ${gitErrorLine(error)}`);
    }
    return { sha: await revParse(checkout, 'HEAD'), checkout };
  }

  const baseSha = await revParse(repo, ref(baseBranch));
  const branchSha = await revParse(repo, ref(branch));
  const tree = await mergeTree(repo, baseSha, branchSha);
  const sha = (
    await runGit(repo, ['commit-tree', tree, '-p', baseSha, '-p', branchSha, '-m', message])
  ).trim();
  // The old value makes git refuse if the base branch moved since it was read.
  await runGit(repo, ['update-ref', '-m', 'coding-factory: merge', ref(baseBranch), sha, baseSha]);
  return { sha, checkout: null };
}

/** The tree of merging two commits, written without a working tree. Conflicts throw. */
async function mergeTree(repo: string, baseSha: string, branchSha: string): Promise<string> {
  try {
    const tree = (
      await runGit(repo, [
        'merge-tree',
        '--write-tree',
        '--name-only',
        '--no-messages',
        baseSha,
        branchSha,
      ])
    )
      .split('\n')[0]!
      .trim();
    return tree;
  } catch (error) {
    if (error instanceof GitError && error.exitCode === 1) {
      const files = error.stdout
        .split('\n')
        .slice(1)
        .map((l) => l.trim())
        .filter((l) => l !== '');
      throw new MergeConflictError(files);
    }
    throw error;
  }
}

/**
 * Checks that `branch` would merge into `baseBranch` now, without changing anything: the
 * base checkout, if any, has no changes, and the merge has no conflicts. Throws
 * `MergeRefusedError` or `MergeConflictError` like `mergeIntoBase`.
 */
export async function canMerge(repo: string, baseBranch: string, branch: string): Promise<void> {
  const checkout = await checkoutOf(repo, baseBranch);
  if (checkout !== null && (await hasTrackedChanges(checkout))) {
    throw new MergeRefusedError(
      `${checkout} has uncommitted changes on ${baseBranch}. Commit or stash them, then merge again.`,
    );
  }
  const baseSha = await revParse(repo, ref(baseBranch));
  const branchSha = await revParse(repo, ref(branch));
  await mergeTree(repo, baseSha, branchSha);
}
