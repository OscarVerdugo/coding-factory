# CF-6: Choose the default model in Settings

**Risk:** low

## Goal
Let the user choose the model that runs use from the Settings page. The server already stores `settings.defaultModel` and passes it to every run, but the page has no control for it.

## Context
- `PATCH /api/settings` already accepts `defaultModel` (a non-empty string or `null`) and returns the saved settings. No API, schema or migration change is needed.
- `apps/server/src/runs/profile.ts` uses `settings.defaultModel ?? DEFAULT_MODEL`, and `DEFAULT_MODEL` is `'opus'`. All run kinds go through it.
- The `spec`, `implement` and `fix` runs of an update share one session (ADR 0010). Changing the model between them loses the prompt cache.
- Assumption: the select saves on change, with no Save button, like "Agent permissions" on the same page.
- Assumption: "App default (Opus)" and "Opus" are separate options. The first saves `null` and follows the app if its default changes; the second pins `"opus"`.
- Assumption: a saved value outside the list (for example a full model ID set through the API) appears as an extra option with its raw text. It disappears once another option is saved.

## Acceptance criteria
- [ ] Given Settings is open, then a labelled "Default model" select offers, in this order: App default (Opus), Opus, Sonnet, Haiku.
- [ ] Given `defaultModel` is `null`, when the page opens, then "App default (Opus)" is selected. Given it is `"sonnet"`, then "Sonnet" is selected.
- [ ] Given any saved value, when the user picks Opus, Sonnet or Haiku, then the page sends `PATCH /api/settings` with only `{ defaultModel: "opus" | "sonnet" | "haiku" }`, and the connection state gets the returned settings.
- [ ] Given a saved model, when the user picks "App default (Opus)", then the page sends `{ defaultModel: null }`.
- [ ] Given a saved value that is not in the list, when the page opens, then that value is shown as the selected option and no request is sent to change it.
- [ ] Given a save is in progress, then the select is disabled.
- [ ] Given the save fails, then an error toast is shown and the select displays the previous value again.
- [ ] The hint, linked to the select with `aria-describedby`, says that the choice applies to the next run, and that changing it in the middle of an update loses the prompt cache, so that run costs more.
- [ ] Given a `defaultModel` sent to `PATCH /api/settings`, then the saved value is returned by the API, and the run profile uses it; with `null`, the profile uses `"opus"`.

## Out of scope
- A model per run kind or per project.
- A free-text field for other model IDs, or checking that the account can use a model.
- Changing `DEFAULT_MODEL` or restricting the values the API accepts.
- Warning about the cost in the run panel.

## Test plan
- Unit (web, `settings.page.spec.ts`): options and order, initial selection for `null`, a listed and an unlisted value, request body for an alias and for `null`, disabled while saving, value restored and toast shown after a failed save, hint text.
- Integration (server, `app.test.ts`): save and clear `defaultModel` through `PATCH /api/settings`.
- Unit (server): the run profile uses the saved model, and `"opus"` for `null`.
- Manual: in `ng serve`, check the new panel in dark and light, at 1440 and 390 wide.

## Notes for the agent
- Main file: `apps/web/src/app/pages/settings/settings.page.ts`. Copy the save pattern of `setAutoPermissions`: saving signal, `api.updateSettings`, `connection.updateSettings`, error toast.
- Put the select in its own `.panel` next to "Agent permissions", using `ui-field` and `class="input"`. See the select in `apps/web/src/app/pages/project/new-update-dialog.ts`; use `[ngValue]` so that `null` stays `null`.
- Gotcha: after a failed save the signal has not changed, so a one-way `[ngModel]` does not reset the select. Set the signal to the new value first and restore the old one on failure, and assert the DOM value in the test.
- The existing spec's `beforeEach` uses fixed settings. Make them configurable per test without changing the permission tests.
- Keep the label "App default (Opus)" in step with `DEFAULT_MODEL`: add a short comment there that points to the Settings label.
- No new icon is needed. Update `docs/codebase-map.md` only if a file is added.
