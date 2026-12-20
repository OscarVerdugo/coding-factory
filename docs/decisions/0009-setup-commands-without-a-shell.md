# 0009: Setup commands of new worktrees start without a shell

Status: Accepted (2026-12-19).

## Context
A new worktree has no `node_modules`, so the agent spent time and turns installing dependencies. Each repo can have a setup command, for example `npm ci`, that the server runs in the worktree before the first run that writes code (spec CF-4).

The hard rules say child processes use argument arrays, never shell strings from user input. On Windows `npm` is `npm.cmd`, and Node starts `.cmd` files only through a shell. Windows can also resolve a bare program name from the current folder, which here is the worktree: a file in the repo could replace the program.

## Options considered

| Option | Strengths | Weaknesses |
|---|---|---|
| **Own lookup, no shell** | Keeps the hard rule; the program is always an absolute path the server chose | Supports fewer programs on Windows; depends on where npm keeps its entry point |
| `shell: true` or `cmd.exe /c` | Any command works | Breaks the hard rule; quoting for `cmd.exe` is easy to get wrong |
| A library such as `cross-spawn` | Handles `.cmd` files | Runs `cmd.exe` underneath; one more dependency |

## Decision
- The command is one line of up to 200 characters: a program name and plain arguments separated by spaces. Quotes, variables, shell operators and program paths are refused. `parseSetupCommand` in `packages/shared` checks it when it is saved and again when it runs.
- The server looks the program up itself, only in `PATH` folders that are absolute and outside the worktree, and starts it by absolute path with `shell: false`.
- On Windows, `npm` and `npx` run as `node npm-cli.js` (or `npx-cli.js`) from the first `PATH` folder with `npm.cmd` (or `npx.cmd`), with the `node.exe` of that folder or else the server's own Node. Any other program must be an `.exe`. If it only exists as a script (pnpm, for example), the setup fails and says so.
- Stop, the timeout (10 minutes) and a normal server shutdown end the whole process tree: `taskkill /T /F` by absolute path on Windows, the process group elsewhere.
- The command gets the same environment as the agent (`agentEnv`) plus `NO_COLOR=1`, and no stdin.

## Consequences
- The setup command is not a sandbox. It is trusted like the repo: `npm ci` runs the repo's install scripts with the user's rights, and those scripts can use a shell. The project page says this.
- pnpm, yarn and other `.cmd` programs do not work on Windows yet.
- On Windows, a child that detached itself from a command that already exited cannot be found any more, so Stop does not end it.
- If the server is killed instead of closed, a setup in progress can outlive it. The run is closed as an error on the next start, as any other run.
