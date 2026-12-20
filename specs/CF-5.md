# CF-5: Metrics per update

**Risk:** low      <!-- high = auth, payments, data deletion, migrations -->

## Goal
The factory logs runs, costs, turns and QA results, but the user cannot see them together for one update.
Add a **Metrics** tab to the update page with total time from start to merge, agent time, cost and turns by run kind, number of fix runs, and QA checks passed and failed.
Every figure comes from `runs`, `qa_items` and `audit_log`. A missing figure is shown as missing, never as 0 or as an estimate. Costs are labelled as estimates at list prices.

## Context

**Where:** a new last tab, "Metrics", in `apps/web/src/app/pages/update/update.page.ts`. It exists in every state except `idea`, including `merged` and `discarded`. The page never opens on it by itself. The "Cost" entry in Details (CF-2) stays.

**Definitions**

| Figure | Source |
|---|---|
| Total time | From the `update.spec.start` entry to the `git.merge` entry in `audit_log`, target `update:<id>`. Time spent as an idea is not counted. |
| Agent time | Sum of `runs.duration_ms` for ended runs with a `session_id`. This is how long the agent process was open, so it includes waiting for permission answers. Setup commands are not included. |
| Runs, cost, turns by kind | Count, `cost_usd_estimate` and `num_turns` of every run, whatever its status. The cost total equals the "Cost" entry in Details. |
| Fix runs | Number of runs of kind `fix` (requested changes and QA failures). |
| QA now | `qa_items` counted by status: passed, failed, pending. |
| Failed at least once | Distinct `itemId` in `qa.item.result` entries with `status: 'failed'`. Needed because approving new code resets `qa_items` to pending, and a merged checklist normally has no failed items. |

**Figures that can be missing, mostly on older updates**
- **QA:** updates merged before M7 (2026-12-19) have no checklist and no QA audit entries. Both QA figures are "Not recorded".
- **Merge time:** the app has logged merges since M6 (2026-12-17). A merge with no `git.merge` entry, for example one made outside the app, has no total time. If the entry has `recovered: true`, its time is when the server restarted, not when the merge happened, so total time is also "Not recorded".
- **Cut-off runs:** a server restart leaves `duration_ms` null, and a failure inside the server stores 0. Cost and turns arrive only when a turn ends, so a run stopped or cut mid-turn can be missing its last turn. This affects old and new updates.
- **Setup time:** not shown. It has only been logged since CF-4.

**Assumptions to confirm when approving**
- "Start" is when the spec was started, not when the idea was created.
- The summary is a tab, not a panel that is always visible.

## Acceptance criteria

Server, `GET /api/updates/:id/metrics`:
- [ ] Given runs of several kinds and statuses, when requested, then each kind with runs has its run count, cost, turns and agent time, and the totals are their sums. Failed and stopped runs are included.
- [ ] Given `update.spec.start` and `git.merge` entries 2 h 5 min apart, then total time is 7,500,000 ms.
- [ ] Given a merged update with a `recovered: true` merge entry, or with either entry missing, then total time is null with a "not recorded" reason. Given an update that is not merged, the reason is "not merged".
- [ ] Given a run without a session (its setup failed), then it counts as a run but adds nothing to agent time and is not incomplete.
- [ ] Given an ended run with a session and either `duration_ms` null or 0, `num_turns` 0, or status `stopped`, then it is counted as incomplete. If no run of a kind has a usable duration, that kind's agent time is null, not 0.
- [ ] Given a check that failed twice and then passed, then QA reads 1 passed, 0 failed, and 1 failed at least once. This last count stays after the checklist is regenerated.
- [ ] Given no `qa_items`, then the response tells apart: QA finished with no checks (a `qa.complete` entry exists), QA not reached yet, and not recorded (merged with no QA data).
- [ ] Given an unknown update id, then the response is 404. Entries and runs of other updates never change the result.

Web, Metrics tab:
- [ ] Given an update in `idea`, then there is no Metrics tab. In any other state it is the last tab, and the arrow keys reach it.
- [ ] Given complete data, then the tab shows total time, agent time, fix runs, both QA figures, and a table with one row per kind that has runs plus a total row.
- [ ] Given any cost, then it reads like `$1.20 est.` with the same `title` as the Run tab, and the panel shows the text "Costs are estimates at list prices, not a bill."
- [ ] Given a null figure, then the tab shows "Not recorded", "Not merged yet" or "Not reached yet" as fits, and never `0` or `$0.00`. A discarded update shows "Not merged" and no "yet".
- [ ] Given incomplete runs, then a note gives their number and says that their time, cost and turns may be missing from the totals.
- [ ] Given no runs, then the run table is replaced by "No agent runs", while the other figures stay.
- [ ] Given a run in progress, then the tab says the figures are so far. When that run ends, they refresh without reloading the page.
- [ ] Given a slow or failed request, then the tab shows a skeleton, or an error with a Retry button.
- [ ] Manual: in dark and light, at 1440 and 390 wide, with all six tabs present (`ready_to_merge`), every tab is reachable and the page does not scroll sideways.

## Out of scope
- Metrics across updates: dashboard, board, per project, averages, export.
- Human time, token counts, charts, setup time, CI results.
- New logging, database changes or backfilling old updates.
- Reading git history to fill in missing times.
- Changes to the "Cost" entry or the Run tab.

## Test plan
- Server (`apps/server/test/metrics.test.ts`, new): insert rows directly with fixed times for the calculation cases. Add one full flow with `inReview` and `passQa` from `test/flow.ts`, ending in a merge.
- Web (`metrics-panel.spec.ts`, new): complete data, each missing case, cost label, incomplete note, no runs, loading, error and retry, refresh.
- Web (`update.page.spec.ts`): tab visibility by state, arrow keys.
- Unit: the new time formatter (under a minute, minutes, hours, days, and rounding at 59.9 s).
- Manual: open a merged update, one in progress and a discarded one. Compare one update's table with its runs in the Run tab.
- `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test` and `npm run build` pass.

## Notes for the agent
- **Shared:** add an `UpdateMetrics` Zod schema in `packages/shared/src/metrics.ts` and export it from `index.ts`. Use nullable figures with an explicit reason, so the web app does not guess why one is missing.
- **Server:** put the calculation in `services/metrics.ts` and the route in `routes/metrics.ts`, registered in `app.ts`. Use `findUpdate` for ownership and the 404. Filter `audit_log` by user id and the exact target `update:<id>`. No migration is needed.
- **Times:** `audit_log.created_at` has second precision, while run times are in milliseconds. Do not show total time with decimals.
- **Durations:** `formatDuration` in `run-view.ts` stops at minutes and can print `1m 60s`. Add a separate formatter for long times (`2h 5m`, `1d 3h`) and leave the existing one as it is.
- **Web:** create `metrics-panel.ts` next to `qa-panel.ts` and add `getMetrics` to `api.service.ts`. Reuse `formatCost` and the existing run kind labels from the Run tab.
- **Refresh:** use `LiveService` on `update:<id>` as the other panels do: reload on `run.changed` for an ended run and on reconnect. Ignore answers for a previous update id.
- **Tabs:** `onTabKey` has its own tab list, so add Metrics there too. `.tabs` does not wrap or scroll today, so fix that for 390.
- **Style:** read `apps/web/DESIGN.md` first. Use tokens only, mono for figures, and no state colors except for the incomplete note.
- **Docs:** add the tab to section 9 and the endpoint to section 10 of `docs/design-v0.1.md`.
