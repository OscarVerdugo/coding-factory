# 0013: The project chat is read-only and suggests updates

Status: Accepted (2026-12-20).

## Context
Everything the agent did belonged to an update, so there was no place to think about an idea or to ask what to do next. Oscar was doing that in the terminal. The orchestrator chat of v0.2, with tools over the app's API, is larger than this need.

## Decision
- A project has conversations. Each one is about one repo and is one Claude session; each message resumes it.
- The chat works in the repo's main checkout, so it is **read-only in three ways**: plan mode, only tools that read (Read, Grep, Glob, and Skill when there are skills), and deny rules for the shell, the editors and subagents. Plan mode with "read-only" git commands was not enough: `git diff --output=<file>` overwrites a file. It does not take the repo's run slot: it can be used while an update runs.
- The agent suggests updates in a `<updates>` block of its answer (JSON, checked with Zod), as specs and checklists already do. **Nothing is created until the user clicks Create update.** The new update starts as an idea with the agent's notes.
- **Each suggestion names the repos it touches** (added 2026-12-20). At the start of a session the agent is told the project's repos when there is more than one, and each suggestion has `repos`: the other repos it changes. The server keeps only names of repos in the project, as ids. The card shows them checked; the user changes them before Create update, and the update is created with the chat's repo as its main repo and those as linked repos (ADR 0011).
- Chats have their own tables (`chats`, `chat_turns`). They are not runs: they do not count in the metrics of an update, and each message shows its own cost.

## Consequences
- The chat reads only its own repo, so it judges the other repos by their names, by what its repo uses of them and by what the user says. The user checks the repos on the card.
- The chat cannot run `git log` or the tests. The app tells it the updates of the project and their state.
- If Claude no longer has the session, the next message starts another one with what was said.
- With Haiku as the default model, the CLI (2.1.353) answers with Sonnet in plan mode. The cost shown is the real one and the stored model is the one that answered.
- The context of a chat is not passed to the update: the notes must be enough to write the spec. The agent is told so.
- A long conversation costs more per message. The UI says it and offers a new one.
- The orchestrator chat of v0.2 can start from here by adding tools.
