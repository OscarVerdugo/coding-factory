import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addWorktree, removeWorktree } from '../src/git/git';
import { GIT_TIMEOUT_MS } from './flow';
import { cleanupTemp, git, makeRepo, tempDir } from './helpers';

afterEach(cleanupTemp);

function setup() {
  const dir = tempDir();
  const repo = makeRepo(dir, 'repo');
  mkdirSync(join(repo, 'apps', 'web'), { recursive: true });
  writeFileSync(join(repo, 'apps', 'web', 'index.ts'), '1\n');
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'app']);
  return { repo, worktree: join(dir, 'worktree') };
}

describe('removeWorktree', { timeout: GIT_TIMEOUT_MS }, () => {
  it('removes a worktree with the workspace links of an npm install', async () => {
    const { repo, worktree } = setup();
    await addWorktree(repo, worktree, 'factory/A-1-x', 'main');
    const scope = join(worktree, 'node_modules', '@app');
    mkdirSync(scope, { recursive: true });
    // npm links workspaces with junctions on Windows. The second link leads out of the
    // worktree: its target must survive.
    symlinkSync(join(worktree, 'apps', 'web'), join(scope, 'web'), 'junction');
    symlinkSync(join(repo, 'apps', 'web'), join(scope, 'outside'), 'junction');

    await removeWorktree(repo, worktree);

    expect(existsSync(worktree)).toBe(false);
    expect(git(repo, ['worktree', 'list', '--porcelain'])).not.toContain('factory/A-1-x');
    expect(readFileSync(join(repo, 'apps', 'web', 'index.ts'), 'utf8')).toBe('1\n');
  });

  it('keeps a locked worktree', async () => {
    const { repo, worktree } = setup();
    await addWorktree(repo, worktree, 'factory/A-1-x', 'main');
    git(repo, ['worktree', 'lock', worktree]);
    await expect(removeWorktree(repo, worktree)).rejects.toThrow();
    expect(existsSync(join(worktree, 'README.md'))).toBe(true);
  });

  it('never deletes the repo itself', async () => {
    const { repo } = setup();
    await expect(removeWorktree(repo, repo)).rejects.toThrow();
    expect(existsSync(join(repo, 'README.md'))).toBe(true);
  });

  it('never deletes a folder that is not a worktree of the repo', async () => {
    const { repo, worktree } = setup();
    mkdirSync(worktree);
    writeFileSync(join(worktree, 'mine.txt'), 'x');
    await expect(removeWorktree(repo, worktree)).rejects.toThrow();
    expect(existsSync(join(worktree, 'mine.txt'))).toBe(true);
  });
});
