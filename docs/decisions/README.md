# Architecture decision records

One file per decision: context, decision, consequences. To change a decision, add a new ADR that supersedes the old one and mark the old one `Superseded by NNNN`.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-local-first-single-user.md) | Local-first, single user now, multi-user-ready data model | Accepted |
| [0002](0002-stack.md) | Angular + Node/Fastify + SQLite (Drizzle), TypeScript monorepo | Accepted |
| [0003](0003-engine-driver.md) | Claude Code as engine behind a driver interface; CLI driver with own login first | Accepted |
| [0004](0004-human-owned-git-actions.md) | Push, merge and destructive git actions are human-only | Accepted |
| [0005](0005-codemirror-editor-and-diff.md) | CodeMirror 6 for spec editor and diff viewer, own Angular wrapper | Accepted |
| [0006](0006-permission-bridge-over-stdio.md) | The permission bridge answers the CLI over stdio, not through an MCP script | Accepted |
| [0007](0007-merge-into-the-base-branch.md) | Merge into the base branch in its clean checkout, or without a working tree | Accepted |
| [0008](0008-automatic-permissions.md) | Automatic permissions use the CLI's auto mode | Accepted |
| [0009](0009-setup-commands-without-a-shell.md) | Setup commands of new worktrees start without a shell | Accepted |
| [0010](0010-one-lean-session-per-update.md) | One lean session per update: spec and code share it, and the code run writes the checklist | Accepted |
| [0011](0011-multi-repo-updates.md) | Multi-repo updates: a main repo plus linked repos, checked together before the merge | Accepted |
| [0012](0012-project-skills-in-the-app.md) | Project skills are stored in the app and load as a plugin | Accepted |
| [0013](0013-read-only-project-chat.md) | The project chat is read-only and suggests updates | Accepted |
