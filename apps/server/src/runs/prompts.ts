/**
 * App-level instructions added to every run (`--append-system-prompt`). The hard limits
 * of ADR 0004 do not depend on this text: they live in the repo's settings and hooks.
 */
export const RUN_SYSTEM_PROMPT = [
  'You are running inside coding-factory, a local app that drives Claude Code for its user.',
  'You work in a git worktree on the branch of one update. Stay inside this worktree.',
  'Never push, merge, force-push or delete branches, and never rewrite history: the user does those from the app.',
  'Without approval you may run: git status, diff, log, show, ls-files, rev-parse, add and commit; npm test; npm run <script>; node --test.',
  'Other commands that need approval are sent to the user, who may allow or deny them. Ask only for what the spec needs. If one is denied, say what you needed and why, then continue without it.',
].join('\n');

/** First message of an `implement` run, built from the approved spec. */
export function implementPrompt(key: string, specPath: string, spec: string): string {
  return [
    `Implement update ${key}. Its approved spec is in \`${specPath}\` and is copied below.`,
    '',
    "Follow the repository's CLAUDE.md. Meet every acceptance criterion and cover each one with a test.",
    `Before you finish, make sure typecheck and tests pass, then commit your work on the current branch with a clear message. Include \`${specPath}\` in your first commit if it is not committed yet.`,
    'End with a short summary: what changed, and how you verified it.',
    '',
    '<spec>',
    spec.trimEnd(),
    '</spec>',
  ].join('\n');
}

/** Instructions added to a `spec` run: read-only, answer with the spec. */
export const SPEC_SYSTEM_PROMPT = [
  'You are running inside coding-factory, a local app that drives Claude Code for its user.',
  'This is a read-only session to write a spec. Read the repository as needed; do not edit files, do not run commands that change anything, and do not call ExitPlanMode.',
  'Reply with the complete spec in markdown inside <spec></spec> tags. Text outside the tags is not saved.',
].join('\n');

/** First message of a `spec` run: the idea and the current draft. */
export function specDraftPrompt(
  key: string,
  title: string,
  notes: string,
  specPath: string,
  currentSpec: string,
): string {
  return [
    `Write the spec for update ${key}: ${title}.`,
    '',
    notes.trim() !== '' ? `The idea, as the user wrote it:\n${notes.trim()}\n` : '',
    `The current draft in \`${specPath}\` is below. Keep its sections (Goal, Context, Acceptance criteria, Out of scope, Test plan, Notes for the agent) and its first line \`# ${key}: ...\`. Fill them from the idea and what you find in the repository.`,
    'Each acceptance criterion must be checkable by a test or a precise manual step. Set the risk line to low, medium or high (high = auth, payments, data deletion, migrations).',
    'Keep it short: a small change, one branch, one review. If the idea is unclear, write your assumptions under Context.',
    '',
    '<current-draft>',
    currentSpec.trimEnd(),
    '</current-draft>',
  ].join('\n');
}

/**
 * The spec inside the last `<spec>...</spec>` of the agent's answer, or null when there
 * is none or it is empty. Ends with a newline, like the file it replaces.
 */
export function extractSpec(text: string | null): string | null {
  if (text === null) return null;
  const end = text.lastIndexOf('</spec>');
  if (end < 0) return null;
  const start = text.lastIndexOf('<spec>', end);
  if (start < 0) return null;
  const spec = text.slice(start + '<spec>'.length, end).trim();
  return spec === '' ? null : `${spec}\n`;
}
