# 0003: Claude Code as engine behind a driver interface; CLI driver with own login first

Status: Accepted (2026-12-16)

## Context
Code quality today comes from Claude Code: the model plus its harness. Rebuilding the agent loop on the Messages API would lose that harness. Authentication options and policy are summarized in [`../engine-quality-and-cost.md`](../engine-quality-and-cost.md): subscription login is meant for ordinary use of the unmodified Claude Code binary; products, including Agent SDK apps, must use API keys.

## Decision
- The app talks to agents only through an `AgentDriver` interface (see `design-v0.1.md` §4).
- **v0.1: `CliDriver`.** It spawns the unmodified `claude` binary in headless mode with streaming JSON output, without `--bare`, so it uses the author's own login. Personal use only. The app never reads, stores or proxies credentials.
- **Later: `SdkDriver`.** Claude Agent SDK with an API key and `systemPrompt: { type: "preset", preset: "claude_code" }`. Required before the app has any other user.
- **Tests: `FakeDriver`.** It replays recorded event streams, so tests need no network and no login.

## Consequences
- CLI flags and the stream-json event format are an external contract. The driver pins the tested `claude` version, checks it at startup, and keeps recorded fixtures to detect format changes.
- Cost numbers from the CLI under a subscription are estimates, labelled as such in the UI.
- Switching to `SdkDriver` changes billing to per token. Metrics from v0.1 give the baseline to compare.
