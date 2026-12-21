# Project status

History of the milestones. Not needed to change code: read it only for dates and what was checked.

v0.1, M1 done (skeleton), M2 done (projects, repos, folder picker, settings), UI design system done (2026-12-16), M3 done (updates board, spec editor, approval by hash, worktree + branch per update), merged to `master` 2026-12-16 (PR #4).

M4 in progress on `feat/m4-engine` (2026-12-17): engine package, runs in the server (REST + WebSocket) and the live Run tab done; a real Haiku run reached `agent_done`. "Draft with agent" (read-only `spec` run in plan mode; the server writes the `<spec>` block of the answer to `specs/<KEY>.md`) and the markdown preview (`marked` + `dompurify`, in `apps/web/src/app/shared/markdown.ts`) done 2026-12-17; the implement run commits `specs/<KEY>.md` with its work.

M4 is ready for review.

M5 (permission bridge over stdio, ADR 0006) done on the same branch 2026-12-17: checked with a real run through the server.

M4 + M5 merged to `master` 2026-12-17.

M6 done on `feat/m6-git` (2026-12-17): Diff tab (CodeMirror merge view with a line-first diff, ADR 0005), commit, review (request changes resumes the session in a `fix` run; approve goes straight to ready_to_merge until M7 adds QA), push, merge (ADR 0007). A real update reached `merged` through the API; the Diff tab was checked in Chrome, dark and light, wide and at 390.

M6 merged to `master` 2026-12-17.

M7 (QA checklist) done on `feat/m7-qa`, merged to `master` 2026-12-19: approving the code starts a read-only `qa_gen` run (`--json-schema`), results are bound to the git tree of `HEAD` (`updates.diff_hash_qa`), failures go back to the agent in one `fix` run, and merge needs every check passed on the current code. The QA tab was checked in Chrome with the fake driver, dark and light, wide and at 390.

M8 (dogfooding) in progress since 2026-12-19: the seeds are installed in `.claude/`, adapted to this repo; CF-1 (inline code in QA checks), CF-2 (total cost in the update header), CF-3 (risk from the approved spec) and CF-4 (setup command for new worktrees, ADR 0009) went through the whole app flow and were merged 2026-12-19. Agent permissions can be automatic (Settings, ADR 0008). A run cut by the usage limit ends as an error and can be continued (`feat/m8-usage-limit`, done outside the app). Next: metrics per update, done through the app.

2026-12-20: token use (`feat/m8-token-use`, done outside the app): one lean session per update, the checklist written with the code, new tokens and limit points in Metrics (ADR 0010).

2026-12-20: last part of v0.1 (`feat/v0.1-finish`, done outside the app): the project page shows the update in progress, what is next and what is done instead of a board; a read-only chat that suggests updates (ADR 0013); project skills with search, add and switch (ADR 0012). Checked in an isolated copy of the app, with Haiku as the default model: the agent used a project skill, suggested two updates and refused to write a file; in a new repo, an update went from the chat to the merge. The reviewer agent checked the diff; its main findings were fixed the same day (a chat without a shell, linked skills, recovery of a lost chat session). Next: use it on another project.

2026-12-20: CF-7, multi-repo updates (ADR 0011), done through the app and merged: an update has a main repo and can link other repos of the project; each gets its branch and worktree when the spec starts, one agent works on all with `--add-dir`, and every repo is checked before any is merged. "Add all" adds the git repos inside a folder. `feat/v0.1-finish` was then merged with it (ADRs renumbered: skills 0012, chat 0013; the chat migration became 0009 with `IF NOT EXISTS`, for databases that had applied it as 0008).

2026-12-20: follow-ups of that merge (`feat/v0.1-followups`, done outside the app): every update can say which repos it touches. The chat agent is told the project's repos and names the ones each suggestion touches; the user changes them on the card before creating it, and on the update page while it is an idea. Runs load the skills, commands and agents of the linked worktrees, and the skills switched off in any repo of the run. The test helper retries git when Windows briefly locks a new file: before that, full test runs failed intermittently on Windows, each time in a different test.
