# Vision

## Problem

Today the workflow is: Claude Code in a terminal, a few instructions in `CLAUDE.md` (docs to generate, things never to do, what to do in specific cases), and everything else in the developer's head. That works for one task at a time, but:

- Specs, rules, review and manual testing are not written down in one place.
- Git operations, task status and agent progress are spread across terminals, editors and GitHub.
- There is no record of what each change cost, how often it passed CI first time, or how many review rounds it needed.
- Specialized agents and skills (security, testing, UI design) exist but are not organized or reused across projects.

## Goal

One local web app where a developer manages projects end to end with AI agents, without the console:

1. Connect repos to a project.
2. Turn ideas into specs, specs into agent runs, runs into reviewed, manually tested, merged updates.
3. Manage rules, agents and skills per project.
4. See progress and cost live, and learn from the numbers.
5. Talk to an orchestrator agent that helps plan, launch and track the work.

## Users

- **Now:** a single developer (the author), running the app on their own machine.
- **Later:** multiple users. Each user brings their own API key; agents run in sandboxes on a server. The data model includes user ids from day one so this does not require a rewrite.

## Principles

1. **Claude Code is the engine, not something to rebuild.** The app orchestrates the existing harness, so code quality stays at least where it is today.
2. **Humans own what; agents own most of how.** Specs, approvals, push and merge are human actions.
3. **Hard gates over hopeful instructions.** Anything that must never happen becomes a hook or a permission, not a sentence in a prompt.
4. **Measure per completed update**, not per request. Cost, CI first pass, review rounds, defects after merge.
5. **Small updates, fresh sessions.** Quality and cost both get worse in long, wandering sessions.

## Modules

| Module | What it does | What makes it more than CRUD |
|---|---|---|
| Projects and repos | A project groups one or more local or GitHub repos | Per-repo status at a glance: branch, uncommitted changes, open PRs, CI |
| Rules | Enable or disable rules per project, repo or folder | **Soft** rules compile to `CLAUDE.md`; **hard** rules compile to hooks and permissions the agent cannot ignore |
| Docs | Generate and update README, ADRs, API docs, changelog | After each merge an agent proposes doc changes as a diff to approve |
| Updates | Board: idea, spec, running, review, QA, merged | Each update links its spec, branch, PR, cost and agent transcript |
| Manual QA checklist | The checks the developer runs by hand before merging | Generated from the spec's acceptance criteria and the diff; merge is blocked until it is complete |
| Git | Branches, commits, push, PR, merge | Diff viewer; agent proposes commit messages; push and merge are always human clicks |
| Orchestrator chat | An agent with tools over everything above | Creates specs, launches agents, reports status, proposes updates; irreversible actions need a click |
| Agents | Catalog of roles (spec-writer, implementer, test-writer, reviewer, security, UI designer, docs) | Each role has its own model, effort, tools, permissions and skills |
| Pipelines | Chains such as spec, implement, tests, review, security | Chosen by risk and type of update |
| Skills | Library: security, testing, UI design, Angular, Node, DB migrations | Enabled per project; each run shows which skills were used |

## Ideas that make it stand out

Selected for v0.3:
- **Rules learned from feedback.** When a review is rejected or an agent is corrected, the orchestrator detects the pattern and proposes a new rule, added with one click.
- **Agent evals.** Run the same spec with different configurations (model, skills, prompt) and compare cost, CI first pass and review rounds.

Backlog (wanted, not scheduled):
- Live run view with pause, interrupt and permission prompts answered in the UI (the basic version ships in v0.1).
- Idea inbox: the orchestrator scans repos (TODOs, missing tests, outdated dependencies, recurring errors) and drafts specs.
- Parallel lanes with conflict prediction: warn when two updates will touch the same files.
- Budget per update: stop the agent at a cost or turn limit.
- Notifications to the phone when an update needs approval or finished.
- MCP integrations: GitHub first, then Sentry (error to spec) and Linear.
- Audit log: who did what (human or which agent), with which permissions, which commands ran.
