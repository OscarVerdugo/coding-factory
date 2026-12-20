import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { humanOnlyAction } from './human-only-git.mjs';

const dirs = [];
let repo;

const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd: repo,
    encoding: 'utf8',
  });

function hook(name, input) {
  return spawnSync(process.execPath, [join(import.meta.dirname, name)], {
    cwd: repo,
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
  });
}

/** Scripts that log their name; the ones in `failing` exit with 1. */
function setScripts(failing = []) {
  const scripts = {};
  for (const name of ['typecheck', 'lint', 'format:check', 'test']) {
    scripts[name] = `node check.cjs ${name} ${failing.includes(name) ? 1 : 0}`;
  }
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'x', scripts }));
}

const ran = () => existsSync(join(repo, 'node_modules', 'ran'));

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'factory-hooks-'));
  dirs.push(repo);
  git('init', '-q', '-b', 'master');
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
  writeFileSync(
    join(repo, 'check.cjs'),
    "require('fs').writeFileSync('node_modules/ran', ''); console.log('output of ' + process.argv[2]); process.exit(Number(process.argv[3]));",
  );
  setScripts();
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  mkdirSync(join(repo, 'node_modules'));
});

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test('human-only actions are found', () => {
  for (const command of [
    'git push',
    'npm test && git push origin HEAD',
    'git -C "C:/a b" push --force',
    'git -c a.b=c --no-pager merge master',
    'git.exe rebase master',
    'git reset --hard HEAD~1',
    'git branch -D old',
    'git branch --delete old',
    'gh pr merge 3',
    'rm -rf ../other',
    'rm -fr "C:/Users"',
    'rm -r $HOME/x',
    'Remove-Item -Recurse -Force ~/x',
  ]) {
    assert.notEqual(humanOnlyAction(command), null, command);
  }
});

test('everyday commands are not', () => {
  for (const command of [
    'git status',
    'git merge-base master HEAD',
    'git commit -m "feat: merge button"',
    'git log --merges',
    'git diff master...HEAD',
    'git reset HEAD file.ts',
    'git branch --show-current',
    'rm -rf dist',
    'rm ../one-file.txt',
    'npm run test -- --reporter=dot',
  ]) {
    assert.equal(humanOnlyAction(command), null, command);
  }
});

test('the git hook blocks on factory branches only', () => {
  const push = { tool_name: 'Bash', tool_input: { command: 'git push' } };
  assert.equal(hook('human-only-git.mjs', push).status, 0);
  git('switch', '-q', '-c', 'factory/CF-9-x');
  const blocked = hook('human-only-git.mjs', push);
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /ADR 0004/);
  assert.equal(hook('human-only-git.mjs', { tool_input: { command: 'git status' } }).status, 0);
});

test('the gate skips plan mode, unchanged code and markdown', () => {
  assert.equal(hook('quality-gate.mjs', {}).status, 0);
  writeFileSync(join(repo, 'notes.md'), 'x');
  assert.equal(hook('quality-gate.mjs', {}).status, 0);
  setScripts(['test']);
  assert.equal(hook('quality-gate.mjs', { permission_mode: 'plan' }).status, 0);
  assert.equal(ran(), false);
});

test('the gate blocks with the output of every failed check', () => {
  setScripts(['lint', 'test']);
  const result = hook('quality-gate.mjs', { stop_hook_active: true });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /output of lint/);
  assert.match(result.stderr, /output of test/);
  assert.doesNotMatch(result.stderr, /output of typecheck/);
});

test('the gate asks for npm ci when dependencies are missing', () => {
  rmSync(join(repo, 'node_modules'), { recursive: true });
  writeFileSync(join(repo, 'a.ts'), '1');
  const result = hook('quality-gate.mjs', {});
  assert.equal(result.status, 2);
  assert.match(result.stderr, /npm ci/);
});

test('the gate remembers the code that passed, also after a commit, and keeps the index', () => {
  writeFileSync(join(repo, 'a.ts'), '1');
  assert.equal(hook('quality-gate.mjs', {}).status, 0);
  assert.equal(ran(), true);
  assert.match(git('status', '--porcelain'), /^\?\? a\.ts/);

  rmSync(join(repo, 'node_modules', 'ran'));
  git('switch', '-q', '-c', 'factory/CF-9-x');
  git('add', '-A');
  git('commit', '-q', '-m', 'work');
  assert.equal(hook('quality-gate.mjs', {}).status, 0);
  assert.equal(ran(), false);

  writeFileSync(join(repo, 'a.ts'), '2');
  assert.equal(hook('quality-gate.mjs', {}).status, 0);
  assert.equal(ran(), true);
});
