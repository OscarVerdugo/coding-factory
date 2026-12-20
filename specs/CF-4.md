# CF-4: Setup command for new worktrees

**Risk:** high      <!-- high = auth, payments, data deletion, migrations -->

## Goal
A new worktree has no `node_modules`, so the first run spends time and turns installing dependencies. Each repo gets an optional setup command (for example `npm ci`) that the user edits in the project page. The server runs it in the worktree before the first run that writes code, and the Run tab shows its output and result. If it fails, the agent does not start and the user sees why.

## Context
- The risk is high because this adds a database migration and a new way to run commands on the user's machine.
- `implement` runs start in `POST /api/updates/:id/run` (`apps/server/src/routes/runs.ts`). `RunManager.start` (`apps/server/src/runs/run-manager.ts`) creates the run row and starts the driver at once.
- A `fix` run only happens after an `implement` run finished, so only the `implement` route needs the setup step.
- Repos have no edit route or edit UI today, only add and remove.

**Starting npm on Windows.** `npm` is `npm.cmd`, which Node only starts through a shell. We never use a shell or `cmd.exe`. The server resolves the program itself:
1. Search only the absolute folders in `PATH` and start the program by absolute path. On Windows, starting a bare name can pick up a file from the current folder, here the worktree, so a repo file could replace the program.
2. For `npm` and `npx` on Windows, find the first `PATH` folder with `npm.cmd` or `npx.cmd`. Run `node_modules/npm/bin/npm-cli.js` or `npx-cli.js` from that folder with Node: `node.exe` from the same folder if present, otherwise `process.execPath`.
3. Any other program on Windows must be an `.exe`. If only a `.cmd`, `.bat` or `.ps1` exists (for example pnpm), the setup fails with a message that says so.

Assumptions:
- The command is one line: a program name and arguments separated by spaces, up to 200 characters. The program is a bare name matching `[A-Za-z0-9._-]+`, and arguments match `[A-Za-z0-9._/:=@+,~-]+`. Quotes, shell operators, variables and program paths are refused.
- "First run that writes code" means that no `implement` or `fix` run of the update has a session yet (`runs.lastSession(id) === null`). A failed setup therefore runs again on the next try.
- The timeout is fixed at 10 minutes.
- The command is trusted like the repo: `npm ci` also runs the repo's install scripts. The project page says this.

## Acceptance criteria

**Editing the command**
- [ ] Given a repo, when `PATCH /api/repos/:id` sends `setupCommand: "npm ci"`, then `GET /api/projects/:id` returns it. Sending `null` or only spaces clears it to `null`.
- [ ] Given `npm ci && x`, `npm "ci"`, `./setup.sh`, `C:\x.exe`, a line break or more than 200 characters, when it is sent, then the response is 400 and the saved value does not change.
- [ ] Given a change, then the audit log has `repo.setup_command` with actor `user` and `{ from, to }`.
- [ ] Given a database from before this change, when the server starts, then its repos are kept with `setupCommand: null`.
- [ ] Given the repo card, when the user edits, saves or clears the command, then the card shows the new value without a reload. A refused value shows the server's message next to the field.

**Running it**
- [ ] Given a setup command and an update with no earlier agent session, when the user clicks Run, then the command runs in the worktree and the agent starts only after it exits with code 0.
- [ ] Given no setup command, or an update that already has an `implement` or `fix` session, when a run starts, then no setup runs.
- [ ] Given a setup that exits with another code, cannot start or times out, then the agent never starts. The run ends as `error`, its end message gives the command and the reason, and the update returns to `spec_approved`. The next Run tries the setup again.
- [ ] Given a setup in progress, when the user clicks Stop, the timeout is reached or the server closes normally, then the command and its child processes end. After Stop, the run is `stopped` and the update is `spec_approved`.
- [ ] Given a setup in progress, when a message or an interrupt is sent to the run, then the response is 409.
- [ ] Given a setup that ended, then the audit log has `run.setup` with actor `run:<id>` and `{ command, ok, exitCode, durationMs }`.
- [ ] Given a setup that succeeded, then the agent's system prompt says which command already ran and not to repeat it.

**Starting the program**
- [ ] Given Windows and `npm ci`, when it is resolved, then the result is an absolute Node path with the arguments `[<npm-cli.js>, "ci"]`, and no shell is used.
- [ ] Given an `npm.cmd` or `node.exe` in the worktree, or a relative or empty `PATH` entry, when a program is resolved, then that file or entry is never used.
- [ ] Given Windows and a program that only exists as a `.cmd`, when it is resolved, then it fails with a message that names the program and the supported kinds (npm, npx, `.exe`).

**Run tab**
- [ ] Given a setup in progress, then the Run tab shows a "Setup" entry with the command, a running state and live output. Interrupt and the message box are disabled, and Stop works.
- [ ] Given a setup that ended, when the page is reloaded, then the entry shows the result, the duration and the last 20,000 characters of output. It is open if the setup failed.

## Out of scope
- Reading or suggesting a command from repo files.
- Several commands, quoted arguments, custom environment variables or a configurable timeout.
- pnpm, yarn and other `.cmd` programs on Windows.
- A button to run the setup again after it succeeded.
- Setup before `spec` and `qa_gen` runs.
- Sharing or caching `node_modules` between worktrees.

## Test plan
- **Unit:** the command parser with valid and refused values. The resolver with temporary folders and with platform and `PATH` passed as parameters, so the Windows cases also run on Linux CI.
- **Integration (server, `FakeDriver`):**
  - Use `node setup.js`, with the script committed in the test repo, for success, failure, Stop, timeout, 409 and audit entries. Check `driver.processes` to prove whether the agent started.
  - For Stop and timeout, the script starts a child process; check that both are gone.
  - Run `npm --version` as a real setup command. It needs no network and covers the Windows path.
- **Migration:** open a database created with the previous migrations and one repo.
- **Web:** `run-view.spec.ts` for the setup item, `run-panel.spec.ts` for the running, failed and disabled states, `project.page.spec.ts` for editing.
- **Manual (Windows):** set `npm ci` on this repo, run an update and see the install finish before the agent's first message. Check the repo card and the Run tab in dark and light, at 1440 and 390.

## Notes for the agent
- **Shared:** add `setupCommand` to `Repo`, an `UpdateRepoRequest` and the parser in `packages/shared/src/projects.ts`. Parse again when running, not only when saving.
- **Database:** add a nullable `repos.setup_command`, then `npm run db:generate -w @factory/server`. Commit the migration.
- **Events:** add `setup.started` (command), `setup.output` (text) and `setup.ended` (ok, exitCode, durationMs, error, output) to `RunEvent`. Send `setup.output` live without storing it, like `message.delta`. `setup.ended` stores the end of the output.
- **Run manager:**
  - Pass the setup as an optional field of `StartRunParams`, so the run row exists and the repo counts as busy while it runs. There is no driver handle during setup; `stop`, `stopAll`, `sendMessage` and `interrupt` must handle that.
  - `start()` must return before the run can end, even when the program is not found. The route sets `running` after `start()`, which would overwrite the state set by `onEnd`.
  - Stop can arrive just as the setup ends: the agent must not start after it.
- **Process:**
  - Put the resolver and runner in a new file, for example `apps/server/src/runs/setup.ts`. Use `spawn` with an argument array, `shell: false`, `windowsHide: true` and no stdin.
  - Reuse `agentEnv` from the engine, set `NO_COLOR=1` and strip ANSI codes from the output.
  - Killing the parent does not end its children. On Windows use `taskkill.exe /pid <pid> /T /F` by absolute path with `execFile`. Elsewhere start the command in its own process group and kill the group.
- **Tests:** add a `setupTimeoutMs` option to `buildApp` and `makeApp`, like `permissionTimeoutMs`.
- **UI:** read `apps/web/DESIGN.md` first. Use `ui-field` and `ui-button`, and reuse icons already imported, because each new one adds to the main bundle.
- **Docs:** add ADR 0009 (how setup commands start without a shell) and its row in the index. Update `docs/design-v0.1.md`: the Run transition, the `repos` table, the API list and the security section. In `CLAUDE.md`, say `npm ci` is needed only if `node_modules` is missing.
- Have the `reviewer` agent check the diff before finishing: the risk is high.
