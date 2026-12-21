# Codebase map

Where things are, so nobody has to read whole files to find out. Search in the files of one row first. Update the row when a file is added, moved or changes its job.

`S` = `apps/server/src`, `ST` = `apps/server/test`, `W` = `apps/web/src/app`, `E` = `packages/engine`, `P` = `packages/shared/src`.

| Area | Code | Tests |
|---|---|---|
| Shared types and Zod schemas | `P/updates.ts`, `P/runs.ts` (run events), `P/qa.ts`, `P/git.ts`, `P/metrics.ts`, `P/projects.ts`, `P/chats.ts`, `P/skills.ts`, `P/live.ts` (WebSocket), `P/tool-summary.ts` | in the packages that use them |
| Claude CLI: arguments, process | `E/src/cli-driver.ts`, interface in `E/src/driver.ts` | `E/test/cli-driver.test.ts` |
| CLI output → `RunEvent` | `E/src/stream-json.ts` | `E/test/stream-json.test.ts`, recordings in `E/fixtures/` |
| Fake agent for tests | `E/src/fake-driver.ts` | — |
| Server start, config, token, HTTP security | `S/main.ts`, `S/app.ts`, `S/config.ts`, `S/token.ts`, `S/http/` | `ST/app.test.ts` |
| Database | `S/db/schema.ts`; migrations are generated | — |
| Runs: start, stop, events, sessions | `S/runs/run-manager.ts`, routes `S/routes/runs.ts` | `ST/runs.test.ts`, `ST/spec-draft.test.ts` |
| What agents are told, load and may do | `S/runs/prompts.ts`, `S/runs/profile.ts`, `S/runs/permissions.ts`, `S/runs/scope.ts` (linked repos of a run) | `ST/spec-draft.test.ts`, `ST/permissions.test.ts`, `ST/profile.test.ts` |
| Setup command of a worktree | `S/runs/setup.ts` | `ST/setup.test.ts` |
| Updates and specs; linked repos and worktrees of an update (ADR 0011) | `S/routes/updates.ts`, `S/services/updates.ts`, `S/services/specs.ts` | `ST/updates.test.ts`, `ST/multi-repo.test.ts` |
| QA checklist | `S/routes/qa.ts`, `S/services/qa.ts` | `ST/qa.test.ts` |
| Diff, commit, approve, push, merge (every repo of an update) | `S/routes/git.ts`, `S/git/update-git.ts`, `S/git/git.ts`, `S/services/merge-recovery.ts` | `ST/git.test.ts`, `ST/multi-repo.test.ts` |
| Metrics of an update | `S/services/metrics.ts` | `ST/metrics.test.ts` |
| Project chat: messages, suggested updates | `S/chats/chat-manager.ts`, `S/chats/prompts.ts`, `S/routes/chats.ts` | `ST/chats.test.ts` |
| Project skills: stored, search, safety of the files | `S/skills/skill-store.ts`, `S/skills/catalog.ts`, `S/skills/files.ts`, `S/routes/skills.ts` | `ST/skills.test.ts` |
| Projects, repos, folder scan, folder picker, path checks | `S/routes/projects.ts`, `S/fs/` | `ST/projects.test.ts`, `ST/paths-and-git.test.ts`, `ST/multi-repo.test.ts` |
| Settings, owner, audit log | `S/routes/settings.ts`, `S/services/owner.ts` | `ST/app.test.ts` |
| Test helpers: app, real repo, update up to review | `ST/helpers.ts`, `ST/flow.ts` | — |
| API client and live events in the web app | `W/core/api.service.ts`, `W/core/live.service.ts` | `W/core/live.service.spec.ts` |
| Update page: header, tabs, Spec tab | `W/pages/update/update.page.ts` (large: search in it) | `update.page.spec.ts` beside it |
| The other tabs | `W/pages/update/`: `run-panel.ts` + `run-view.ts` (log as data), `diff-panel.ts`, `qa-panel.ts`, `merge-panel.ts`, `metrics-panel.ts`, `repo-select.ts` (repo of a multi-repo update) | `*.spec.ts` beside each |
| Project page: tabs, Now / Next / Done, repos, folder picker, new-update dialog | `W/pages/project/`: `project.page.ts`, `updates-overview.ts`, `repo-card.ts`; stages and next step in `W/shared/update-state.ts` | `project.page.spec.ts`, `folder-picker.spec.ts`, `new-update-dialog.spec.ts` |
| Chat tab and Skills tab | `W/pages/project/`: `chat-panel.ts`, `chat-composer.ts`, `skills-panel.ts`, `skill-dialogs.ts` | `chat-panel.spec.ts`, `skills-panel.spec.ts` |
| Shared UI and styles | `W/ui/`, `W/shared/` (`linked-repos.ts`: the repos an update touches, in the dialog, the chat and the update page), `apps/web/src/styles/`; rules in `apps/web/DESIGN.md` | `W/shared/*.spec.ts` |

To add a field that the UI shows: schema in `P`, server service or route, its test in `ST`, then the panel in `W` and its spec.
