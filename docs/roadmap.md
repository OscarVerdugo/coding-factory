# Roadmap

Progress is tracked by completed milestones, not by dates.

## v0.1: one update, end to end, without the console

Milestones are defined in [`design-v0.1.md`](design-v0.1.md#13-milestones).

- Projects and repos with live git status
- Project page with the update in progress, what is next and what is done, and a spec editor (markdown, from the template in `seeds/repo-template/specs/TEMPLATE.md`). M3 ships a plain-text editor; markdown preview and "Draft with agent" come with M4
- Engine driver interface + CLI driver (user's own Claude login)
- Live run view: messages, tool calls, cost, interrupt, permission prompts answered in the UI
- Diff viewer, branch, commit, push, merge (push and merge behind confirmation)
- Manual QA checklist generated from spec + diff, blocking merge
- Multi-repo updates: a main repo plus linked repos of the project, checked together before the merge (ADR 0011)
- Read-only chat about a project that can suggest updates, with the repos each one touches (ADR 0013)
- Project skills: suggest, search, add, switch off (ADR 0012)
- Dogfooding: the app is used to build its own remaining v0.1 milestones

## v0.2: rules, agents, skills, orchestrator

- Rules module: soft rules compiled to `CLAUDE.md`, hard rules compiled to `.claude/settings.json` hooks and permissions; scope by project, repo, folder
- Agent catalog (role, model, effort, tools, permissions, skills) compiled to `.claude/agents/*.md`
- Pipelines (ordered roles per update type and risk)
- Orchestrator chat: the project chat with tools over the app's own API
- Docs module: proposed doc updates after merge
- GitHub integration through `gh`: PRs, checks, reviews

## v0.3: scale and learning

- Parallel lanes in git worktrees
- Metrics dashboard: cost per merged update, CI first pass, review rounds, defects after merge, minutes of human time
- Rules learned from review feedback
- Agent evals: same spec, different configurations, compared side by side

## Later

- Agent SDK driver with API key (`systemPrompt: { type: "preset", preset: "claude_code" }`), required for multi-user
- Multi-user: auth, per-user API keys, sandboxed agent execution on a server, Postgres
- Idea inbox, conflict prediction, per-update budgets, notifications, MCP integrations (Sentry, Linear), audit log UI
