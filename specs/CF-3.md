# CF-3: Take the update's risk from the approved spec

**Risk:** low      <!-- high = auth, payments, data deletion, migrations -->

## Goal
Approving a spec saves the value of its "**Risk:**" line as the update's risk, so the header no longer says "Not set" when the spec already says it. A line without one valid value changes nothing and never blocks the approval. The user can still change the risk in the header afterwards.

## Context
- Approval is `POST /api/updates/:id/spec/approve` in `apps/server/src/routes/updates.ts`. It already reads the spec from disk, checks its hash, sets the state and writes `update.spec.approve` to the audit log with `{ hash }`.
- The line is written by `specTemplate` in `apps/server/src/services/specs.ts`: `**Risk:** low | medium | high      <!-- high = auth, ... -->`. The trailing comment contains the word "high", so it must be removed before reading the value.
- `updates.risk` already exists and is nullable. No migration and no API change are needed.
- The update page replaces its update with the approve response (`approve()` in `apps/web/src/app/pages/update/update.page.ts`), so the header should need no web code.

Assumptions:
- Only the first line that starts with `**Risk:**` counts. Mentions inside a sentence are ignored.
- The value is valid if, without HTML comments and surrounding spaces, it is exactly `low`, `medium` or `high`, in any letter case. Anything else (empty, several options, other words) counts as no value.
- Every approval applies the line. If the user changed the risk in the header and later approves the spec again, the spec's value wins.
- The audit record goes in the existing `update.spec.approve` entry, as `risk: { from, to }`, only when the risk changes.

## Acceptance criteria
- [ ] Given a spec draft with risk "Not set" and the line `**Risk:** medium      <!-- high = auth, payments, data deletion, migrations -->`, when it is approved, then the response and a later `GET /api/updates/:id` have `risk: "medium"` and state `spec_approved`.
- [ ] Given an update with risk `high` and a spec that says `low`, when it is approved, then its risk is `low`.
- [ ] Given an update with risk `high` and a spec whose line is missing, empty, still `low | medium | high`, or has an unknown value, when it is approved, then the approval succeeds and the risk is still `high`.
- [ ] Given an approval that changes the risk, then its `update.spec.approve` audit entry has the hash and `risk: { from, to }` (`from` is `null` if it was not set). Given an approval that does not change it, then the entry has no `risk`.
- [ ] Given an approval refused because the hash is stale, then the risk does not change.
- [ ] Given an approved spec that set the risk to `medium`, when the risk is changed to `high` with `PATCH /api/updates/:id`, then it is saved as `high` and the spec stays approved.
- [ ] Given the update page with risk "Not set", when the approve response brings `risk: "medium"`, then the Risk select in the header shows Medium without a reload.

## Out of scope
- Writing a risk changed in the header back to the spec file.
- Updating the risk when the spec is saved or drafted by the agent, before approval.
- Warning about or requiring a valid risk line.
- Filling in the risk of specs that are already approved.
- Changing what the app does with the risk (pipelines, reviewer rules).

## Test plan
- Unit (`describe('spec helpers')` in `apps/server/test/updates.test.ts`): the parser with each valid value, mixed case, trailing comment, CRLF line endings, all options, empty value, unknown value, missing line, and `**Risk:**` quoted inside a sentence.
- Integration (`apps/server/test/updates.test.ts`): save and approve specs for the server criteria above; read audit entries through `t.db` and `auditLog`.
- Web (`apps/web/src/app/pages/update/update.page.spec.ts`): extend the existing approve test so the response includes a risk, and check `#update-risk`.
- Manual: approve a spec with `**Risk:** low` in the app and see "Low" in the header and "Low risk" on the board card.

## Notes for the agent
- Add a small pure function, for example `riskFromSpec(content: string): Risk | null`, next to `specTemplate`. Validate with the `Risk` Zod schema from `@factory/shared` instead of a second list of values.
- In the approve route, parse `spec.content` only after the hash check, and save the risk in the same `setUpdate` call as the state and hash. Include `risk` only when the parser returns a value, so `null` never clears the current one.
- Specs can be edited on Windows: handle `\r\n`.
- Update the `spec_draft → spec_approved` row in `docs/design-v0.1.md` §5 to say that approval takes the risk from the spec.
- Do not edit the `seeds/` template or `specTemplate`: the line format stays the same.
