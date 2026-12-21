# Design: v0.1

Status: draft for review (2026-12-16).

## 1. Goal

Take **one update** from idea to merge **without opening a terminal**. The update is a small change, described by a spec, in one repo or, since CF-7, in a main repo plus linked repos of the same project (ADR 0011).

Done for v0.1 means:
- The author uses the app for their daily work on at least one real project.
- The remaining v0.1 milestones are built through the app itself (dogfooding, §9 M7).

### Non-goals for v0.1
- Rules module, agent catalog, pipelines and an orchestrator chat with tools. Those are v0.2. In v0.1 the repo's own `CLAUDE.md` and `.claude/` files are used as they are. Project skills (ADR 0012) and a read-only chat (ADR 0013) were added to v0.1 on 2026-12-20.
- Parallel runs (v0.3). The data model allows it, but the UI runs one update per repo at a time.
- GitHub PRs, checks and reviews (v0.2). v0.1 pushes branches and merges locally.
- Multi-user, hosting, Agent SDK driver.

## 2. Concepts

| Concept | Meaning |
|---|---|
| **Project** | A group of repos that belong together (e.g. API + web app) |
| **Repo** | A local git repository registered in a project, inside an allowed root folder |
| **Update** | One unit of work: an idea, its spec, its branch, its runs, its QA, its merge. Key like `VBA-12` (project prefix + number). It has a main repo, where its spec and session live, and can link other repos of the project that it changes too (ADR 0011) |
| **Spec** | Markdown in the repo at `specs/<KEY>.md`: goal, acceptance criteria, out of scope, risk. Versioned with the code |
| **Run** | One agent session working on an update (implement, fix after review, etc.). An update can have several runs |
| **Run event** | A normalized event from the driver: message, tool call, tool result, permission request, cost, end |
| **Chat** | A read-only conversation with the agent about a repo. It can suggest updates, each with the other repos it touches; the user checks the repos and creates them |
| **Skill** | Instructions the agent loads only when the task needs them. From the repo, or added to the project in the app |
| **QA item** | One manual check for the author, generated from spec + diff, ticked in the UI |

## 3. Architecture

```
┌──────────────────────── Angular (apps/web) ────────────────────────┐
│ Projects · Project (updates | chat | skills) · Update               │
└──────────────┬──────────────────────────────────┬──────────────────┘
          REST (commands)                    WebSocket (live events)
┌──────────────┴──────────────────────────────────┴──────────────────┐
│ Fastify (apps/server), bound to 127.0.0.1, token auth              │
│  ├── modules: projects, updates, runs, qa, git, chats, skills      │
│  ├── engine (packages/engine): AgentDriver ← CliDriver | Fake      │
│  ├── git service: git CLI through execFile                         │
│  ├── permission bridge: --permission-prompt-tool stdio (ADR 0006) │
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
  /** Start a new session. Output streams until `run.ended`. */
  start(input: StartRunInput): RunHandle;
  /** Continue an existing session (e.g. "fix review comments"). */
  resume(sessionId: string, input: StartRunInput): RunHandle;
}

export interface StartRunInput {
  cwd: string;                 // the update's worktree
  prompt: string;              // first user message, built from the spec and the run kind
  permissionMode: "acceptEdits" | "auto" | "plan";
  model?: string;              // undefined = user's Claude Code default
  maxBudgetUsd?: number;
  appendSystemPrompt?: string; // app-level instructions for this run kind
}

export interface RunHandle {
  readonly output: AsyncIterable<{ events: RunEvent[]; raw: object | null }>;
  sendUserMessage(text: string): Promise<void>; // steer; queued by the CLI while a turn runs
  interrupt(): Promise<void>;                   // stop the current turn; the run stays open
  stop(): Promise<void>;                        // end the session and the process
}
```

A run is one `claude` process. Each user message (the first prompt or a steer message) starts a **turn** that ends with a `result` event from the CLI. When a turn ends and no message is queued, the driver closes stdin and the CLI exits. After an interrupt the run stays open, waiting for a message or Stop.

`RunEvent` is a discriminated union defined with Zod in `packages/shared` (`runs.ts`):

| type | Fields | Shown as |
|---|---|---|
| `run.started` | sessionId, model, cwd, claudeVersion, permissionMode | Header |
| `setup.started` | command | Setup entry, before the agent starts |
| `setup.output` | text | Live output in that entry; sent, not stored |
| `setup.ended` | ok, exitCode, durationMs, error, output (last 20,000 characters) | The entry's result |
| `user.message` | text | The prompt or a steer message |
| `message.delta` | messageId, text | Streaming assistant text |
| `activity` | kind (`thinking`, `tool`), tool | What the agent is doing now, with the elapsed time; sent, not stored |
| `limit` | status (`allowed`, `warning`, `rejected`), window, usedPercent, resetsAt | A warning when the user's plan limit is close |
| `message` | messageId, text, parentToolUseId | Final assistant text block |
| `tool.call` | id, name, input, parentToolUseId | Collapsible tool card (Bash command, file edited, search) |
| `tool.result` | id, ok, summary | Result in the same card |
| `permission.request` | requestId, toolUseId, tool, input, description, reason, rule | Allow once / Always for the update / Deny |
| `permission.resolved` | requestId, decision, by (`user`, `rule`, `timeout`, `cancelled`), always, message | The answer, in the same card |
| `permission.denied` | toolUseId, tool, reason | Denied without asking: deny rules, and anything that would prompt in a `spec` run |
| `usage` | inputTokens, outputTokens, cacheRead, cacheWrite, costUsdEstimate | Live cost counter (per turn) |
| `turn.ended` | reason, text, errors, costUsdEstimate, durationMs, numTurns | End of a turn |
| `run.ended` | reason (`done`, `error`, `interrupted`, `budget`, `stopped`), costUsdEstimate, durationMs, numTurns, exitCode, error | Summary |

An API error, such as the plan's usage limit, ends a turn with the subtype `success` and `is_error: true` (seen in 2.1.351). The driver reports those turns as `error`: `done` means the agent finished. When the limit was used up, the run's end message says when it resets.

Cost: the CLI's `total_cost_usd` is cumulative for the whole session, including turns before `--resume`. The driver takes each turn's cost from `model_usage_since_last_result` and the run's cost is their sum. Under a subscription these are estimates at list prices, not a bill (ADR 0003).

Raw CLI events are stored too (`run_events.raw`), so the UI can be improved later without losing data. Streaming deltas and status pings are not stored raw: the final messages carry the same text.

### 4.2 CliDriver

Command, built as an argument array (never a shell string). The prompt goes through stdin:

```
claude -p
  --output-format stream-json --input-format stream-json --verbose
  --include-partial-messages
  --permission-mode <acceptEdits|auto|plan>      (auto: the "Automatic" setting, ADR 0008)
  --permission-prompts host --permission-prompt-tool stdio   (implement runs: the user answers, §4.3)
  --permission-prompts none                       (spec and qa_gen runs: anything that would prompt is denied)
  --strict-mcp-config --setting-sources project,local   (only the repo's configuration, ADR 0010)
  [--disable-slash-commands]                      (when there are no active skills or commands)
  [--plugin-dir <folder>]                         (the project's active skills, ADR 0012)
  [--settings <json>]                             (no bundled skills; the run's repo skills that are switched off)
  --tools <name>,<name>,...
  --allowedTools <rule> <rule> ...                (one argv element per rule)
  --disallowedTools <rule> <rule> ...
  [--add-dir <worktree>] ...                      (one per linked repo of the update, ADR 0011)
  [--resume <sessionId>] [--model <id>] [--max-budget-usd <n>]
  [--append-system-prompt <text>]
```

Tool rules (`apps/server/src/runs/permissions.ts`, Oscar's call 2026-12-17) let the agent verify and commit its work without the bridge:
- **Allowed:** `git status|diff|log|show|ls-files|rev-parse|add|commit`, `npm test`, `npm run <script>`, `node --test`.
- **Always denied** (ADR 0004; deny wins over allow and over the repo's settings): `git push|merge|rebase|reset|branch|checkout|switch|clean|worktree|remote|tag|update-ref|filter-branch`.
- Anything else that would prompt goes to the user (§4.3). Checked with a real run on 2.1.351 (fixture `permission-rules`): tests ran, the commit landed on the update's branch, `git push` was denied.

- Not `--bare`: bare mode skips the user's login and the repo's hooks.
- What a run loads is in `apps/server/src/runs/profile.ts` ([ADR 0010](decisions/0010-one-lean-session-per-update.md)). The `spec`, `implement` and `fix` runs of an update share one session, so their mode, tools, model and system prompt must be equal: a difference loses the prompt cache.
- `--input-format stream-json` keeps the process open, so the user can send messages to a running agent. Interrupt is a `control_request` with subtype `interrupt` on stdin.
- A multi-repo update (ADR 0011) runs in the main repo's worktree; each linked repo's worktree is added with `--add-dir`. The CLI loads the `.claude/skills`, `.claude/commands` and `.claude/agents` of those folders too, so the profile looks at every worktree of the run, and the skills switched off in any of its repos are off (the CLI switches skills off by name).
- The process runs with `cwd` = the worktree. Its environment is the server's, minus `FACTORY_*` and Claude Code's parent-session markers (`CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`).
- **Contract check.** These flags were checked against `claude --help` of Claude Code 2.1.351 on 2026-12-17 (`TESTED_CLAUDE_VERSION` in `packages/engine`). At startup the server runs `claude --version` and warns if the version differs from the tested one. The event mapping is tested against stream-json recorded from that version in `packages/engine/fixtures/cli-2.1.351/` (text only, tools with a denied command, budget, interrupt, resume with a steer message, tool rules, spec draft in plan mode, and the permission bridge: allow, deny, interrupt while a request waits). The `FakeDriver` runs the real driver over a fake process that replays them.

### 4.3 Permission bridge

When the agent needs approval (a command not on the allow list, for example), the CLI asks the host over the same stdio stream ([ADR 0006](decisions/0006-permission-bridge-over-stdio.md)):

1. The CLI writes a `control_request` of subtype `can_use_tool` (tool, input, description, reason, suggested rules) and waits. The driver maps it to `permission.request`.
2. If the update has a grant for the request's exact rule, the server allows it at once (`by: rule`). Otherwise the Run tab shows the request: **Allow once**, **Always for <KEY>** (only when there is an exact rule) and **Deny**. The Run tab gets an amber dot while a request waits.
3. The answer goes back as a `control_response` on stdin (`allow` with the original input, or `deny` with a message). The driver emits `permission.resolved`; the server writes `run.permission` to `audit_log`.
4. Nobody answers in 10 minutes: denied, with a message to the agent (`by: timeout`). An interrupt cancels a pending request: the CLI sends `control_cancel_request` and ends the turn with `aborted_tools` (`by: cancelled`).
5. "Always" stores the exact rule in `permission_grants`: `Bash(<command>)` for Bash, never a prefix; for other tools the CLI's suggestion when it has no wildcard. Later runs of the update get the grants as `--allowedTools`.

With **Agent permissions** set to "Automatic" in Settings, `implement` and `fix` runs use the CLI's auto mode, which checks each action instead of asking; what it does not decide still comes through this bridge ([ADR 0008](decisions/0008-automatic-permissions.md)).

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
| idea → spec_draft | User clicks "Write it myself" or "Draft with agent" | Branch `factory/<KEY>-<slug>` and worktree created from the base branch; skeleton `specs/<KEY>.md` written in the worktree, seeded with the idea's notes. "Draft with agent" then starts a `spec` run (below) |
| spec_draft → spec_draft | User clicks "Draft with agent" (confirmation: the new draft replaces the file) | Run of kind `spec` in the worktree: the mode of the code runs, with edits, scripts and commits denied by rules and only read-only git allowed. The prompt carries the idea's notes and the current spec. When the run ends `done`, the server writes the text inside the last `<spec></spec>` of the agent's answer to `specs/<KEY>.md`; with no such block the file is kept and the run's end message says why. The agent can add `<questions></questions>`: the Spec tab shows them with a box to answer, and the answer goes on from the draft in the same session (a new one after 55 minutes). The update stays in spec_draft for the user to edit and approve. While a run is active, saving, approving and discarding the spec are refused, and the editor is read-only |
| spec_draft → spec_approved | User clicks Approve | The client sends the hash of the spec it showed; the server refuses if the file on disk differs. Hash saved; saving a different spec later sends the update back to spec_draft. The value of the spec's `**Risk:**` line becomes the update's risk; a line without one valid value leaves the risk as it was |
| spec_approved → running | User clicks Run | Refused if the spec on disk is not the approved one, or another run is working in the same repo. Run of kind `implement` in the update's worktree. If the repo has a setup command and no `implement` or `fix` run of the update has a session yet, the server runs it in the worktree first ([ADR 0009](decisions/0009-setup-commands-without-a-shell.md)). The agent starts only if it exits with code 0, and its first message says the command already ran. The first run continues the session of the last draft if it ended less than 55 minutes ago. If the last `implement` or `fix` run did not finish, the new run resumes its session and tells the agent to continue; "Start over" starts a new session in the same worktree |
| running → in_review | An `implement` run ends with `done` | `agent_done` is passed through at once: the diff is ready in the Diff tab. (In a repo with the seeds installed, the Stop hook keeps the run going until its checks pass. This repo uses `.claude/hooks/quality-gate.mjs`.) |
| running → spec_approved | Run ends any other way (`error`, which includes the usage limit, `budget`, `stopped`, a failed setup command, or the server restarted during the run) | The run keeps its events and reason; the user can continue it. A failed or stopped setup runs again on the next try. Discard is refused while a run is active |
| in_review → running | User clicks "Request changes" with a comment | Run of kind `fix` that resumes the agent's last session with the comment (a new session with the spec if there is none). When it ends, however it ends, the update is back in in_review |
| in_review → in_review | User commits from the Diff tab | Commits everything in the worktree with the user's git identity. A commit in ready_to_merge also sends the update back to in_review |
| in_review → qa | User clicks "Approve code" | Refused while the worktree has uncommitted changes. QA is bound to the approved code (§7). With no checklist yet and high risk, a `qa_gen` run writes it; otherwise the items are kept and go back to pending. If the code is the one QA already passed, the update goes straight to ready_to_merge |
| qa → running | User fails one or more items with a note, then clicks "Send failures to the agent" | One run of kind `fix` with every failed item and its note. It resumes the last session that wrote code (`implement` or `fix`). When it ends, however it ends, the update is back in in_review |
| qa → ready_to_merge | Last item passed, or "Finish QA" on an empty checklist (confirmation: nobody checked the change by hand) | Failing, resetting or adding an item takes the update back to qa |
| qa, ready_to_merge → qa | The code changed after approval (e.g. a commit made outside the app) and the user clicks "Approve code" again | Merge and QA results are refused until then. Every item goes back to pending |
| ready_to_merge → merged | User clicks Merge, confirms | Merge commit into the base branch, in its clean checkout or without a working tree ([ADR 0007](decisions/0007-merge-into-the-base-branch.md)); conflicts change nothing. Worktree removed, branch kept. Pushing the base branch is a separate button. If the server stops halfway (in watch mode, merging its own code restarts it), the next start records the merge and finishes the cleanup |

Commits: the agent commits on its branch during the run, following the repo's `CLAUDE.md`. The user can also commit from the UI (stage files, edit the message the agent proposed).

## 6. Git service

All through the `git` CLI with `execFile`, inside allowed roots.

| Operation | Who | Notes |
|---|---|---|
| status, branches, log, diff (`base...branch`) | App | Polled when a repo view is open, and after each run event that touched files |
| create branch + worktree | App | When the spec starts, in the main repo and in every linked repo, or in none; worktrees under `<appData>/worktrees/<repoId>/<KEY>` |
| commit | Agent or user | User commits show a diff summary first |
| push branch | User | Confirmation shows remote, branch, commits |
| diff | App | Merge base with the base branch to the worktree, committed or not, untracked files included; per file, both sides for the merge view (binary files and files over 1 MB are not sent). Only paths of the diff can be read |
| push branch / push base | User | `git push --set-upstream <remote> refs/heads/<b>:refs/heads/<b>`, never forced. The remote is `origin`, else the first one. The base branch only after the merge |
| merge into base | User | Disabled until `ready_to_merge`; ADR 0007. Every repo of the update is checked before any is merged (ADR 0011). Conflicts: nothing changes, the files are listed |
| discard update | User | Removes worktree, keeps branch |

Never: force push, branch deletion of unmerged work, `reset --hard` on user branches.

## 7. Manual QA checklist

- Written by the agent that wrote the code: its last message ends with the list as JSON in `<qa></qa>`, validated with Zod when the run ends. A `fix` run writes a new list only when the checks change; it replaces the agent's items and keeps the user's.
- With high risk, a separate `qa_gen` run writes it when the update first enters `qa` (ADR 0010). The same run answers Generate and Regenerate (confirmation: the list is replaced) at any risk. It is read-only, in plan mode, reads the spec and the diff and returns JSON validated with `--json-schema`, then again with Zod. The list in both cases:
  `{ items: [{ title, steps: string[], expected, source: "criterion" | "diff", risk: "low" | "medium" | "high" }] }`
- Rules for the generator: one item per acceptance criterion that needs a human eye; extra items for risky areas in the diff (auth, money, migrations, UI changes); no items for things tests already prove.
- The user can edit, add or delete items. Each item can be passed or failed with a note.
- If there is no valid checklist, the QA tab says why; the user adds items by hand or regenerates.
- The checklist is bound to the approved code: `updates.diff_hash_qa` is the git tree of the branch's `HEAD`, so commits that leave the same code keep the results. If the code changes, approving it again resets every item to pending, keeping the items and notes. Merge compares the tree once more.

## 8. Data model (SQLite, Drizzle)

All owned tables have `user_id` (ADR 0001). Timestamps omitted below.

| Table | Key columns |
|---|---|
| `users` | id, name |
| `settings` | user_id, allowed_roots (json), default_model, worktrees_dir, auto_permissions |
| `projects` | id, user_id, name, key_prefix (unique per user), next_number |
| `repos` | id, project_id, path, base_branch, name, setup_command (null = none) |
| `updates` | id, project_id, repo_id (the main repo), key, title, state, risk, branch, worktree_path, spec_path, spec_hash_approved, diff_hash_qa |
| `update_repos` | id, update_id, repo_id, branch, worktree_path (the linked repos of an update, ADR 0011) |
| `runs` | id, update_id, kind (`spec`, `implement`, `fix`, `qa_gen`), session_id, model, status, cost_usd_estimate, duration_ms, num_turns, claude_version |
| `run_events` | id, run_id, seq, type, payload (json), raw (json) |
| `permission_grants` | id, update_id, rule (exact allow rule from "always for this update"; decisions themselves are run events and `audit_log` entries) |
| `qa_items` | id, update_id, title, steps (json), expected, source, risk, status, note |
| `chats` | id, project_id, repo_id, title, session_id |
| `chat_turns` | id, chat_id, prompt, answer, steps (json), proposals (json, with the linked repos the agent named and the created update), status, model, cost_usd_estimate, new tokens |
| `audit_log` | id, user_id, actor (`user` or run id), action, target, details (json) |

The skills added to a project are files in the data folder (`skills/`), not rows.

Metrics for v0.3 come from these tables; nothing extra is needed to start measuring.

## 9. Screens

1. **Projects:** list, create project (name, key prefix suggested from the name, fixed after creation), add repos through a folder browser served by the server and limited to the allowed roots; git repos are marked and only a repo's top folder can be added. "Add all" adds every git repo directly inside a folder.
2. **Project:** three tabs. Oscar works on one update at a time, so the page answers "what now", not "what is in each state" (2026-12-20).
   - **Updates:** Now (the update in progress, its stage and one button for the next step), Next (other open ones and ideas), Done (the last 5 merged with cost and date, the rest on demand, discarded behind a toggle), a box to ask the agent, the repos in one line each (details and setup command on demand) and the danger zone.
   - **Chat:** conversations with the agent, live, with the files it read, the cost of each message and cards to create the updates it suggests. In a project with more repos, each card has the other repos checked that the agent says the update touches; the user changes them before creating it.
   - **Skills:** the project's skills with a switch, New skill, and a search with suggestions for what the project uses. `+` opens the skill to read it before adding it.
3. **Update:** a header (key, title, state, risk, branch, linked repos, cost so far) and tabs. While the update is an idea, its linked repos can be changed:
   - **Spec:** markdown editor and preview, "Draft with agent", the agent's questions and a box to answer them, Approve.
   - **Run:** what each run was for (spec draft, implementation, fix, QA checklist) and the next step, the setup command with its live output, live event stream with tool cards, cost counter, message box to steer, Interrupt, Stop, permission prompts.
   - **Diff:** files changed, unified or split diff (CodeMirror 6, ADR 0005), commit box, review (Request changes / Approve code). Gone after the merge, with the worktree.
   - **QA:** checklist with pass/fail and notes (backtick pairs show as inline code, no other markdown), add/edit/delete, Regenerate, Send failures to the agent, Finish QA when empty.
   - **Merge:** the last step, opened when QA passes: Push branch, Merge into base (or why it is blocked), and Push base after the merge. Each one behind a confirmation. Discard is below the tabs.
   - **Metrics:** total time from the start of the spec to the merge, agent time, fix runs, QA checks (now, and failed at least once), and runs, cost, new tokens, points of the 5-hour limit, turns and agent time by run kind, and the skills the agent used. Read from `runs`, `run_events`, `qa_items` and `audit_log`; a figure the logs do not have shows why, never 0. In every state but `idea`.
4. **Settings:** allowed roots, worktrees folder, default model, agent permissions (ask or automatic), detected `claude` version and login status (`claude auth status`, read-only).

## 10. API (first cut)

REST under `/api`, JSON validated with Zod from `packages/shared`:

```
GET/POST        /projects
GET/PATCH/DELETE /projects/:id          (DELETE unregisters; files on disk untouched)
POST            /projects/:id/repos
POST            /projects/:id/repos/scan { path }   (adds every git repo directly inside the folder)
PATCH/DELETE    /repos/:id              (PATCH { setupCommand: string|null }; DELETE unregisters, files on disk untouched)
GET             /repos/:id/status
GET             /fs/list?path=          (folder picker, limited to allowed roots)
GET             /system/claude          (CLI version and login state, no account details)
GET/POST        /projects/:id/updates   (POST { title, repoId, notes?, linkedRepoIds? })
GET/PATCH       /updates/:id            (PATCH { title, notes, risk, linkedRepoIds }; linkedRepoIds only while an idea)
POST            /updates/:id/spec/start | /spec/draft | /spec/approve
GET/PUT         /updates/:id/spec
POST            /updates/:id/run
GET             /updates/:id/diff | /diff/file?path=   (files from the merge base; both sides of one file)
GET             /updates/:id/git   (remote, unpushed commits, where the base is checked out: for the confirmations)
POST            /updates/:id/review/approve | /review/request-changes { comment }
GET             /updates/:id/runs | /updates/:id/runs/:runId   (run + stored events)
POST            /updates/:id/runs/:runId/message | /interrupt | /stop
POST            /updates/:id/runs/:runId/permissions/:requestId   { decision: allow|deny, always }
GET             /updates/:id/diff
POST            /updates/:id/commit { message } | /push { target: branch|base } | /merge
POST            /updates/:id/discard   (removes the worktree, keeps the branch)
GET             /updates/:id/qa   (items, whether a run is writing them, whether they match the code)
POST            /updates/:id/qa/generate | /qa/complete | /qa/send-failures
POST            /updates/:id/qa/items
PUT/DELETE      /updates/:id/qa/items/:itemId
POST            /updates/:id/qa/items/:itemId/result   { status: pending|passed|failed, note }
GET             /updates/:id/metrics   (time, runs by kind and QA; a missing figure is null with its reason)
GET/POST        /projects/:id/chats   ({ repoId, text } starts one)
GET/DELETE      /chats/:id
POST            /chats/:id/messages { text } | /chats/:id/stop
POST            /chats/:id/turns/:turnId/proposals/:index   { linkedRepoIds? }   (creates the suggested update; without linkedRepoIds, the agent's)
GET             /projects/:id/skills | /projects/:id/skills/candidates   (stack and what can be added)
POST            /projects/:id/skills/add { id, hash }   (the hash of what the user read)
GET/PUT/PATCH/DELETE /projects/:id/skills/:name   (read, write one's own with { create }, switch { enabled, repoId }, remove)
GET             /skills/candidate?skill=   (everything a skill brings, before adding it)
POST            /skills/catalog   (downloads Anthropic's public skills)
GET             /settings  PATCH /settings
```

WebSocket `/ws`: the client sends `{ type: "subscribe", topic: "update:<id>" }` (and `unsubscribe`). The server sends `run.event` (a `RunEvent` with its `seq`; `null` for streaming deltas and setup output, which are not stored) and `run.changed` (the run row). The client loads stored events over REST and merges live ones by `seq`. Topic `project:<id>` sends `project.changed` when a run starts or ends. Topic `chat:<id>` sends `chat.turn` (the whole turn) and `chat.delta` (text being written).

## 11. Security (local, single user)

- Bind `127.0.0.1` only. Random access token created on first launch, stored in the app data folder (`access-token`, mode 600).
- The server prints a sign-in link with `?token=...`. The UI exchanges it once (`POST /api/session`) for an `HttpOnly; SameSite=Strict` cookie that carries the token, then removes it from the address bar. REST and WebSocket both require the cookie; only `GET /api/health` and `POST /api/session` are public.
- `Host` must be the loopback address with the server port (against DNS rebinding). `Origin`, when present, must be the server itself or the configured dev origin (`FACTORY_DEV_WEB_ORIGIN`). No CORS headers are sent: in development the Angular dev server proxies `/api` and `/ws`.
- Child processes only through `execFile`/`spawn` with argument arrays.
- A repo's setup command runs on the user's machine with the user's rights, and is trusted like the repo: `npm ci` also runs its install scripts. Only the user can set it, from the project page; it is never read from repo files. It is one program name plus plain arguments, checked when saved and again when run. The program is looked up only in absolute `PATH` folders outside the worktree and started by absolute path, never through a shell (ADR 0009). Changes and results go to `audit_log`.
- Every repo path is resolved with `realpath` and must be inside an allowed root. Worktrees live in the app data folder.
- A skill is trusted like the repo. The user reads it before adding it, the server checks that it did not change since, and one with links inside is refused. Its `allowed-tools` are shown as a warning; deny rules win over them (ADR 0012). The skills of a repo are read only if they are inside the allowed roots.
- The app never reads Claude credential files and never passes tokens to the agent.
- Secrets: `.env*` files are denied to agents via repo settings (seed template). Logs redact values that look like keys.
- Every human action and every permission decision goes to `audit_log`.

## 12. Testing

- `packages/engine`: CliDriver event mapping tested against recorded stream-json fixtures. FakeDriver replays fixtures for the rest of the app.
- `apps/server`: Vitest + Fastify inject; git service tested against temporary repos created in the test.
- `apps/web`: component tests for the project page, chat, skills, run view and QA; one end-to-end flow with FakeDriver (idea to merged).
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
