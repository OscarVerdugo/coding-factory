// Stop hook: the agent cannot finish while the repo's checks fail. Exit code 2 blocks the stop
// and sends stderr to the agent. Skipped in plan mode (read-only `spec` and `qa_gen` runs) and
// when the files are the ones that passed last time, or differ from `master` only in markdown.
// Claude Code itself lets the agent stop after several blocks in a row.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const cwd = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const TAIL_LINES = 60;

function git(args, env = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
}

const gitPath = (name) => resolve(cwd, git(['rev-parse', '--git-path', name]));

/** Git tree of the files as they are now, untracked ones included. The real index is not touched. */
function currentTree() {
  const index = gitPath('index');
  const copy = `${index}.quality-gate-${process.pid}`;
  try {
    if (existsSync(index)) copyFileSync(index, copy);
    git(['add', '--all'], { GIT_INDEX_FILE: copy });
    return git(['write-tree'], { GIT_INDEX_FILE: copy });
  } finally {
    rmSync(copy, { force: true });
  }
}

/** True when no file other than markdown differs between `base` and `tree`. */
function sameCode(base, tree) {
  try {
    const changed = git(['diff', '--name-only', '--no-renames', base, tree]);
    return changed.split('\n').every((file) => file === '' || file.endsWith('.md'));
  } catch {
    return false; // Unknown base: check everything.
  }
}

/** Runs an npm script. `script` is one of the constants below, never outside input. */
function check(script) {
  return new Promise((done) => {
    // npm is a .cmd file on Windows, which Node only starts through a shell.
    const child = spawn(`npm run --silent ${script}`, { cwd, shell: true, windowsHide: true });
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    child.on('error', (error) => done({ script, ok: false, output: error.message }));
    child.on('close', (code) => done({ script, ok: code === 0, output }));
  });
}

function block(message) {
  console.error(message);
  process.exit(2);
}

let text = '';
for await (const chunk of process.stdin) text += chunk;
const input = JSON.parse(text);
if (input.permission_mode === 'plan') process.exit(0);

let tree = null;
try {
  tree = currentTree();
} catch {
  // Git could not write the tree (a locked file, for example): check everything.
}
const passedFile = gitPath('quality-gate-passed');
const passed = existsSync(passedFile) ? readFileSync(passedFile, 'utf8').trim() : null;
if (tree !== null && [passed, 'master'].some((base) => base !== null && sameCode(base, tree))) {
  process.exit(0);
}

if (!existsSync(join(cwd, 'node_modules'))) {
  block('Dependencies are not installed here. Run `npm ci`, then finish again.');
}

// The quick checks together; the tests alone, so they do not compete for the CPU.
const results = await Promise.all(['typecheck', 'lint', 'format:check'].map(check));
results.push(await check('test'));
const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  block(
    [
      'Checks failed. Fix the code before you finish (not the tests, unless the spec changes the behavior):',
      ...failed.map(
        ({ script, output }) =>
          `\n$ npm run ${script}\n${output.trimEnd().split('\n').slice(-TAIL_LINES).join('\n')}`,
      ),
    ].join('\n'),
  );
}
if (tree !== null) writeFileSync(passedFile, `${tree}\n`);
