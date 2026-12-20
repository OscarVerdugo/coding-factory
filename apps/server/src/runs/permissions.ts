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

/** A `spec` run only reads: plan mode, no edits, read-only git. */
export const SPEC_ALLOWED_TOOLS: readonly string[] = [
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git ls-files:*)',
];

export const SPEC_DISALLOWED_TOOLS: readonly string[] = [
  'Edit',
  'Write',
  'NotebookEdit',
  // Headless plan mode cannot answer this prompt; the answer is the spec itself.
  'ExitPlanMode',
  ...RUN_DISALLOWED_TOOLS,
];

/** A `qa_gen` run reads like a `spec` run; its answer is the structured output. */
export const QA_ALLOWED_TOOLS = SPEC_ALLOWED_TOOLS;
export const QA_DISALLOWED_TOOLS = SPEC_DISALLOWED_TOOLS;
