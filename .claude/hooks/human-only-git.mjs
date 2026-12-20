// PreToolUse hook (ADR 0004). On an update's branch (`factory/*`) it blocks the actions that
// belong to the human: push, merge, history rewrites, branch deletion, and recursive deletes
// outside the worktree. Other branches are the user's own sessions, where they may ask for them.
// It reads the command as text, so it backs up the permission rules; it is not a sandbox.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// `git`, then any global options (`-C <dir>`, `-c <k=v>`, `--no-pager`), then the subcommand.
const GIT = String.raw`\bgit(?:\.exe)?["']?(?:\s+(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|--?[\w-]+(?:=\S+)?))*\s+`;
// A command ends at a separator or a new line.
const REST = String.raw`[^\n;|&]*`;

const RULES = [
  [new RegExp(`${GIT}(?:push|merge|rebase|filter-branch|update-ref)(?![\\w-])`), 'this git action'],
  [new RegExp(`${GIT}reset(?![\\w-])${REST}--hard`), 'git reset --hard'],
  [
    new RegExp(`${GIT}branch(?![\\w-])${REST}\\s(?:-[a-zA-Z]*[dDmMfC]|--delete|--move|--force)`),
    'deleting, moving or forcing a branch',
  ],
  [/\bgh(?:\.exe)?\s+pr\s+merge\b/, 'merging a pull request'],
];

const DELETE = /\b(?:rm|rmdir|rd|del|ri|Remove-Item)\b([^\n;|&]*)/gi;
const RECURSIVE = /\s(?:-[a-z]*r[a-z]*|--recursive|\/s)(?=\s|$)/i;
// Absolute, home, variable or parent paths: they may point outside the worktree.
const OUTSIDE = /(?:^|[\s"'=])(?:\/(?!s\b|q\b)|~|\$|%|[a-z]:)|\.\./i;

/** What the command does that only the user may do, or null. */
export function humanOnlyAction(command) {
  for (const [pattern, what] of RULES) if (pattern.test(command)) return what;
  for (const [, args] of command.matchAll(DELETE)) {
    if (RECURSIVE.test(args) && OUTSIDE.test(args)) return 'a recursive delete by absolute path';
  }
  return null;
}

async function main() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  const input = JSON.parse(text);
  const cwd = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
  const branch = execFileSync('git', ['branch', '--show-current'], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  if (!branch.startsWith('factory/')) return;
  const what = humanOnlyAction(String(input.tool_input?.command ?? ''));
  if (what === null) return;
  console.error(
    `Blocked: ${what} is for the user, from the app (ADR 0004). Do not work around it. If this is a false match (for example, text in a commit message), reword the command. For deletes, use a relative path inside the worktree.`,
  );
  process.exitCode = 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // A failing guard blocks: exit code 1 would let the command run.
  await main().catch((error) => {
    console.error(`human-only-git hook failed: ${error.message}`);
    process.exitCode = 2;
  });
}
