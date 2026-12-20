# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
One developer (the author) running the app on their own Windows machine, all day, next to an editor and a browser. The job: manage projects end to end with Claude Code agents without living in a terminal. Turn ideas into specs, launch agent runs, watch them, review diffs, test by hand, and commit, push and merge. Multi-user comes later, with one API key per user.

## Product Purpose
A local control center for AI coding work. It groups repos into projects. It shows per-repo git state at a glance and tracks each update from idea to merge: spec, branch, live run, diff, manual QA checklist, PR. It manages rules, agents and skills per project. Success means the developer stops switching between terminals, editors and GitHub to know what is going on and what needs their decision.

## Positioning
The app orchestrates the unmodified Claude Code harness rather than rebuilding an agent loop. Humans own what (specs, approvals, push, merge); agents own most of how. Hard rules become hooks and permissions the agent cannot ignore, not sentences in a prompt.

## Operating Context
- Local only: the server binds 127.0.0.1 and requires an access token exchanged for a session cookie.
- Long sessions with the app open in a browser tab beside the editor, often on a large desktop monitor.
- Content is technical: repo paths, branch names, commit SHAs, diffs, agent transcripts, costs in USD, key-prefixed update ids such as `CF-12`.
- Built surfaces: projects and repos, project page (update in progress, next, done), project chat, skills, spec editor, live run, diff, QA, merge, metrics, settings. Planned: rules, agents, orchestrator chat with tools.

## Capabilities and Constraints
- Stack: Angular 22 (standalone components, signals, OnPush), Fastify, SQLite. UI base: Angular CDK (headless), Lucide icons via `@lucide/angular`, Geist and Geist Mono served locally from `@fontsource-variable`.
- No hosted fonts, CDNs or external network calls from the UI.
- Destructive actions (delete project, remove repo, later push and merge) always need an explicit human confirmation.
- Dark theme by default (Oscar's requirement, 2026-12-16).

## Brand Commitments
- Name: coding-factory. No logo yet.
- Oscar's brief (2026-12-16): minimalist but professional; dark theme by default; custom components (confirmation dialogs, toasts, inputs, and so on) used consistently across the app.
- UI copy is in English.

## Evidence on Hand
- No real metrics yet. Cost, CI first pass and review rounds will come from real runs; never show invented numbers.

## Product Principles
1. The developer decides; the interface makes every decision point obvious and every irreversible action deliberate.
2. State at a glance: git status, run progress and cost are readable without opening anything.
3. Dense but calm: many items on screen, little noise.
4. Nothing hidden: what an agent did, what it cost and what changed are always one click away.

## Accessibility & Inclusion
Keyboard reachable everywhere, visible focus, WCAG AA contrast on the dark theme.
