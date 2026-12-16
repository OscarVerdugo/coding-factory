# Design: v0.1

Status: draft for review (2026-12-16).

## 1. Goal

Take **one update** from idea to merge **without opening a terminal**. The update is a small change, described by a spec, in one repo.

Done for v0.1 means:
- The author uses the app for their daily work on at least one real project.
- The remaining v0.1 milestones are built through the app itself (dogfooding, §9 M7).

### Non-goals for v0.1
- Rules module, agent catalog, pipelines, skills library and orchestrator chat. Those are v0.2. In v0.1 the repo's own `CLAUDE.md` and `.claude/` files are used as they are.
- Parallel runs (v0.3). The data model allows it, but the UI runs one update per repo at a time.
- GitHub PRs, checks and reviews (v0.2). v0.1 pushes branches and merges locally.
- Multi-user, hosting, Agent SDK driver.

## 2. Concepts

| Concept | Meaning |
|---|---|
| **Project** | A group of repos that belong together (e.g. API + web app) |
| **Repo** | A local git repository registered in a project, inside an allowed root folder |
| **Update** | One unit of work: an idea, its spec, its branch, its runs, its QA, its merge. Key like `VBA-12` (project prefix + number) |
| **Spec** | Markdown in the repo at `specs/<KEY>.md`: goal, acceptance criteria, out of scope, risk. Versioned with the code |
| **Run** | One agent session working on an update (implement, fix after review, etc.). An update can have several runs |
| **Run event** | A normalized event from the driver: message, tool call, tool result, permission request, cost, end |
| **QA item** | One manual check for the author, generated from spec + diff, ticked in the UI |

## 3. Architecture

```
┌──────────────────────── Angular (apps/web) ────────────────────────┐
│ Projects · Board · Update (spec | run live | diff | QA | git)       │
└──────────────┬──────────────────────────────────┬──────────────────┘
          REST (commands)                    WebSocket (live events)
┌──────────────┴──────────────────────────────────┴──────────────────┐
│ Fastify (apps/server), bound to 127.0.0.1, token auth              │
│  ├── modules: projects, repos, updates, runs, qa, git              │
│  ├── engine (packages/engine): AgentDriver ← CliDriver | Fake      │
│  ├── git service: git CLI through execFile                         │
│  ├── permission bridge: MCP tool used by --permission-prompt-tool  │
│  └── SQLite via Drizzle                                            │
└──────────────┬─────────────────────────────────────────────────────┘
               │ spawn (args array, cwd = update worktree)
        `claude -p` (unmodified binary, user's own login)
```

Monorepo layout:
```
apps/web            Angular app
apps/server         Fastify server
packages/shared     Types and Zod schemas: API DTOs, run events, update states
packages/engine     AgentDriver interface, CliDriver, FakeDriver, event fixtures
seeds/              Templates installed into repos (CLAUDE.md, spec template, hooks, reviewer)
docs/
```

## 4. Engine

### 4.1 Driver interface (`packages/engine`)

```ts
export interface AgentDriver {
  /** Start a new session. Events stream until `run.ended`. */
  start(input: StartRunInput): RunHandle;
  /** Continue an existing session (e.g. "fix review comments"). */
  resume(sessionId: string, input: ResumeRunInput): RunHandle;
}

export interface StartRunInput {
  cwd: string;                 // the update's worktree
  prompt: string;              // built from the spec and the run kind
  permissionMode: "default" | "acceptEdits" | "plan";
  model?: string;              // undefined = user's Claude Code default
  maxBudgetUsd?: number;
  appendSystemPrompt?: string; // app-level instructions for this run kind
}

export interface RunHandle {
  readonly events: AsyncIterable<RunEvent>;
  sendUserMessage(text: string): Promise<void>; // steer while running
  interrupt(): Promise<void>;                   // stop the current turn
  kill(): Promise<void>;                        // stop the process
}
```

`RunEvent` is a discriminated union defined with Zod in `packages/shared`:

| type | Fields | Shown as |
|---|---|---|
| `run.started` | sessionId, model, cwd, claudeVersion | Header |
| `message.delta` | text | Streaming assistant text |
| `message` | text | Final assistant text block |
| `tool.call` | id, name, input | Collapsible tool card (Bash command, file edited, search) |
| `tool.result` | id, ok, summary | Result in the same card |
| `permission.request` | requestId, tool, input | Approve / deny prompt |
| `usage` | inputTokens, outputTokens, cacheRead, cacheWrite, costUsdEstimate | Live cost counter |
| `run.ended` | reason (`done`, `error`, `interrupted`, `budget`), costUsdEstimate, durationMs, numTurns | Summary |

Raw CLI events are stored too (`run_events.raw`), so the UI can be improved later without losing data.

### 4.2 CliDriver

Command, built as an argument array (never a shell string):

```
claude -p
  --output-format stream-json --input-format stream-json --verbose
  --include-partial-messages
  --permission-mode <mode>
  --permission-prompts host --permission-prompt-tool mcp__factory__approve
  --mcp-config <generated json pointing to the app's permission bridge>
  [--resume <sessionId>] [--model <id>] [--max-budget-usd <n>]
  [--append-system-prompt <text>]
```

- Not `--bare`: bare mode skips the user's login and settings.
- `--input-format stream-json` keeps the process open, so the user can send messages to a running agent.
- The process runs with `cwd` = the worktree. Its environment is the server's, minus variables on a denylist.
- **Contract check.** These flags were checked against `claude --help` of Claude Code 2.1.348 on 2026-12-16. At startup the server runs `claude --version` and warns if the version differs from the tested one. The event mapping is covered by recorded fixtures (M4).

### 4.3 Permission bridge

When the agent needs approval (a command not on the allow list, for example), the CLI calls the MCP tool named in `--permission-prompt-tool`:

1. The tool is served by a small stdio MCP script started by the CLI from the generated `--mcp-config`. The script forwards the request to the server over localhost with the access token.
2. The server emits `permission.request` to the UI and waits.
3. The user approves or denies, optionally "always for this update". The server answers the MCP call. The decision is logged.
4. Timeout (default 10 min) means deny, with a message to the agent.

Hard limits from ADR 0004 do not depend on this prompt. They live in `.claude/settings.json` deny rules and a `PreToolUse` hook in the repo.

## 5. Update lifecycle

```
idea ──▶ spec_draft ──▶ spec_approved ──▶ running ──▶ agent_done ──▶ in_review ──▶ qa ──▶ ready_to_merge ──▶ merged
                                            ▲            │              │           │
                                            └──── changes requested ────┘           │
                                            └──────────── QA failed ────────────────┘
any state ──▶ discarded (branch kept)
```

| Transition | Trigger | Side effects |
|---|---|---|
| idea → spec_draft | User clicks "Start spec" (M3, writes it by hand) or "Draft with agent" (M4: run of kind `spec`, plan mode, read-only) | Branch `factory/<KEY>-<slug>` and worktree created from the base branch; skeleton `specs/<KEY>.md` written in the worktree, seeded with the idea's notes |
| spec_draft → spec_approved | User clicks Approve | The client sends the hash of the spec it showed; the server refuses if the file on disk differs. Hash saved; saving a different spec later sends the update back to spec_draft |
| spec_approved → running | User clicks Run | Run of kind `implement` in the update's worktree |
| running → agent_done | Run ends with `done` | Stop hook in the repo already required typecheck and tests to pass |
| agent_done → in_review | Automatic | Reviewer subagent verdict shown if the repo has one; diff is ready |
| in_review → running | User clicks "Request changes" with comments | Resumes the same session with the comments |
| in_review → qa | User clicks "Approve code" | QA checklist generated (§7) |
| qa → running | User marks an item failed with a note | Resume with the failure as input |
| qa → ready_to_merge | All QA items passed | QA bound to the current diff hash |
| ready_to_merge → merged | User clicks Merge, confirms | Local merge into base (`--no-ff`); optional push of base; worktree removed |

Commits: the agent commits on its branch during the run, following the repo's `CLAUDE.md`. The user can also commit from the UI (stage files, edit the message the agent proposed).

## 6. Git service

All through the `git` CLI with `execFile`, inside allowed roots.

| Operation | Who | Notes |
|---|---|---|
| status, branches, log, diff (`base...branch`) | App | Polled when a repo view is open, and after each run event that touched files |
| create branch + worktree | App | On Run; worktrees under `<appData>/worktrees/<repoId>/<KEY>` |
| commit | Agent or user | User commits show a diff summary first |
| push branch | User | Confirmation shows remote, branch, commits |
| merge into base | User | Disabled until `ready_to_merge`; refuses if base moved and the merge conflicts (shows the conflict, does not auto-resolve) |
| discard update | User | Removes worktree, keeps branch |

Never: force push, branch deletion of unmerged work, `reset --hard` on user branches.

## 7. Manual QA checklist

- Generated when the update enters `qa`. A short `claude -p` call reads the spec and the diff and returns JSON validated with `--json-schema`, then again with Zod on the server:
  `{ items: [{ title, steps: string[], expected, source: "criterion" | "diff", risk: "low" | "medium" | "high" }] }`
- Rules for the generator: one item per acceptance criterion that needs a human eye; extra items for risky areas in the diff (auth, money, migrations, UI changes); no items for things tests already prove.
- The user can edit, add or delete items. Each item can be passed or failed with a note.
- The checklist is bound to the diff hash. If the code changes after QA, the checklist resets to pending, keeping the items.

## 8. Data model (SQLite, Drizzle)

All owned tables have `user_id` (ADR 0001). Timestamps omitted below.

| Table | Key columns |
|---|---|
| `users` | id, name |
| `settings` | user_id, allowed_roots (json), default_model, worktrees_dir |
| `projects` | id, user_id, name, key_prefix (unique per user), next_number |
| `repos` | id, project_id, path, base_branch, name |
| `updates` | id, project_id, repo_id, key, title, state, risk, branch, worktree_path, spec_path, spec_hash_approved, diff_hash_qa |
| `runs` | id, update_id, kind (`spec`, `implement`, `fix`, `qa_gen`), session_id, model, status, cost_usd_estimate, duration_ms, num_turns, claude_version |
| `run_events` | id, run_id, seq, type, payload (json), raw (json) |
| `permission_decisions` | id, run_id, tool, input (json), decision, scope, decided_by |
| `qa_items` | id, update_id, title, steps (json), expected, source, risk, status, note |
| `audit_log` | id, user_id, actor (`user` or run id), action, target, details (json) |

Metrics for v0.3 come from these tables; nothing extra is needed to start measuring.

## 9. Screens

1. **Projects:** list, create project (name, key prefix suggested from the name, fixed after creation), add repos through a folder browser served by the server and limited to the allowed roots; git repos are marked and only a repo's top folder can be added.
2. **Project:** repo cards (branch, dirty files, ahead/behind) and the updates board, one column per state.
3. **Update:** a header (key, title, state, risk, branch, cost so far) and tabs:
   - **Spec:** markdown editor and preview, "Draft with agent", Approve.
   - **Run:** live event stream with tool cards, cost counter, message box to steer, Interrupt, Stop, permission prompts.
   - **Diff:** files changed, split or unified diff (CodeMirror 6, ADR 0005), commit box.
   - **QA:** checklist with pass/fail and notes.
   - **Git:** branch actions (push, merge, discard), each behind a confirmation.
4. **Settings:** allowed roots, worktrees folder, default model, detected `claude` version and login status (`claude auth status`, read-only).

## 10. API (first cut)

REST under `/api`, JSON validated with Zod from `packages/shared`:

```
GET/POST        /projects
GET/PATCH/DELETE /projects/:id          (DELETE unregisters; files on disk untouched)
POST            /projects/:id/repos
DELETE          /repos/:id              (unregisters; files on disk untouched)
GET             /repos/:id/status
GET             /fs/list?path=          (folder picker, limited to allowed roots)
GET             /system/claude          (CLI version and login state, no account details)
GET/POST        /projects/:id/updates
GET/PATCH       /updates/:id
POST            /updates/:id/spec/start | /spec/draft (M4) | /spec/approve
GET/PUT         /updates/:id/spec
POST            /updates/:id/run | /updates/:id/runs/:runId/message | /interrupt | /stop
POST            /permissions/:requestId   { decision, scope }
GET             /updates/:id/diff
POST            /updates/:id/commit | /push | /merge
POST            /updates/:id/discard   (removes the worktree, keeps the branch)
POST            /updates/:id/qa/generate
PATCH           /qa-items/:id
GET             /settings  PATCH /settings
```

WebSocket `/ws`: the client subscribes to topics `update:<id>` and `repo:<id>`. The server sends `RunEvent`, update state changes and repo status changes.

## 11. Security (local, single user)

- Bind `127.0.0.1` only. Random access token created on first launch, stored in the app data folder (`access-token`, mode 600).
- The server prints a sign-in link with `?token=...`. The UI exchanges it once (`POST /api/session`) for an `HttpOnly; SameSite=Strict` cookie that carries the token, then removes it from the address bar. REST and WebSocket both require the cookie; only `GET /api/health` and `POST /api/session` are public.
- `Host` must be the loopback address with the server port (against DNS rebinding). `Origin`, when present, must be the server itself or the configured dev origin (`FACTORY_DEV_WEB_ORIGIN`). No CORS headers are sent: in development the Angular dev server proxies `/api` and `/ws`.
- Child processes only through `execFile`/`spawn` with argument arrays.
- Every repo path is resolved with `realpath` and must be inside an allowed root. Worktrees live in the app data folder.
- The app never reads Claude credential files and never passes tokens to the agent.
- Secrets: `.env*` files are denied to agents via repo settings (seed template). Logs redact values that look like keys.
- Every human action and every permission decision goes to `audit_log`.

## 12. Testing

- `packages/engine`: CliDriver event mapping tested against recorded stream-json fixtures. FakeDriver replays fixtures for the rest of the app.
- `apps/server`: Vitest + Fastify inject; git service tested against temporary repos created in the test.
- `apps/web`: component tests for the board, run view and QA; one end-to-end flow with FakeDriver (idea to merged).
- No test needs network or a Claude login.

## 13. Milestones

| # | Milestone | Done when |
|---|---|---|
| M1 | Monorepo skeleton: workspaces, TypeScript strict, lint, Vitest, Angular app shell, Fastify with token auth, Drizzle + first migration, CI workflow | `npm run typecheck`, `npm test`, `npm run build` pass; the app shows a "connected" screen |
| M2 | Projects and repos: CRUD, allowed roots, git status cards | Register a real repo and see its branch and dirty files live |
| M3 | Updates and specs: board, spec editor, approve, worktree + branch creation | An update moves idea → spec_approved with a spec file in its worktree |
| M4 | Engine: driver interface, CliDriver, FakeDriver, fixtures, live Run tab, interrupt, steer, cost | A real run implements a tiny spec, streamed live in the UI |
| M5 | Permission bridge | A command outside the allow list prompts in the UI; approve and deny both work |
| M6 | Diff and git: CodeMirror spike, diff viewer, commit, push, merge, discard, confirmations, review flow (request changes → resume) | An update reaches `merged` from the UI |
| M7 | QA checklist: generation, editing, pass/fail, binding to diff hash, merge gate | Merge stays blocked until QA passes; a code change resets QA |
| M8 | Dogfooding and polish: install `seeds/` into this repo, build the remaining rough edges through the app, record metrics | Five or more real updates done through the app, numbers in the DB |

M1–M3 are built with Claude Code in the terminal. From M4 on, each milestone becomes updates in the app as soon as the needed piece exists.

## 14. Resolved questions (2026-12-16)

1. **Worktrees:** in the app data folder (`<appData>/worktrees/<repoId>/<KEY>`), so repos stay clean.
2. **Push after merge:** a separate button. A local merge never pushes on its own.
3. **Specs:** in the repo at `specs/<KEY>.md`, versioned with the code and visible to the agent.
4. **Editor and diff viewer:** CodeMirror 6 with our own thin Angular wrapper, not Monaco. See [ADR 0005](decisions/0005-codemirror-editor-and-diff.md). A spike at the start of M6 checks it on a large real diff.
