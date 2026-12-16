# coding-factory: instructions for Claude

## Working with Oscar
- Talk to Oscar in **Spanish**. Write everything in the repo in **English**: code, comments, docs, commit messages. The repo is public.
- Oscar owns the decisions about scope and design. When a choice is his to make, give a recommendation and ask; do not decide silently.
- Never commit, push or merge unless Oscar asks for that action. Oscar creates the git repo and the GitHub remote himself.
- Dependency additions and version changes: propose first, install after approval.

## Project state
- Phase: design. Source of truth for v0.1: `docs/design-v0.1.md`. Decisions: `docs/decisions/`. Backlog: `docs/roadmap.md`.
- When a decision changes, update the ADR (or add a new one that supersedes it) in the same change.
- Metrics about the factory must be real numbers from its own logs. Never invent figures for README, docs or write-ups.

## Hard rules for the product
- The server binds to `127.0.0.1` only and requires the local access token. It runs commands on Oscar's machine.
- Run child processes with `execFile`/`spawn` and argument arrays. Never build shell strings from user input.
- Repos are only opened inside allowed root folders configured by the user. Validate and normalize every path.
- Agents never push, merge, force-push or delete branches. Those are explicit human actions in the UI, behind a confirmation.
- The engine uses the unmodified `claude` binary with the user's own login (driver CLI), without `--bare`. Do not read, store or proxy Claude credentials or tokens.
- No client data, client names or secrets anywhere in the repo. Examples use fictional businesses.

## Conventions (until code exists, these are targets)
- TypeScript strict everywhere. Shared types and Zod schemas live in `packages/shared`.
- Tests: Vitest for server and packages; Angular's test runner for the web app. Tests must run without network and without a Claude login (fake driver).
- Definition of done for any change: acceptance criteria met, each covered by a test; typecheck and tests pass; docs updated when behavior changes; no unrelated edits.
