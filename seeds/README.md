# Seeds

Starting material copied from a study lesson on coding factories (2026-12-16). The app will install these files into repos and later generate them from its Rules and Agents modules (v0.2).

| Path | What it is |
|---|---|
| `repo-template/CLAUDE.md` | Example repo instructions: commands, architecture rules, definition of done |
| `repo-template/specs/TEMPLATE.md` | Spec template: goal, acceptance criteria, out of scope, risk |
| `repo-template/specs/BOOK-12.md` | Example spec |
| `repo-template/.claude/settings.json` | Permissions (no push, no `.env`) and hooks |
| `repo-template/.claude/hooks/quality-gate.sh` | Stop hook: blocks "done" while typecheck or tests fail |
| `repo-template/.claude/agents/reviewer.md` | Read-only reviewer subagent: diff against spec |
| `repo-template/.github/workflows/ci.yml` | CI: lint, typecheck, tests |
| `repo-template/.github/workflows/claude.yml` | Claude Code GitHub Action triggered from issues and comments |
| `parallel-run.sh` | Prototype: parallel headless runs in git worktrees |
| `metrics.py` | Prototype: weekly report from a CSV task log (replaced by the app's DB in v0.3) |

This repo runs an adapted copy in its own `.claude/`: the hooks are Node scripts (they also work on Windows without bash), the quality gate skips read-only runs and unchanged code, and a `PreToolUse` hook enforces ADR 0004.
