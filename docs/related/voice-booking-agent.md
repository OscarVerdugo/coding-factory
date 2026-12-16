# Related: voice-booking-agent (first project built with the factory)

Separate public repo, planned to be built through coding-factory once v0.1 works. Spec draft from 2026-12-15. The open decisions at the bottom must be settled before it starts.

## What it is
An open-source phone receptionist for a **fictional** house-cleaning business ("Sparkle Home Cleaning"). It answers calls, answers business questions, gives quotes, checks availability, books appointments and transfers to a human when needed. All code, prompts and data are written from scratch with synthetic data.

## Proposed architecture
```
Twilio Media Streams (μ-law 8 kHz, WebSocket) ─┐
Browser mic (WebSocket, demo without a phone)   ┴─> Transport
                                                     │
                                      CallSession (state machine)
                        streaming STT ──> LLM with tools (streaming) ──> streaming TTS
                                                     │
                                  Domain: calendar, bookings, pricing (SQLite)
                                  Observability: latency per turn, cost per call, transcript
```
- Node 22, TypeScript strict, `ws`, `@anthropic-ai/sdk`, Zod, SQLite, Vitest.
- Providers behind interfaces (`SttProvider`, `LlmProvider`, `TtsProvider`); fakes in tests, so CI needs no API keys.
- Three input modes for the same `CallSession`: text (CLI, tests and evals), browser, phone.

## Agent tools
| Tool | Does | Guardrail |
|---|---|---|
| `get_business_info` | Hours, service area, policies | Says "I don't know" instead of inventing |
| `get_quote` | Price from bedrooms, bathrooms, cleaning type | Prices only come from the tool |
| `check_availability` | Free slots in a range | Business time zone, no past dates |
| `book_appointment` | Creates the booking | Reads details back and asks for confirmation; transaction and unique constraint against double booking |
| `transfer_to_human` | Transfers the call (Twilio) | On request, on frustration, or after 2 failures |
| `end_call` | Hangs up cleanly | Maximum call duration |

Zod schemas and `strict: true` on every tool; inputs validated before running.

## What makes it senior
1. Measured latency budget per turn (STT final, LLM first token, TTS first byte, first audio). Initial target: p50 voice-to-voice under 1.5 s; the README publishes real numbers.
2. Barge-in: user speech cancels the LLM and TTS streams and clears Twilio's buffer.
3. Sentence-level streaming from LLM to TTS.
4. Evals: simulated caller personas through scenarios (normal booking, odd price question, change of mind, asks for a human, prompt injection), deterministic checks plus LLM-as-judge.
5. Cost per call and PII-redacted logs.

## Milestones
| # | Milestone |
|---|---|
| M0 | Skeleton: repo, CI, config, domain (calendar, pricing, bookings) with tests |
| M1 | Text agent: tool loop, streaming, CLI |
| M2 | Evals: scenario harness, simulated caller, CI with fakes, opt-in real-model job |
| M3 | Voice in the browser: streaming STT and TTS, sentence chunking, latency metrics |
| M4 | Turn-taking: barge-in, endpointing, silence handling |
| M5 | Phone: Twilio Media Streams, transfer, status webhook |
| M6 | Polish: README, diagram, demo video, latency and cost table, demo deploy |

## Open decisions
1. Language: TypeScript (recommended) or Python with Pipecat.
2. Pipeline: own STT → LLM → TTS cascade (recommended), speech-to-speech model, or a hosted voice platform.
3. Model: Claude Opus 5.5 at `low` effort by default, latency measured in M3 and compared against Claude Haiku 5.5 with the same evals; the final choice is the author's.
4. Who writes which parts: the author by hand, the factory, or a mix (core `CallSession`, tool loop and barge-in written by hand).
