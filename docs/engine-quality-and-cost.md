# Engine: quality, authentication and cost

Research notes from 2026-12-16, from the official docs:
- Agent SDK overview, quickstart, cost tracking, Claude Code features and system prompt pages (`code.claude.com/docs/en/agent-sdk/...`)
- Headless mode (`code.claude.com/docs/en/headless`)
- Legal and compliance (`code.claude.com/docs/en/legal-and-compliance`)

Re-check them before changing the engine. They change.

## 1. Will code quality stay the same?

Quality in Claude Code comes from **the model plus the harness**: system prompt, tools, context management, `CLAUDE.md`, skills, subagents, hooks.

| Option | Quality | Why |
|---|---|---|
| Own agent loop over the Messages API | Lower | You would have to rebuild the whole harness |
| Claude Agent SDK | Same | "A library that runs the Claude Code binary", with "the same tools, agent loop, and context management that power Claude Code" |
| `claude` CLI driven headless (`claude -p`) | Same | It is Claude Code |

**SDK trap:** when `systemPrompt` is not set, the SDK uses a minimal prompt that leaves out the `claude_code` preset content, including its security and safety instructions. Always set `systemPrompt: { type: "preset", preset: "claude_code" }`.

Settings, `CLAUDE.md`, skills, agents and commands load by default (`settingSources` omitted is the same as `["user", "project", "local"]`).

## 2. Authentication

| Mode | Auth | Billing |
|---|---|---|
| Interactive `claude` | User's subscription login | Flat plan, with usage limits |
| `claude -p` (not bare) | Uses the normal login | Same as above |
| `claude -p --bare` | API key only ("bare mode doesn't use your subscription login") | Per token |
| Agent SDK | API key (or Bedrock, Vertex, Foundry, Claude Platform on AWS) | Per token |

Policy points from the docs:
- "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."
- Subscription OAuth "is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications." Products and services, including those using the Agent SDK, should use API key authentication. Developers "may not collect, store, or intermediate Claude.ai credentials or session tokens."
- End users may sign in "to the unmodified Claude Code binary with their own Claude subscription."

**Decision** ([ADR 0003](decisions/0003-engine-driver.md)):
- v0.1 uses the CLI driver. It runs the unmodified `claude` binary with the author's own login, for personal use only.
- The Agent SDK driver with an API key comes later and is required before anyone else uses the app.
- The docs are not explicit about personal tools that drive the CLI with the user's own login, so the author reviewed the policy and made the call.

## 3. Token cost with an API key

Claude Opus 5.5 list price (per million tokens): $4 input, $20 output, $0.20 cache read. Prices change; check the pricing page.

Coding agents send a large context on every turn, but most of it is read from the prompt cache. **Illustrative** task:
- 100 turns, about 60K tokens of context per turn, about 1K output tokens per turn.
- Cache reads: about 6M tokens × $0.20/M ≈ $1.20.
- Output: about 0.1M tokens × $20/M ≈ $2.00.
- Plus some cache writes.
- Total: a few dollars per task.

Real numbers come from the metrics, not from this example.

`total_cost_usd` from the SDK or CLI is "a client-side estimate, not authoritative billing data". It is computed from a bundled price table. Under a subscription it is an equivalent cost, not what you pay. Across resumed sessions it counts earlier spend again, so do not sum it across resumes.

## 4. Keeping cost down without losing quality (in order)

1. **Measure first.** The unit is cost per merged update, not per request. A cheap run that needs three review rounds is expensive.
2. **Do not break the cache.**
   - API-key TTL is 5 minutes by default; `ENABLE_PROMPT_CACHING_1H=1` raises it to 1 hour (useful while a human reviews).
   - Compile rules, tools and agents at session start. Never change them mid-session.
3. **Lean context.**
   - Short `CLAUDE.md` and folder-scoped rules.
   - Skills instead of long rules: only the description sits in context; the body loads when it applies.
   - Subagents for exploration, so file dumps stay out of the main context.
4. **Small updates from specs, fresh sessions.** Long sessions drift, and every turn re-sends the history.
5. **Gates that prevent rework.** The Stop hook and the reviewer agent stop expensive loops before a human review round.
6. **Budgets per update.** `maxBudgetUsd` in the SDK; turn limits in the CLI driver.
7. **Model and effort per role, decided by agent evals.** Implementation and design stay on Opus. Mechanical roles (commit messages, classification, transcript summaries) are candidates for lower effort or a smaller model, only where evals show quality holds. Every model change is a human decision.
