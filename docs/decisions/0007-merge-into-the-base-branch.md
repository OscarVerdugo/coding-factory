# 0007: Merge into the base branch in its clean checkout, or without a working tree

Status: Accepted (2026-12-17). Amended by ADR 0011: a multi-repo update checks every repo before merging any.

## Context
Merge is a human action behind a confirmation (ADR 0004). The update's branch lives in its own worktree, but the base branch (`main`) is usually checked out in the user's own repo folder. Git cannot check out the same branch twice, so the app cannot simply open a second checkout of `main` to merge there.

## Options considered

| Option | Strengths | Weaknesses |
|---|---|---|
| **Merge in the user's checkout when it is clean; without a working tree when the base is not checked out** | The user's folder ends up on the merged commit with the new files, as after a normal `git merge`. Nothing is touched when the folder has changes. | Two code paths |
| Always without a working tree (`merge-tree`, `commit-tree`, `update-ref`) | One path; never touches the user's files | When `main` is checked out, its folder no longer matches the branch it is on: it looks like the user reverted the merge |
| Only in a clean checkout | One path | Refuses whenever the base is not checked out |

## Decision
The first option (Oscar's call, 2026-12-17):
- The base branch is checked out in a folder (the repo or any worktree) **without tracked changes**: `git merge --no-ff --no-edit -m "Merge <branch>: <KEY> <title>"` there.
- That folder **has tracked changes**: refuse and say which folder. Untracked files do not block; git refuses on its own if the merge would overwrite one.
- The base branch is **not checked out**: `git merge-tree --write-tree`, `git commit-tree` with both parents, then `git update-ref` with the old value, so the update fails if the branch moved meanwhile.
- **Conflicts** are never resolved by the app. In the checkout the merge is aborted; without a working tree nothing was written. The user gets the list of files.
- After a merge the update's worktree is removed (it is clean: merge requires it) and the branch is kept. Nothing is pushed: pushing the base branch is a separate button.

## Consequences
- Needs git 2.38 or later for `merge-tree --write-tree`.
- Checked with tests on real repositories (checkout, no checkout, dirty checkout, conflicts both ways) and with a real run through the server on 2026-12-17.
