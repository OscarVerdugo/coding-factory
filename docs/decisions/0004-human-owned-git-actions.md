# 0004: Push, merge and destructive git actions are human-only

Status: Accepted (2026-12-16)

## Context
Agents commit on their own branches inside worktrees. Pushing, merging, force-pushing, deleting branches and resetting history affect shared state and are hard to undo.

## Decision
- Agent permissions deny `git push`, `git merge` into the base branch, `git reset --hard`, `git branch -D`, `git push --force` and `rm -rf` outside the worktree. Enforced through `.claude/settings.json` permissions and a `PreToolUse` hook, not only through instructions.
- In the UI, push and merge are explicit buttons with a confirmation that shows exactly what will happen (branch, remote, commits).
- Merge is disabled while the update's manual QA checklist is incomplete or the diff has changed since QA.
- The server never force-pushes and never deletes a branch that is not merged. Discarding an update keeps its branch until the user deletes it on purpose.

## Consequences
- One more click per update. That click is the human review point the workflow depends on.
