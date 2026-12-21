# 0012: Project skills live in the app, and load as a plugin

Status: Accepted (2026-12-20). Moves the skills library from v0.2 to v0.1. Extends the lean start of ADR 0010.

## Context
Runs load only the repo's own skills (ADR 0010), so without skills in the repo the agent had none. Oscar wants to find skills that fit a project, add them with one click and switch them off.

Checked with `claude` 2.1.353 on Haiku, 2026-12-20:
- `--plugin-dir` works with the lean start: the skill is listed as `factory:<name>` and the agent uses it.
- The start of a session in plan mode had 8,536 tokens without skills and 9,359 with them when `disableBundledSkills` is set. With the CLI's own skills it had 11,993.
- `skillOverrides: { "<name>": "off" }` switches off a skill of the repo without touching its files.

## Decision
- **Added skills are stored in the app's data folder, per project**, not in the repos: adding one never creates changes to commit. The active ones are given to each run and chat as a plugin.
- **Skills of the repo** (`.claude/skills`) are listed too and can be switched off for the app. One that links to a place outside the allowed roots is named but not read. Their files are not changed.
- **Linked repos of a multi-repo update (ADR 0011).** The CLI loads the `.claude/skills`, `.claude/commands` and `.claude/agents` of every folder given with `--add-dir` (Claude Code docs, code.claude.com/docs/en/skills, "Load skills from a directory outside the project", read 2026-12-20; not yet checked with a recorded run; it needs the `project` setting source, which runs keep). So a run looks at all the worktrees of the update to decide whether skills and subagents are on, and the skills switched off in any of its repos are off. Added 2026-12-20.
- **Runs do not load the CLI's bundled skills.** A project without active skills starts with skills off, as before.
- **Two sources to search:** the skills already installed on this computer, and Anthropic's public repository, which is downloaded only when the user clicks. Suggestions compare the project's dependencies with each skill's name and description, on this computer, without a model.
- **Read before adding.** The user sees the whole `SKILL.md`, the list of files and warnings (scripts, tools it asks for). The server adds it only if the hash of all its files is the one the user saw. A skill with links inside is refused.

## Consequences
- A skill is instructions for an agent with access to the repo, so it is trusted like the repo. Its `allowed-tools` can let commands run without asking while it is in use: the user is warned before adding it, and the "always denied" list still wins. In a chat there is no shell to allow.
- Added skills are copies: they do not update on their own. Remove and add again to update one.
- Skills in the app are not shared with people who clone the repo. To share one, put it in the repo's `.claude/skills`.
- The folder is shared by all runs: a change can reach a run in progress.
- A change in the skills between two runs of an update changes the start of its session, so the next run pays for the context again once.
- `skillOverrides` switches skills off by name, for the whole run: a skill switched off in one repo of an update is off in its other repos too when they have one with the same name.
