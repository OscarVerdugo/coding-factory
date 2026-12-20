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

/** Added to the system prompt when the app ran the repo's setup command before the agent. */
export function setupDonePrompt(command: string): string {
  return `Before you started, the app ran the repo's setup command in this worktree and it succeeded: \`${command}\`. Do not run it again.`;
}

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

/** First message of an `implement` run that continues the session of an unfinished one. */
export function continuePrompt(key: string, specPath: string, spec: string): string {
  return [
    `Your work on update ${key} stopped before it was finished. Continue from where it stopped; do not start over.`,
    '',
    'First check what is already done with `git status`, `git log` and `git diff`: the last command or edit may have been cut halfway.',
    `Then finish it: meet every acceptance criterion and cover each one with a test. Make sure typecheck and tests pass, and commit your work on the current branch, with \`${specPath}\` if it is not committed yet.`,
    'End with a short summary of the whole update: what changed, and how you verified it.',
    '',
    'The approved spec, which may have changed since you started:',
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

/**
 * First message of a `fix` run: the user's review. With `spec` set, the run starts a new
 * session (the earlier one is gone), so the message carries the approved spec too.
 */
export function fixPrompt(
  key: string,
  comment: string,
  spec?: { path: string; content: string },
): string {
  return [
    `The user reviewed your changes for update ${key} and requests changes:`,
    '',
    '<review>',
    comment.trim(),
    '</review>',
    '',
    'Address every point. Keep the changes small and inside the spec. Make sure typecheck and tests pass, then commit on the current branch with a message that says what the review changed. End with a short summary of what you changed and anything you did not do, and why.',
    ...(spec
      ? [
          '',
          `The approved spec is in \`${spec.path}\`:`,
          '',
          '<spec>',
          spec.content.trimEnd(),
          '</spec>',
        ]
      : []),
  ].join('\n');
}

/** Instructions added to a `qa_gen` run: read-only, answer with the checklist. */
export const QA_SYSTEM_PROMPT = [
  'You are running inside coding-factory, a local app that drives Claude Code for its user.',
  'This is a read-only session to write a manual QA checklist for a change. Read the spec, the diff and the code as needed; do not edit files, do not run commands that change anything, and do not call ExitPlanMode.',
  'Answer with the checklist in the structured output. A person follows it by hand before the change is merged.',
].join('\n');

/** First message of a `qa_gen` run: the approved spec and where the change is. */
export function qaGenPrompt(params: {
  key: string;
  title: string;
  baseBranch: string;
  mergeBase: string;
  files: readonly string[];
  specPath: string;
  spec: string;
}): string {
  const { key, title, baseBranch, mergeBase, files, specPath, spec } = params;
  return [
    `Write the manual QA checklist for update ${key}: ${title}.`,
    '',
    `The change is the current branch against ${baseBranch}. See it with \`git diff ${mergeBase}\` (committed work: \`git log ${mergeBase}..HEAD\`). Files changed:`,
    ...files.map((file) => `- ${file}`),
    '',
    'Rules:',
    '- One item per acceptance criterion that needs a human eye (source "criterion").',
    '- Extra items for risky areas of the diff: auth, money, data deletion, migrations, user-visible UI (source "diff").',
    '- No items for what the automated tests already prove. An empty list is a valid answer.',
    '- Each item: a short title, concrete steps a person can follow (commands to run, pages to open, what to click), what they should see, and its risk (low, medium or high).',
    '- Write steps for this repository as it is: real paths, scripts and URLs you found, not guesses.',
    '',
    `The approved spec, from \`${specPath}\`:`,
    '',
    '<spec>',
    spec.trimEnd(),
    '</spec>',
  ].join('\n');
}

/** First message of a `fix` run started from failed QA items. */
export function qaFixPrompt(
  key: string,
  failures: readonly { title: string; steps: readonly string[]; expected: string; note: string }[],
  spec?: { path: string; content: string },
): string {
  return [
    `The user tested update ${key} by hand and some checks failed:`,
    '',
    ...failures.flatMap((item, i) => [
      `<failure n="${i + 1}">`,
      `Check: ${item.title}`,
      ...(item.steps.length > 0 ? ['Steps:', ...item.steps.map((s) => `- ${s}`)] : []),
      ...(item.expected !== '' ? [`Expected: ${item.expected}`] : []),
      `What the user saw: ${item.note}`,
      '</failure>',
      '',
    ]),
    'Fix every failure. Keep the changes small and inside the spec. Make sure typecheck and tests pass, then commit on the current branch with a message that says what QA found. End with a short summary of what you changed and anything you could not fix, and why.',
    ...(spec
      ? [
          '',
          `The approved spec is in \`${spec.path}\`:`,
          '',
          '<spec>',
          spec.content.trimEnd(),
          '</spec>',
        ]
      : []),
  ].join('\n');
}
