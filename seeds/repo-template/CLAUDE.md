# Project conventions (read by every agent session)

## Stack
Node 22, TypeScript strict, Express 5, Zod, Postgres (pg), Vitest.

## Commands
- `npm run typecheck`: must pass before you finish
- `npm test`: must pass before you finish
- `npm run lint`

## Architecture rules
- Multi-tenant: every query on tenant data filters by `tenant_id`, taken from `req.auth.tenantId`. Never from the request body.
- Validate every request body with a Zod schema in `src/schemas/`.
- Business logic lives in `src/services/`; route handlers only parse, call a service, and respond.
- Model calls go through `src/ai/client.ts` (logging, cost tracking). Never call an LLM SDK directly elsewhere.

## Definition of done
1. The acceptance criteria in the task's spec (`specs/<id>.md`) are met, each one covered by a test.
2. `npm run typecheck` and `npm test` pass.
3. No unrelated changes. No edits to existing tests unless the spec says the behavior changes.
4. PR description: link the spec, list what changed, how it was tested, and anything you were unsure about.

## Don't
- Don't add dependencies without saying why in the PR.
- Don't touch `migrations/` that are already merged; add a new migration.
