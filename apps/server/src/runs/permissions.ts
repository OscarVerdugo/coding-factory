/**
 * Tool rules passed to every agent run until the permission bridge (M5) lets the user
 * approve other commands from the UI. Rule syntax is Claude Code's (`Bash(<prefix>:*)`),
 * checked against `claude` 2.1.351. Anything not allowed here is denied automatically.
 */

/** Commands the agent needs to verify and commit its work on the update's branch. */
export const RUN_ALLOWED_TOOLS: readonly string[] = [
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git ls-files:*)',
  'Bash(git rev-parse:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
  'Bash(npm test:*)',
  'Bash(npm run:*)',
  'Bash(node --test:*)',
];

/**
 * Git actions that belong to the human (ADR 0004), denied even if a repo's own settings
 * allow them. Deny rules win over allow rules. The repo's hooks remain the hard limit.
 */
export const RUN_DISALLOWED_TOOLS: readonly string[] = [
  'Bash(git push:*)',
  'Bash(git merge:*)',
  'Bash(git rebase:*)',
  'Bash(git reset:*)',
  'Bash(git branch:*)',
  'Bash(git checkout:*)',
  'Bash(git switch:*)',
  'Bash(git clean:*)',
  'Bash(git worktree:*)',
  'Bash(git remote:*)',
  'Bash(git tag:*)',
  'Bash(git update-ref:*)',
  'Bash(git filter-branch:*)',
];

/**
 * A `spec` run only reads. It runs in the permission mode of the code runs, because the
 * code is written in the same session and another mode loses its prompt cache (ADR 0010).
 * So these rules keep it read-only, not plan mode.
 */
export const SPEC_ALLOWED_TOOLS: readonly string[] = [
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git ls-files:*)',
];

export const SPEC_DISALLOWED_TOOLS: readonly string[] = [
  // With a path, not the bare name: that would remove the tool and lose the cache too.
  'Edit(//**)',
  'Write(//**)',
  // Scripts could write files, and in "auto" mode the CLI might let them run.
  'Bash(node:*)',
  'Bash(npm:*)',
  'Bash(npx:*)',
  'Bash(python:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
  ...RUN_DISALLOWED_TOOLS,
];

/**
 * A chat works in the user's main checkout, so it has no shell and no subagents: even
 * `git diff --output=file` writes. Denied by name too, whatever a skill or the repo allows.
 */
export const CHAT_DISALLOWED_TOOLS: readonly string[] = [
  'Bash',
  'Edit',
  'Write',
  'NotebookEdit',
  'Agent',
];

/** A `qa_gen` run has its own session, in plan mode; its answer is the structured output. */
export const QA_ALLOWED_TOOLS = SPEC_ALLOWED_TOOLS;
export const QA_DISALLOWED_TOOLS: readonly string[] = ['Edit', 'Write', ...RUN_DISALLOWED_TOOLS];
