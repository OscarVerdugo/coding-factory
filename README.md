# coding-factory

A local control center for software development with AI coding agents.

Instead of driving Claude Code from the terminal, you manage everything from one web app:

- projects and their repos;
- the rules agents must follow;
- updates, from idea to merge;
- live agent runs;
- diffs and git operations;
- a manual QA checklist before each merge;
- a chat with the agent that can suggest the next updates;
- the skills each project uses.

The engine underneath is Claude Code itself, so agents keep the same harness quality (tools, context management, `CLAUDE.md`, skills, subagents, hooks). The app adds process on top: specs, quality gates, review, QA and measurement.

> Status: **v0.1 in progress**. The whole flow of an update works and the app is used to build itself. History: [`docs/status.md`](docs/status.md). Design: [`docs/design-v0.1.md`](docs/design-v0.1.md).

## Why

Agents write code fast. The bottleneck moves to everything around the code: clear specs, consistent rules, review, manual testing, git hygiene, and knowing what each change cost. This project turns that into a repeatable, measured workflow.

## Planned features

| Version | Scope |
|---|---|
| v0.1 | Projects and repos, project chat that suggests updates, project skills, spec editor, one agent run per update with live view, diff viewer, branch, commit, push, merge, manual QA checklist |
| v0.2 | Rules (soft rules compiled to `CLAUDE.md`, hard rules compiled to hooks and permissions), agent catalog, pipelines, orchestrator chat with tools |
| v0.3 | Parallel lanes in git worktrees, metrics dashboard, rules learned from review feedback, agent evals (same spec, different configs, compared) |

Later: idea inbox, conflict prediction, per-task budgets, notifications, MCP integrations (Sentry, Linear), audit log UI, Agent SDK driver with API keys, multi-user.

Details: [`docs/roadmap.md`](docs/roadmap.md).

## Stack

Angular (UI), Node.js + Fastify (local server), SQLite (Drizzle ORM), TypeScript strict across the monorepo. Agent engine: the `claude` CLI behind a driver interface. See [`docs/decisions/`](docs/decisions/).

## Getting started

Requirements: Node.js `^22.22.3`, npm 10 or later, git, and the `claude` CLI signed in with your own account (needed from M4). Works on Windows, macOS and Linux; install dependencies on the same OS that runs the app (native modules).

```bash
npm install
npm run build        # builds the Angular app into apps/web/dist
npm start            # starts the server on http://127.0.0.1:4317 and prints a sign-in link
```

Open the printed link once. It carries a local access token, which the app exchanges for an HttpOnly cookie and removes from the address bar.

Development, in two terminals:

```bash
npm run dev:server   # Fastify with reload; prints a link for http://localhost:4200
npm run dev:web      # Angular dev server, proxies /api and /ws to the server
```

Checks (also run in CI): `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`, `npm run build`.

Data lives in `~/.coding-factory` (override with `FACTORY_DATA_DIR`; port with `FACTORY_PORT`).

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

[MIT](LICENSE)
