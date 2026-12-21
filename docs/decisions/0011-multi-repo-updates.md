# 0011: Multi-repo updates: a main repo plus linked repos

Status: Accepted (2026-12-20). Amends ADR 0007: a multi-repo update checks every repo before it merges any.

## Context
Some projects are one folder with several repos side by side, such as `acme-shop/web` and `acme-shop/api`. A change often touches more than one of them. Until now each update had exactly one repo: one branch, one worktree, one agent session in it. Repos were also added to a project one at a time.

## Options considered

| Option | Strengths | Weaknesses |
|---|---|---|
| **Main repo plus linked repos; the session runs in the main worktree and reaches the others with `--add-dir`** | Single-repo updates do not change. The main repo's `CLAUDE.md`, hooks and setup keep working. One session, one spec. | The linked repos' `CLAUDE.md` files are not loaded by default. |
| One workspace folder with a worktree of each repo inside, the session running in it | Symmetric: no main repo. | No repo's `CLAUDE.md` or hooks load; the spec needs a new home; every path in the app changes. |
| One update per repo, linked by a parent | Each update stays simple. | Two specs, two sessions and two reviews for one change; the merge is not one step. |

## Decision
- **Adding repos**: `POST /api/projects/:id/repos/scan` adds every git repo directly inside a folder, never deeper, with the folder picker's filter (no hidden folders, `node_modules` or symlinks). Repos already in the project are skipped and reported.
- **Linked repos**: an update keeps its repo as the main one and lists other repos of the same project in `update_repos`. They can change only while the update is an idea: in the new-update dialog, on the update page, or on a chat suggestion before it is created (ADR 0013).
- **Spec start**: the same branch name is created in every repo, each with its worktree in `<worktreesDir>/<repoId>/<KEY>`. Every repo is checked first; if one worktree fails, the ones already made are removed with their branches.
- **Runs**: the agent works in the main worktree with `--add-dir` for each linked worktree, and the prompt names them. A run is refused while another run works in any of the update's repos. The setup command of each linked repo runs in its worktree after the main one.
- **Review**: diff, git summary and push take a `repoId` (the main repo by default). Commit commits every worktree with changes, with one message. The QA hash is the HEAD tree for one repo and the sha256 of the `repoId:tree` lines for several, so a change in any repo sends the update back to approval.
- **Merge**: every repo is checked first (clean worktree, unchanged hash, base checkout without changes, `merge-tree` without conflicts). Only then is each merged, as in ADR 0007. If a merge still fails after others were done (the base branch moved meanwhile), the update stays `ready_to_merge`, a `git.merge.partial` entry lists the repos merged, and merging again skips them. Merge recovery after a restart records the merge only when every repo is merged.

## Consequences
- A partial merge cannot be undone by the app: the user merges again, or reverts by hand.
- Metrics stay per update, not per repo. The QA checklist generated with high risk reads the main repo's file list; the agent reaches the linked repos through `--add-dir`.
- The CLI loads the skills, commands and agents of every `--add-dir` folder, so the run's profile looks at all its worktrees (ADR 0012).
- Tests and hooks of a linked repo run only if the agent runs them in that worktree; the main repo's quality gate does not cover them.
