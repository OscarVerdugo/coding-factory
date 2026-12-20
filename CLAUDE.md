# coding-factory: instructions for Claude

## Working with Oscar
- Talk to Oscar in **Spanish**. Write everything in the repo in **English**: code, comments, docs, commit messages. The repo is public.
- Oscar owns the decisions about scope and design. When a choice is his to make, give a recommendation and ask; do not decide silently.
- Never commit, push or merge unless Oscar asks for that action. Oscar creates the git repo and the GitHub remote himself.
- Dependency additions and version changes: propose first, install after approval.

## Project state
- Phase: v0.1, M1 done (skeleton), M2 done (projects, repos, folder picker, settings), UI design system done (2026-12-16), M3 done (updates board, spec editor, approval by hash, worktree + branch per update), merged to `master` 2026-12-16 (PR #4). M4 in progress on `feat/m4-engine` (2026-12-17): engine package, runs in the server (REST + WebSocket) and the live Run tab done; a real Haiku run reached `agent_done`. "Draft with agent" (read-only `spec` run in plan mode; the server writes the `<spec>` block of the answer to `specs/<KEY>.md`) and the markdown preview (`marked` + `dompurify`, in `apps/web/src/app/shared/markdown.ts`) done 2026-12-17; the implement run commits `specs/<KEY>.md` with its work. M4 is ready for review. M5 (permission bridge over stdio, ADR 0006) done on the same branch 2026-12-17: checked with a real run through the server. M4 + M5 merged to `master` 2026-12-17. M6 done on `feat/m6-git` (2026-12-17): Diff tab (CodeMirror merge view with a line-first diff, ADR 0005), commit, review (request changes resumes the session in a `fix` run; approve goes straight to ready_to_merge until M7 adds QA), push, merge (ADR 0007). A real update reached `merged` through the API; the Diff tab was checked in Chrome, dark and light, wide and at 390. M6 merged to `master` 2026-12-17. M7 (QA checklist) done on `feat/m7-qa`, merged to `master` 2026-12-19: approving the code starts a read-only `qa_gen` run (`--json-schema`), results are bound to the git tree of `HEAD` (`updates.diff_hash_qa`), failures go back to the agent in one `fix` run, and merge needs every check passed on the current code. The QA tab was checked in Chrome with the fake driver, dark and light, wide and at 390. M8 (dogfooding) in progress since 2026-12-19: the seeds are installed in `.claude/`, adapted to this repo; CF-1 (inline code in QA checks), CF-2 (total cost in the update header), CF-3 (risk from the approved spec) and CF-4 (setup command for new worktrees, ADR 0009) went through the whole app flow and were merged 2026-12-19. Agent permissions can be automatic (Settings, ADR 0008). A run cut by the usage limit ends as an error and can be continued (`feat/m8-usage-limit`, done outside the app). Next: metrics per update, done through the app. Source of truth for v0.1: `docs/design-v0.1.md`. Decisions: `docs/decisions/`. Backlog: `docs/roadmap.md`.
- When a decision changes, update the ADR (or add a new one that supersedes it) in the same change.
- Metrics about the factory must be real numbers from its own logs. Never invent figures for README, docs or write-ups.

## Hard rules for the product
- The server binds to `127.0.0.1` only and requires the local access token. It runs commands on Oscar's machine.
- Run child processes with `execFile`/`spawn` and argument arrays. Never build shell strings from user input.
- Repos are only opened inside allowed root folders configured by the user. Validate and normalize every path.
- Agents never push, merge, force-push or delete branches. Those are explicit human actions in the UI, behind a confirmation.
- The engine uses the unmodified `claude` binary with the user's own login (driver CLI), without `--bare`. Do not read, store or proxy Claude credentials or tokens.
- No client data, client names or secrets anywhere in the repo. Examples use fictional businesses.

## Environment
- Oscar runs the project on **native Windows** (decided 2026-12-16): Node 22.24+ for Windows, `node_modules` installed from Windows. Do not run `npm install` from WSL: it replaces the native binaries (esbuild, better-sqlite3) with Linux ones.
- From a WSL shell, run project commands through Windows: `/mnt/c/Windows/System32/cmd.exe /c "cd /d C:\Users\oscar\Documents\projects\coding-factory && npm test"`.
- Run git and other child processes from the server with `execFile` and argument arrays; check every user path with `resolveInsideRoots` (`apps/server/src/fs/paths.ts`) before touching it, including repos already registered.
- A server started from a WSL shell inherits the PATH Windows had when WSL started; it may not find `claude` even when Oscar's own terminals do.
- npm scripts must work in cmd, PowerShell and bash: no inline env vars, no `rm`/`cp`; use command-line flags or Node scripts.
- The `claude` CLI is installed on Windows at `C:\Users\oscar\.local\bin\claude.exe` (2.1.351 on 2026-12-17, native installer, auto-updates) and signed in with a claude.ai Pro account (checked 2026-12-16 with `claude auth status`, which prints JSON: useful for the Settings screen).

## Commands
- `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`, `npm run build`: all must pass before a change is done.
- If a worktree has no `node_modules`, run `npm ci` first (allowed without asking). The app runs it before the agent when the repo's setup command is `npm ci` (ADR 0009); then it is not needed. Never `npm install` there.
- Hooks in `.claude/hooks` (Node, tested by `npm run test:hooks`, part of `npm test`): `quality-gate.mjs` runs typecheck, lint, format:check and the tests when Claude finishes with code changes, and blocks until they pass; `human-only-git.mjs` blocks push, merge and other human-only actions on `factory/*` branches (ADR 0004).
- `npm run dev:server` + `npm run dev:web` for development. `npm run db:generate -w @factory/server` after changing `apps/server/src/db/schema.ts`; commit the generated migration.
- `apps/web/tsconfig.json` maps `@factory/shared` to its source with `paths`. Without it, `ng serve` serves the package as raw TypeScript and runtime imports break in the browser (`Unexpected token 'export'`), while tests and `ng build` still pass. Check new workspace packages in `ng serve` too.
- The initial bundle budget is 600 kB (warning), raised on 2026-12-17: `@lucide/angular` ships as one module, so every icon used anywhere in the app lands in `main` (the sidebar imports the package). About 110 kB over the wire, served locally. Each new icon adds to `main`.
- TypeScript is pinned to 6.0.x because Angular 22 requires `>=6.0 <6.1`. Do not upgrade it alone.

## Conventions
- TypeScript strict everywhere. Shared types and Zod schemas live in `packages/shared`.
- Engine fixtures: `packages/engine/fixtures/cli-<version>/` hold real stream-json, sanitized (no personal paths, plugins or hooks). Re-record them when the tested `claude` version changes, and bump `TESTED_CLAUDE_VERSION`.
- Tests: Vitest for server and packages; Angular's test runner for the web app. Tests must run without network and without a Claude login (fake driver).
- For updates of medium or high risk, have the `reviewer` agent check the diff against the spec before finishing.
- Definition of done for any change: acceptance criteria met, each covered by a test; typecheck and tests pass; docs updated when behavior changes; no unrelated edits.

## UI rules (apps/web)
- The design system is recorded in `apps/web/DESIGN.md`; product context in `apps/web/PRODUCT.md`. Read both before UI work.
- Use the tokens in `apps/web/src/styles/tokens.css` for every color, size, radius and duration. No raw hex values or px font sizes in components.
- Dark is the default theme; every new screen must also work in light (`<html data-theme="light">`).
- Use the shared components in `apps/web/src/app/ui`: `ui-button` for every button, `ui-field` + `.input` for form controls, `ConfirmService` for any destructive or irreversible action (never `window.confirm`), `ToastService` for action feedback, `ui-empty-state` for empty areas. Dialogs use CDK `Dialog` with `DIALOG_DEFAULTS`.
- Pages start with `.page-bar` and put content in `.page-body`; work areas are `.panel` blocks with a mono `.panel__title` heading.
- Action bars and footers (`.panel__footer`, dialog footers) keep the same background as their card or dialog; only the 1px seam separates them. The inset background is for inputs only (Oscar's call, 2026-12-16).
- Color only carries state: blue primary/focus, green clean/success, amber changes/warning, violet in flight/git, red conflicts/destructive. Destructive buttons stay outlined until hover or focus.
- Mono (`Geist Mono`) is for keys, paths, branches, SHAs, counts and code, not decoration. Icons come from `@lucide/angular`; no Unicode glyphs or emoji as icons.
- Every async area has loading (skeleton), empty and error states. Check new UI in `ng serve`, dark and light, at 1440 and 390 wide.
