# 0010: One lean session per update

Status: Accepted (2026-12-20). Changes the session and mode of `spec` runs (ADR 0008).

## Context
Work through the app used the plan's 5-hour limit too fast. In the 17 runs stored until 2026-12-20, about 70% of the estimated cost was context sent for the first time (cache writes), 22% was output and 10% cache reads. Spec, code and QA were three sessions: each one started at 32,000 to 44,000 tokens and read the repo again.

Checked with `claude` 2.1.353 on Haiku, 2026-12-20:
- The start of a session went from 42,965 tokens to 27,279 without the user's own settings, plugins and MCP servers, and to 12,587 without skills and with four tools.
- Resuming a session in another permission mode (plan, then `acceptEdits` or `auto`) lost the cache of the conversation. In the same mode it was kept.
- Deny rules with a path (`Edit(//**)`) blocked every edit and kept the cache, in both modes. Shell writes were denied too.

## Decision
- **Same session for the spec and the code.** The first `implement` run resumes the session of the last draft. The user can answer a draft, its questions included, and the agent goes on in that session.
- **Same start for all runs of that session:** permission mode, tools, model and system prompt. What is special to a step goes in its message. `spec` runs are read-only through deny rules, not plan mode.
- **Only while the cache is warm.** The CLI caches for 1 hour. 55 minutes after the draft, the app starts a new session with the approved spec: loading the old conversation again costs about the same, and the next requests are longer.
- **Lean start.** Runs load the repo's settings, hooks and `CLAUDE.md`, not what the user installed for themselves. Skills and the `Agent` tool are on only if the repo has its own. Without a model in the app's settings, runs use `opus`.
- **The agent that wrote the code ends with the QA checklist** (`<qa>` JSON, checked with Zod). With high risk a separate `qa_gen` run writes it instead: who wrote the code is worse at seeing its faults (Oscar's call, 2026-12-20).

## Consequences
- MCP servers, web tools and personal skills are not available in runs, the repo's `.mcp.json` included. If a repo needs one, it has to become a setting.
- Read-only by rules is weaker than plan mode: in "Automatic", the CLI's own check decides on commands that no rule names. The work stays in the update's worktree, and the diff shows any stray file.
- A smaller model for the spec alone would lose the cache, so it was not done.
- The real saving per update has to be read in the Metrics tab (new tokens and points of the 5-hour limit), not assumed from these tests.
