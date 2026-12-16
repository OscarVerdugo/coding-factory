# coding-factory

A local control center for software development with AI coding agents.

Instead of driving Claude Code from the terminal, you manage everything from one web app:

- projects and their repos;
- the rules agents must follow;
- updates, from idea to merge;
- live agent runs;
- diffs and git operations;
- a manual QA checklist before each merge;
- an orchestrator chat that helps plan and coordinate the work.

The engine underneath is Claude Code itself, so agents keep the same harness quality (tools, context management, `CLAUDE.md`, skills, subagents, hooks). The app adds process on top: specs, quality gates, review, QA and measurement.

> Status: **design phase**. No code yet. Start with [`docs/design-v0.1.md`](docs/design-v0.1.md).

## Why

Agents write code fast. The bottleneck moves to everything around the code: clear specs, consistent rules, review, manual testing, git hygiene, and knowing what each change cost. This project turns that into a repeatable, measured workflow.

## Planned features

| Version | Scope |
|---|---|
| v0.1 | Projects and repos, updates board, spec editor, one agent run per update with live view, diff viewer, branch, commit, push, merge, manual QA checklist |
| v0.2 | Rules (soft rules compiled to `CLAUDE.md`, hard rules compiled to hooks and permissions), agent catalog, pipelines, skills library, orchestrator chat |
| v0.3 | Parallel lanes in git worktrees, metrics dashboard, rules learned from review feedback, agent evals (same spec, different configs, compared) |

Later: idea inbox, conflict prediction, per-task budgets, notifications, MCP integrations (Sentry, Linear), audit log UI, Agent SDK driver with API keys, multi-user.

Details: [`docs/roadmap.md`](docs/roadmap.md).

## Stack

Angular (UI), Node.js + Fastify (local server), SQLite (Drizzle ORM), TypeScript strict across the monorepo. Agent engine: the `claude` CLI behind a driver interface. See [`docs/decisions/`](docs/decisions/).

## Docs

| File | Contents |
|---|---|
| [`docs/vision.md`](docs/vision.md) | Problem, users, modules, ideas |
| [`docs/design-v0.1.md`](docs/design-v0.1.md) | Architecture, data model, engine driver, screens, milestones |
| [`docs/roadmap.md`](docs/roadmap.md) | Versions and backlog |
| [`docs/engine-quality-and-cost.md`](docs/engine-quality-and-cost.md) | Why Claude Code as the engine, auth modes, token cost and how to keep it down |
| [`docs/decisions/`](docs/decisions/) | Architecture decision records |
| [`docs/related/voice-booking-agent.md`](docs/related/voice-booking-agent.md) | First project to be built with the factory |
| [`seeds/`](seeds/) | Starting templates (CLAUDE.md, spec template, Stop hook, reviewer agent, CI) that the app will install into repos |

## License

MIT (to be added with the first code commit).
