import { mkdirSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listFolders, MAX_ENTRIES } from '../src/fs/browser';
import { isInside, resolveInsideRoots } from '../src/fs/paths';
import {
  branchExists,
  detectBaseBranch,
  getStatus,
  isRepoRoot,
  parseStatusV2,
} from '../src/git/git';
import { HttpError } from '../src/http/errors';
import { cleanupTemp, git, makeRepo, tempDir } from './helpers';

afterEach(cleanupTemp);

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof HttpError ? error.code : 'other';
  }
  return undefined;
}

describe('path guard', () => {
  it('accepts the root itself and folders below it', () => {
    const root = join(sep, 'work', 'projects');
    expect(isInside(root, root)).toBe(true);
    expect(isInside(join(root, 'a', 'b'), root)).toBe(true);
  });

  it('rejects parents, siblings with the same prefix, and folders named like ".."', () => {
    const root = join(sep, 'work', 'projects');
    expect(isInside(join(sep, 'work'), root)).toBe(false);
    expect(isInside(join(sep, 'work', 'projects2'), root)).toBe(false);
    expect(isInside(join(root, '..', 'other'), root)).toBe(false);
    expect(isInside(join(root, '..foo'), root)).toBe(true);
  });

  it('resolves existing paths inside the roots and refuses the rest', () => {
    const root = tempDir();
    const outside = tempDir();
    mkdirSync(join(root, 'repo'));
    expect(resolveInsideRoots(join(root, 'repo'), [root])).toBe(join(root, 'repo'));
    expect(errorCode(() => resolveInsideRoots(join(root, 'repo', '..', '..'), [root]))).toBe(
      'forbidden',
    );
    expect(errorCode(() => resolveInsideRoots(outside, [root]))).toBe('forbidden');
    expect(errorCode(() => resolveInsideRoots(join(root, 'missing'), [root]))).toBe('not_found');
    expect(errorCode(() => resolveInsideRoots('relative/path', [root]))).toBe('bad_request');
  });
});

describe('folder browser', () => {
  it('lists the allowed roots when no path is given', () => {
    const root = tempDir();
    const result = listFolders(undefined, [root, join(root, 'does-not-exist')]);
    expect(result.path).toBeNull();
    expect(result.entries.map((e) => e.path)).toEqual([root]);
  });

  it('lists only visible folders, marks git repos and stops at the root', () => {
    const root = tempDir();
    makeRepo(root, 'api');
    mkdirSync(join(root, 'notes'));
    mkdirSync(join(root, '.hidden'));
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'file.txt'), 'x');

    const top = listFolders(root, [root]);
    expect(top.parent).toBeNull();
    expect(top.entries).toEqual([
      { name: 'api', path: join(root, 'api'), isGitRepo: true },
      { name: 'notes', path: join(root, 'notes'), isGitRepo: false },
    ]);

    const inner = listFolders(join(root, 'api'), [root]);
    expect(inner.isGitRepo).toBe(true);
    expect(inner.parent).toBe(root);
  });

  it('truncates very large folders', () => {
    const root = tempDir();
    for (let i = 0; i <= MAX_ENTRIES; i += 1) mkdirSync(join(root, `d${i}`));
    const result = listFolders(root, [root]);
    expect(result.entries).toHaveLength(MAX_ENTRIES);
    expect(result.truncated).toBe(true);
  });
});

describe('git', () => {
  it('parses porcelain v2 status', () => {
    const output = [
      '# branch.oid 1234567890abcdef',
      '# branch.head feature/x',
      '# branch.upstream origin/feature/x',
      '# branch.ab +2 -1',
      '1 M. N... 100644 100644 100644 aaa bbb staged.ts',
      '1 .M N... 100644 100644 100644 aaa bbb unstaged.ts',
      '1 MM N... 100644 100644 100644 aaa bbb both.ts',
      '2 R. N... 100644 100644 100644 aaa bbb R100 new.ts\told.ts',
      'u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.ts',
      '? untracked.ts',
      '',
    ].join('\n');
    expect(parseStatusV2(output)).toEqual({
      branch: 'feature/x',
      headSha: '1234567890abcdef',
      upstream: 'origin/feature/x',
      ahead: 2,
      behind: 1,
      staged: 3,
      unstaged: 2,
      untracked: 1,
      conflicted: 1,
    });
  });

  it('handles detached HEAD and repos without commits', () => {
    expect(parseStatusV2('# branch.oid (initial)\n# branch.head (detached)\n')).toMatchObject({
      branch: null,
      headSha: null,
      upstream: null,
    });
  });

  it('reads a real repo: root detection, base branch, status', async () => {
    const root = tempDir();
    const repo = makeRepo(root, 'web', 'develop');
    mkdirSync(join(repo, 'src'));

    expect(await isRepoRoot(repo)).toBe(true);
    expect(await isRepoRoot(join(repo, 'src'))).toBe(false);
    expect(await isRepoRoot(root)).toBe(false);
    expect(await detectBaseBranch(repo)).toBe('develop');
    expect(await branchExists(repo, 'develop')).toBe(true);
    expect(await branchExists(repo, 'nope')).toBe(false);
    expect(await branchExists(repo, '--help')).toBe(false);

    writeFileSync(join(repo, 'README.md'), '# changed\n');
    writeFileSync(join(repo, 'new.txt'), 'new\n');
    git(repo, ['add', 'new.txt']);
    writeFileSync(join(repo, 'loose.txt'), 'loose\n');
    expect(await getStatus(repo)).toMatchObject({
      branch: 'develop',
      staged: 1,
      unstaged: 1,
      untracked: 1,
      conflicted: 0,
    });
  });
});
