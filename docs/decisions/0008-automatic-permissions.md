# 0008: Automatic permissions use the CLI's auto mode

Status: Accepted (2026-12-19). Adds an option to ADR 0006. Changed by ADR 0010: `spec` runs use the mode of the code runs, read-only through deny rules.

## Context
Runs that write code ask the user for every command outside the allow list (ADR 0006). Agents often write one-off scripts and long command chains: none has a rule that could match the next one, so "always for this update" does not help and the run stops to wait. Oscar asked for a setting that lets runs go on without him (2026-12-19).

## Options considered

| Option | Strengths | Weaknesses |
|---|---|---|
| **`--permission-mode auto`** | Claude Code's own check reviews each action and can block it; deny rules still apply; nothing new to maintain | The check can be wrong in both directions; needs an account and model that offer it |
| The server answers "allow" to every request | Simple, never waits | Nothing reviews the action: a prompt injection in a file the agent reads would run on the user's machine |
| `bypassPermissions` | Never waits | No checks at all; the CLI recommends it only for sandboxes without internet |
| A longer allow list | Predictable | Interpreters and command chains cannot be listed safely |

## Decision
- A setting, **Agent permissions**: "Ask me" (default) or "Automatic". With "Automatic", `implement` and `fix` runs start with `--permission-mode auto` instead of `acceptEdits`. It applies to the next run, and the change is in `audit_log`.
- The permission bridge stays on: what auto mode hands back to the user still shows in the Run tab, with the same timeout.
- The deny rules of ADR 0004 are passed in both modes. `spec` and `qa_gen` runs stay read-only in plan mode.

## Consequences
- Checked with `claude` 2.1.353 in a throwaway repo: an inline Node script and a shell loop ran without asking, and `git push` was denied.
- Auto mode is not a sandbox. Settings says to use it with repos you trust.
