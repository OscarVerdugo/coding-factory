# 0001: Local-first, single user now, multi-user-ready data model

Status: Accepted (2026-12-16)

## Context
The app's first user is its author, working on their own machine with their own repos and Claude login. Multi-user use is wanted later. A hosted multi-user product needs auth, per-user API keys and sandboxed execution, which would slow v0.1 a lot.

## Decision
- v0.1 runs locally: the server binds to `127.0.0.1`, protected by a random access token generated on first launch.
- Every owned table has a `user_id` column from the start. There is a single seeded user in v0.1.
- Persistence is SQLite through Drizzle, so the schema can move to Postgres later.

## Consequences
- No login screen in v0.1; the token is passed once from the server log or a config file.
- Agents run directly on the host, inside repo worktrees. This is acceptable only while the app is single-user and local.
- The move to multi-user needs: real auth, per-user API keys (Agent SDK driver, ADR 0003), sandboxed runners and Postgres. Each gets its own ADR.
