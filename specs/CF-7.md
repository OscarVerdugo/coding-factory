# CF-7: multi-repo

**Risk:** high (new table and migration; merge across several repos)

## Goal
Support projects made of several repos, for example `acme-shop/web` and `acme-shop/api`:
1. **Add many repos at once.** The user picks a folder (the general folder or a specific subfolder inside it). The app adds every git repo found **directly** inside it (`[folder]/[sub_project]/.git`).
2. **One update across several repos.** An update can touch a main repo plus other repos of the same project. Each repo gets its own branch and worktree. One agent session works on all of them. Review, QA and merge treat the update as one unit.

## Context
- Today a project already holds N repos (`repos` table), but each update targets exactly one repo (`updates.repo_id`, `worktree_path`, `branch`). Every route works on that single worktree: runs (`cwd`), diff, commit, approve, push, merge, discard and merge recovery.
- Repos are added one at a time. The folder picker (`folder-picker.ts`) only enables "Add this repo" on a repo root, and `POST /api/projects/:id/repos` only accepts a repo root.
- Design (recommended, incremental):
  - The update's current repo becomes its **main repo**. Nothing changes for it: the spec lives there, the session runs in its worktree, and its `CLAUDE.md` and hooks load.
  - Other repos are **linked repos**, stored in a new table `update_repos(update_id, repo_id, branch, worktree_path)`.
  - The agent reaches the linked worktrees through `--add-dir`, and the prompt names each linked repo and its worktree path.
  - Single-repo updates behave exactly as today.
- Assumptions:
  - The scan covers only the direct children of the folder the user opens: one level, never recursive.
  - Every repo found is added, with no selection step (Oscar's call). The per-repo delete already exists for the ones not wanted.
  - Linked repos are chosen when the update is created, and can be changed while it is in `idea`. After the spec starts they are fixed.
  - The branch name is the same in every repo (`branchName(key, title)`).
  - Each worktree goes in `<worktreesDir>/<repoId>/<KEY>`, as today.
  - The setup command of each repo runs in its own worktree.

## Acceptance criteria

### Add the repos in a folder
- [ ] Given an allowed folder `parent/` with direct children `web/` and `api/` (git repo roots), `docs/` (no `.git`) and `.hidden/` (a repo), when `POST /api/projects/:id/repos/scan` is called with `{ path: "parent" }`:
  - It returns 201 with `added` = `web` and `api`, each with its detected base branch.
  - Neither `docs` nor `.hidden` is added.
- [ ] Given `parent/group/deep/` is a repo and `group/` is not, when `parent/` is scanned, then `deep` is not added.
- [ ] Given `web` is already in the project, when the folder is scanned again:
  - `skipped` lists `web` with the reason "already in the project".
  - No duplicate row is created.
- [ ] A path outside the allowed roots is refused, as `POST /api/projects/:id/repos` refuses it. A folder with no repo directly inside returns 400 "No git repos directly inside this folder". In both cases nothing is added.
- [ ] Given the picker is open on a folder that is not a repo but has N ≥ 1 children marked `git`:
  - The footer shows "Add N repos in this folder".
  - Clicking it calls the scan, shows a toast with the names added and the count skipped, and reloads the project.
  - On a repo folder, the footer still shows "Add this repo", as today.
- [ ] Each added repo writes one `repo.add` audit entry.

### Updates across several repos
- [ ] `POST /api/projects/:id/updates` and `PATCH /api/updates/:id` accept `linkedRepoIds`. The API refuses:
  - repos of another project;
  - the main repo itself;
  - duplicates;
  - any change once the update has left `idea`.

  `Update` returns `linkedRepos: { repoId, name, branch, worktreePath }[]`.
- [ ] Given an update with main `web` and linked `api`, when the spec starts:
  - A branch and a worktree are created in both repos.
  - If either branch already exists, or either base branch is missing, nothing is created in any repo, and the response is 409.
- [ ] Runs of a multi-repo update pass `--add-dir <worktree>` for each linked repo. The prompt lists each linked repo's name and worktree path. A run is refused while another run is busy in any of its repos. This is checked with the fake driver: the args and the prompt are tested.
- [ ] `GET /api/updates/:id/diff`, `/diff/file`, `/git` and `POST /push` accept an optional `repoId` (default: the main repo), and a `repoId` that is not part of the update returns 400. The response says which repo it describes.
- [ ] Commit commits every worktree that has changes, with the same message. With no changes in any worktree, it returns 409 "There is nothing to commit."
- [ ] Approve:
  - Needs every worktree to be clean.
  - The QA hash covers every repo: the plain HEAD tree for single-repo updates (unchanged), and a hash of the `repoId:tree` lines for multi-repo updates.
  - Changing the code in any repo after approval shows as "changed since approval" and blocks the merge.
- [ ] Merge first checks every repo: clean worktree, unchanged hash, base checkout not dirty, and no conflict (a `merge-tree` dry run). If any check fails, **no repo is merged** and the error names the repo. If all pass, it merges each repo and removes every worktree.
- [ ] If a merge in one repo fails after others were merged (for example, the base branch moved meanwhile):
  - The update stays `ready_to_merge`, and a `git.merge.partial` audit entry lists the repos already merged.
  - Merging again skips repos whose branch is already merged (`findMergeCommit`).
- [ ] Discard and merge recovery remove the worktrees of every repo of the update.
- [ ] Web:
  - The new-update dialog has a "Also touches" checkbox list of the other repos of the project; it is shown only when the project has more than one repo.
  - The update header shows each linked repo as a mono chip.
  - The Diff and Merge tabs have a repo switcher when there is more than one repo.
  - Loading, empty and error states work in dark and light themes, at 1440 and 390 wide.

## Out of scope
- Recursive repo search, choosing a subset before adding, or storing the parent folder on the project.
- Changing linked repos after the spec starts.
- Different branch names per repo, or different commit messages per repo.
- Metrics per repo (the metrics stay per update), and git submodules.
- Atomic rollback of a merge that was already done in one repo.

## Test plan
- Server (Vitest, real temp repos built with `ST/helpers.ts` and `ST/flow.ts`):
  - `projects.test.ts`: all the scan cases.
  - `updates.test.ts`:
    - validation of `linkedRepoIds`;
    - spec start that creates every worktree, or none;
    - discard.
  - `runs.test.ts`: `--add-dir`, the prompt, and the busy check across repos.
  - `git.test.ts`:
    - `repoId` on diff, git and push;
    - commit across repos;
    - the approve hash and the change detection;
    - merge refused with nothing merged on a conflict in the second repo;
    - the partial merge and the retry;
    - an unchanged single-repo flow.
  - Migration: the existing single-repo tests pass with no change.
- Engine: `cli-driver.test.ts` covers the `--add-dir` args.
- Web specs: `folder-picker.spec.ts`, `project.page.spec.ts`, the new-update dialog, `diff-panel.spec.ts`, `merge-panel.spec.ts` and `update.page.spec.ts` (the chips).
- Manual: a fictional `acme-shop` with `web` and `api`. Add them with the scan, create an update touching both, and take it from spec to merge in `ng serve`.

## Notes for the agent
- **Schema and shared types**
  - Add `update_repos` to `S/db/schema.ts`, with cascade on the update and the repo and a unique `(update_id, repo_id)`. Then run `npm run db:generate -w @factory/server` and commit the migration.
  - Add a new ADR: multi-repo updates (main repo plus linked repos, `--add-dir`, merge checks all repos first). It amends ADR 0007.
  - Shared types in `P/projects.ts`, `P/updates.ts` and `P/git.ts`: `ScanReposRequest/Response`, `linkedRepoIds`, `linkedRepos`, and an optional `repoId` query.
- **Engine**: add `additionalDirs?: readonly string[]` to `StartRunInput` (`E/src/driver.ts`). It maps to `--add-dir` in `E/src/cli-driver.ts`.
- **Server**
  - Add a helper that returns every `{ repo, repoPath, branch, worktree }` of an update, main first, each path checked with `resolveInsideRoots`. Use it in:
    - `S/services/updates.ts` (`startSpec`);
    - `S/routes/git.ts`, `S/routes/runs.ts`, `S/routes/qa.ts` and `S/routes/updates.ts` (discard);
    - `S/services/merge-recovery.ts`;
    - `S/runs/setup.ts`.
  - The busy check: `run-manager.ts` `isRepoBusy` gets a list of repo ids.
  - Move the single-repo add logic in `S/routes/projects.ts` into a helper that the scan reuses. Share the folder filter (`SKIPPED`) from `S/fs/browser.ts`.
  - For the merge dry run, reuse the `merge-tree` part of `mergeIntoBase` (`S/git/update-git.ts`) as a `canMerge` function.
- **Web**: `W/pages/project/` (picker, dialog), `W/pages/update/` (header, `diff-panel.ts`, `merge-panel.ts`), `W/core/api.service.ts`. Follow `apps/web/DESIGN.md`.
- **Docs**: update the rows in `docs/codebase-map.md`, and the "one repo" line in `docs/design-v0.1.md` §1.
- Have the `reviewer` agent check the diff before finishing (high risk).
