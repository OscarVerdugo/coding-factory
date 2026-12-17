# 0006: The permission bridge answers the CLI over stdio, not through an MCP script

Status: Accepted (2026-12-17). Changes design-v0.1 §4.3, which planned an MCP script.

## Context
When the agent wants a tool use that its rules do not allow (a command outside the allow list, for example), someone has to answer. Until M5 nobody did: `--permission-prompts none` denied it. M5 lets the user answer in the Run tab.

The design planned a small stdio MCP server started by the CLI from a generated `--mcp-config`, named in `--permission-prompt-tool`, forwarding each request to the app's server over localhost with the access token.

`claude` 2.1.351 also accepts `--permission-prompt-tool stdio` with `--permission-prompts host`. The CLI then sends each request as a `control_request` of subtype `can_use_tool` on the stream-json stdout the driver already reads, and takes the answer as a `control_response` on stdin. This is how the Agent SDK answers permissions.

## Options considered

| Option | Strengths | Weaknesses |
|---|---|---|
| **stdio control protocol** | No extra process or script; no localhost hop; the access token never leaves the server; requests and answers are in the run's own stream, in order with its events | The control messages are a CLI contract, so they are covered by fixtures like the rest of stream-json |
| MCP script (`--mcp-config`) | Documented MCP interface | One more process per run; the token is passed to a child process; the request crosses localhost and is matched back to the run by hand |

## Decision
Use the stdio control protocol (Oscar's call, 2026-12-17).

- `implement` runs pass `--permission-prompts host --permission-prompt-tool stdio`. `spec` runs stay at `--permission-prompts none`: they only read.
- The driver maps `can_use_tool` to `permission.request`, answers with `answerPermission`, and emits `permission.resolved` for every outcome: the user, an "always" rule of the update, the timeout, or cancelled (the CLI sends `control_cancel_request` when the turn is interrupted).
- **Always for this update** stores the request's exact rule, never a prefix (Oscar's call, 2026-12-17). For Bash the rule is built from the literal command (`Bash(<command>)`); for other tools it is the CLI's suggestion when it has no wildcard. Rules live in the `permission_grants` table, not in the repo. They answer matching requests in the same run and are passed to later runs of the update as `--allowedTools`.
- **Timeout:** a request nobody answers in 10 minutes is denied, with a message to the agent (Oscar's call, 2026-12-17).
- Deny rules (ADR 0004) still win: the CLI denies them without asking the host, so they never reach the user as a question.

## Consequences
- Checked against 2.1.351 with fixtures `permission-allow`, `permission-deny` and `permission-interrupt`, and with a real run through the server: the request reached the API, "always" was stored, the command ran, `git push` was denied without asking.
- The bridge works only while the run's process is alive. A server restart ends the run (as before), and its pending requests with it.
- Every decision is a run event and an `audit_log` entry (`run.permission`); there is no separate decisions table.
