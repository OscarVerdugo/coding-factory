# CF-2: Show the total cost in the update header

**Risk:** low      <!-- high = auth, payments, data deletion, migrations -->

## Goal
The design (`docs/design-v0.1.md`, section 9) puts "cost so far" in the update header, but only the Run tab shows a cost, one run at a time.
This change shows the sum of the estimated cost of all the update's runs (`spec`, `implement`, `fix`, `qa_gen`), labelled as an estimate. It refreshes when a run ends. An update with no runs shows no cost instead of $0.

## Context
- The page is `apps/web/src/app/pages/update/update.page.ts`. Key, title and state are in the `.page-bar`. Risk and branch are in the "Details" panel below it (`dl.facts`).
- The data is already there: `GET /api/updates/:id/runs` returns every run of the update, of every kind and status, with `costUsdEstimate`. `loadRunState()` in the page already calls it on load and from `refresh()`.
- The page already calls `refresh()` when a `run.changed` message arrives for a run that is no longer active, and when the socket reconnects. The server saves the final cost before it publishes that message.
- The Run tab shows `{{ cost(r.costUsdEstimate) }} est.` with the title "Estimate at list prices from the CLI; not a bill under a subscription". `formatCost` is in `run-view.ts`.
- Assumptions:
  - The cost is a new "Cost" entry in the Details panel, next to risk and branch. The page bar stays as it is, because it has little room at 390.
  - Runs that failed, were stopped or were interrupted count too: their cost was spent.
  - "No runs" means an empty list. If there are runs and they add up to 0, the entry shows `$0.00 est.`.
  - The total does not have to follow a run turn by turn. While a run is active, it can be behind the Run tab until the run ends.

## Acceptance criteria
- [ ] Given an update with four runs, one of each kind, costing 0.10, 1.20, 0.30 and 0.05, when the page loads, then the Details panel has a "Cost" entry that reads `$1.65 est.`.
- [ ] Given runs with status `error` and `stopped` and a cost above 0, when the page loads, then their cost is part of the total.
- [ ] Given an update with no runs, when the page loads, then there is no "Cost" entry and no `$0.00` in the Details panel.
- [ ] Given a page showing `$0.10 est.`, when a `run.changed` message arrives for a run that ended and the reloaded list adds up to 0.35, then the entry reads `$0.35 est.` without reloading the page.
- [ ] Given a page showing a total, when a later request for the runs fails, then the last total stays visible.
- [ ] Given a page showing a total, when the route changes to another update with no runs, then the first update's total is not shown.
- [ ] Given the "Cost" entry, then its value has the same `title` text as the cost in the Run tab.
- [ ] Manual: in dark and light, at 1440 and 390 wide, the entry lines up with the other facts and the page does not scroll sideways.

## Out of scope
- Live cost per turn in the Details panel, and any change to the cost in the Run tab.
- Cost per kind of run, budgets, tokens, and cost on the board or per project.
- Server, API, shared types or database changes.
- Other metrics per update (a separate update).

## Test plan
- Component (`apps/web/src/app/pages/update/update.page.spec.ts`):
  - total over the four kinds
  - failed and stopped runs included
  - no entry without runs
  - new total after a live `run.changed` message
  - last total kept when the runs request fails
  - total cleared when `id` changes
  - `title` text on the value
- `formatCost` already has tests in `run-view.spec.ts`; no new ones are needed.
- Manual: `npm run dev:server` + `npm run dev:web`. Open an update with runs and one without, in dark and light, at 1440 and 390.
- `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test` and `npm run build` pass.

## Notes for the agent
- Only `update.page.ts` and `update.page.spec.ts` should need changes. The design doc already describes this behavior.
- Add a signal such as `totalCost = signal<number | null>(null)`:
  - Set it in `loadRunState()` right after `listRuns` resolves and before the `getRun` call, so a failure there does not lose the total. Use `null` for an empty list.
  - Do not touch it in the `catch`.
  - Reset it to `null` in the constructor effect that runs on every `id`.
  - Ignore a response whose `updateId` is no longer `this.id()`, so a slow answer for the previous update cannot set the total.
- Do not add another request or live subscription: `refresh()` already covers the end of a run.
- In the template, compare with `!== null`, because 0 is a valid total. Follow the existing `<div><dt>…</dt><dd>…</dd></div>` pattern; `.facts dd` already sets the mono font and size. Do not use a state color.
- In the tests, the default `LIVE_SOCKET_FACTORY` fake does nothing. For the live test, keep a reference to the socket the factory returns and call its `onmessage` with a valid JSON `run.changed` message (topic `update:5`). `live.service.spec.ts` is a reference for this. Stay on the Spec tab, so the Run panel does not send its own requests.
