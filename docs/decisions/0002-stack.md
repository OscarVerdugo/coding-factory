# 0002: Angular + Node/Fastify + SQLite (Drizzle), TypeScript monorepo

Status: Accepted (2026-12-16)

## Context
The app is large and stateful: a board, live agent runs, long transcripts, diffs, forms for rules and agents. It is also a portfolio piece for a Senior Full-Stack TypeScript (Angular + Node.js) profile.

## Decision
- **UI: Angular** (standalone components, signals for UI state, RxJS for event streams, CDK for drag-and-drop and virtual scroll, CodeMirror 6 for diffs and the spec editor, see ADR 0005).
- **Server: Node.js 22 + Fastify**, REST for commands and a WebSocket for live events.
- **DB: SQLite with Drizzle ORM** (typed schema and migrations; portable to Postgres).
- **Monorepo with npm workspaces:** `apps/web`, `apps/server`, `packages/shared` (types, Zod schemas for API and events), `packages/engine` (driver interface and drivers).
- TypeScript strict everywhere. Vitest for server and packages.

## Consequences
- Most AI chat UI component libraries target React; chat and streaming UI is built by hand. That cost is small.
- Exact library versions are proposed at scaffold time and approved before install.
