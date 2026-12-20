/**
 * App-level instructions of an update's session (`--append-system-prompt`): the spec, the
 * code and its fixes. A resumed session keeps the text it started with, so what is special
 * to one step goes in that step's message. The hard limits of ADR 0004 do not depend on
 * this text: they live in the repo's settings and hooks.
 */
export const RUN_SYSTEM_PROMPT = [
  'You are running inside coding-factory, a local app that drives Claude Code for its user.',
  'You work in a git worktree on the branch of one update. Stay inside this worktree.',
  'Never push, merge, force-push or delete branches, and never rewrite history: the user does those from the app.',
  'Without approval you may run: git status, diff, log, show, ls-files, rev-parse, add and commit; npm test; npm run <script>; node --test.',
  'An update has two steps in this session: first the spec, which is read-only, then the code. Each message says which step it is.',
  'Read economically: if the repo has a codebase map, start there; search first, then read only the parts of a file you need, and do not read again what you already have.',
  'Keep messages short: do not narrate each step.',
  'Other commands that need approval are sent to the user, who may allow or deny them. Ask only for what the spec needs. If one is denied, say what you needed and why, then continue without it.',
].join('\n');

/** Added to the first message when the app ran the repo's setup command before the agent. */
export function setupDonePrompt(command: string, worktree?: string): string {
  const where =
    worktree === undefined
      ? "the repo's setup command in this worktree"
      : `the setup command of the linked worktree ${worktree}`;
  return `Before you started, the app ran ${where} and it succeeded: \`${command}\`. Do not run it again.`;
}

const QA_RULES = [
  'One item per acceptance criterion that needs a human eye (source "criterion"), plus items for risky areas of the diff: auth, money, data deletion, migrations, user-visible UI (source "diff").',
  'No items for what the automated tests already prove. An empty list is a valid answer.',
  'Each item: a short title, concrete steps a person can follow (commands to run, pages to open, what to click), what they should see, and its risk (low, medium or high). Use real paths, scripts and URLs of this repository, not guesses.',
].map((rule) => `- ${rule}`);

const QA_FORMAT =
  '<qa>{"items":[{"title":"...","steps":["..."],"expected":"...","source":"criterion","risk":"low"}]}</qa>';

/** Asks the agent that wrote the code for the manual checklist, in its last message. */
const QA_BLOCK_PROMPT = [
  `After the summary, in the same message, write the manual QA checklist as JSON in this form: ${QA_FORMAT}`,
  ...QA_RULES,
].join('\n');

/** For a fix: the checklist stays unless the fix changes what a person has to check. */
const QA_UPDATE_PROMPT = [
  `If the fix changes what a person must check by hand, end the same message with the complete new manual QA checklist as JSON in this form: ${QA_FORMAT} Otherwise leave it out: the current checklist stays.`,
  ...QA_RULES,
].join('\n');

/** The text inside the last `<tag>...</tag>`, trimmed; null when there is none or it is empty. */
export function lastBlock(text: string | null, tag: string): string | null {
  if (text === null) return null;
  const end = text.lastIndexOf(`</${tag}>`);
  if (end < 0) return null;
  const start = text.lastIndexOf(`<${tag}>`, end);
  if (start < 0) return null;
  const block = text.slice(start + tag.length + 2, end).trim();
  return block === '' ? null : block;
}

/** The JSON of the last `<qa>` block, without the code fence an agent may put around it. */
export function extractQa(text: string | null): string | null {
  return lastBlock(text, 'qa')?.replace(/^```(?:json)?\s*|\s*```$/g, '') ?? null;
}

/** What the agent asks the user about its draft, in markdown. */
export const extractQuestions = (text: string | null): string | null =>
  lastBlock(text, 'questions');

/** First message of an `implement` run, built from the approved spec. */
export function implementPrompt(
  key: string,
  specPath: string,
  spec: string,
  withChecklist: boolean,
): string {
  return [
    `This is the code step: you may edit files. Implement update ${key}. Its approved spec is in \`${specPath}\` and is copied below.`,
    '',
    "Follow the repository's CLAUDE.md. Meet every acceptance criterion and cover each one with a test.",
    `Before you finish, make sure typecheck and tests pass, then commit your work on the current branch with a clear message. Include \`${specPath}\` in your first commit if it is not committed yet.`,
    'End with a short summary: what changed, and how you verified it.',
    ...(withChecklist ? [QA_BLOCK_PROMPT] : []),
    '',
    '<spec>',
    spec.trimEnd(),
    '</spec>',
  ].join('\n');
}

/** First message of an `implement` run that continues the session of an unfinished one. */
export function continuePrompt(
  key: string,
  specPath: string,
  spec: string,
  withChecklist: boolean,
): string {
  return [
    `Your work on update ${key} stopped before it was finished. Continue from where it stopped; do not start over.`,
    '',
    'First check what is already done with `git status`, `git log` and `git diff`: the last command or edit may have been cut halfway.',
    `Then finish it: meet every acceptance criterion and cover each one with a test. Make sure typecheck and tests pass, and commit your work on the current branch, with \`${specPath}\` if it is not committed yet.`,
    'End with a short summary of the whole update: what changed, and how you verified it.',
    ...(withChecklist ? [QA_BLOCK_PROMPT] : []),
    '',
    'The approved spec, which may have changed since you started:',
    '',
    '<spec>',
    spec.trimEnd(),
    '</spec>',
  ].join('\n');
}

/** The rules of the spec step, in each of its messages. */
const SPEC_STEP_PROMPT = [
  'This is the spec step, and it is read-only: read the repository as needed, but do not edit files and do not run commands that change anything. The app saves the spec from your answer. Once the user approves it, you write the code in this same session.',
  'Reply with the complete spec in markdown inside <spec></spec> tags. Text outside the tags is not saved.',
  'If a decision belongs to the user and changes the spec, write the spec with the option you recommend and add, after it, a short numbered list inside <questions></questions> tags: each question with your recommendation. Do not ask what you can find in the repository. No questions, no tags.',
].join('\n');

/** Message of a `spec` run that continues the session of the last draft with the user's answer. */
export function specReplyPrompt(specPath: string, reply: string): string {
  return [
    'The user answers your draft of the spec:',
    '',
    '<answer>',
    reply.trim(),
    '</answer>',
    '',
    `Update the spec. The user may have edited \`${specPath}\` since you wrote it: read it again and keep their changes.`,
    SPEC_STEP_PROMPT,
  ].join('\n');
}

/** First message of a `spec` run: the idea and the current draft. */
export function specDraftPrompt(
  key: string,
  title: string,
  notes: string,
  specPath: string,
  currentSpec: string,
  /** The user's answer to an earlier draft whose session is not continued. */
  answer?: { questions: string | null; reply: string },
): string {
  return [
    `Write the spec for update ${key}: ${title}.`,
    '',
    notes.trim() !== '' ? `The idea, as the user wrote it:\n${notes.trim()}\n` : '',
    `The current draft in \`${specPath}\` is below. Keep its sections (Goal, Context, Acceptance criteria, Out of scope, Test plan, Notes for the agent) and its first line \`# ${key}: ...\`. Fill them from the idea and what you find in the repository.`,
    'Each acceptance criterion must be checkable by a test or a precise manual step. Set the risk line to low, medium or high (high = auth, payments, data deletion, migrations).',
    'Keep it short: a small change, one branch, one review. If the idea is unclear, write your assumptions under Context.',
    SPEC_STEP_PROMPT,
    '',
    ...(answer !== undefined
      ? [
          ...(answer.questions !== null
            ? ['Questions you asked about the current draft:', '', answer.questions, '']
            : []),
          "The user's answer to the current draft:",
          '',
          '<answer>',
          answer.reply.trim(),
          '</answer>',
          '',
        ]
      : []),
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
  const spec = lastBlock(text, 'spec');
  return spec === null ? null : `${spec}\n`;
}

/**
 * First message of a `fix` run: the user's review. With `spec` set, the run starts a new
 * session (the earlier one is gone), so the message carries the approved spec too.
 */
export function fixPrompt(
  key: string,
  comment: string,
  withChecklist: boolean,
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
    ...(withChecklist ? [QA_UPDATE_PROMPT] : []),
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
    ...QA_RULES,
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
  withChecklist: boolean,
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
    ...(withChecklist ? [QA_UPDATE_PROMPT] : []),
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

/**
 * Added to every prompt of a multi-repo update (ADR 0011): the linked repos the agent can
 * reach with `--add-dir`, each with its worktree on the update's branch.
 */
export function linkedReposPrompt(
  branch: string,
  linked: readonly { name: string; worktreePath: string }[],
): string {
  const lines = linked.map((repo) => `- ${repo.name}: ${repo.worktreePath}`);
  return [
    `This update also touches other repos. Each has its own worktree on the branch ${branch}, and you can read and edit them:`,
    ...lines,
    'Make the changes each repo needs in its own worktree. Commands such as tests run in the worktree of the repo they belong to.',
  ].join('\n');
}
