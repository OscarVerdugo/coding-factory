import { Risk } from '@factory/shared';
import { z } from 'zod';
import { lastBlock } from '../runs/prompts';

/** Most updates the agent may suggest in one answer. */
const MAX_PROPOSALS = 10;

/** Instructions of a chat session (`--append-system-prompt`). */
export const CHAT_SYSTEM_PROMPT = [
  'You are running inside coding-factory, a local app that drives Claude Code for its user.',
  'This is a conversation about the project: questions, ideas, what to do next. It is read-only: read the repository as needed. You cannot edit files or run commands; do not write a plan file and do not call ExitPlanMode. Answer in your message.',
  'Answer in the language the user writes in. Be brief and concrete, and recommend one option instead of listing all of them. Ask only what you cannot find in the repository.',
  'Read economically: if the repo has a codebase map, start there; search first, then read only the parts of a file you need, and do not read again what you already have.',
  'Work is done in updates: one small change, one branch, one review. The app writes the spec and the code later, in another session that does not see this conversation.',
  'When the user asks for updates, or the conversation has settled what to build, end your message with the updates you suggest, as JSON in this form: <updates>[{"title":"...","notes":"...","risk":"low|medium|high"}]</updates>. The user creates the ones they want with a click; never say that you created them.',
  `In each one, the title has at most 120 characters, and the notes hold everything that was decided: what, why, limits and what is out of scope. Write both in the language of the repository's documentation. High risk means auth, payments, data deletion or migrations. Put them in the order to do them, at most ${MAX_PROPOSALS}. Without a suggestion, leave the block out.`,
].join('\n');

/** What the agent must know about an update of the project. */
export interface UpdateFact {
  key: string;
  title: string;
  state: string;
}

/** A message of the user, with the updates the agent does not know about yet. */
export function chatPrompt(text: string, facts: readonly UpdateFact[], first: boolean): string {
  if (facts.length === 0) return text;
  return [
    text,
    '',
    '<project-updates>',
    first ? 'The updates of this project:' : 'Updates created or changed since your last answer:',
    ...facts.map((u) => `- ${u.key} (${u.state}): ${u.title}`),
    '</project-updates>',
  ].join('\n');
}

/** Longest part of an old conversation that is given to a new session, from its end. */
const HISTORY_LENGTH = 20_000;

/** What was said before, for a chat whose Claude session is gone. Empty for a new chat. */
export function chatHistory(turns: readonly { prompt: string; answer: string | null }[]): string {
  const said = turns
    .filter((turn) => turn.answer !== null)
    .map((turn) => `User: ${turn.prompt}\n\nYou: ${turn.answer}`)
    .join('\n\n');
  if (said === '') return '';
  return `<conversation-so-far>\n${said.slice(-HISTORY_LENGTH)}\n</conversation-so-far>`;
}

const Proposals = z
  .array(
    z.object({
      title: z.string().trim().min(1).max(120),
      notes: z.string().trim().max(10_000).default(''),
      risk: Risk.nullable().default(null),
    }),
  )
  .max(MAX_PROPOSALS);
export type Proposal = z.infer<typeof Proposals>[number];

/**
 * Splits the agent's answer into its text and the updates it suggests. When the block is
 * not valid, the answer stays as it was, so the user still sees what the agent wrote.
 */
export function splitAnswer(answer: string): { text: string; proposals: Proposal[] } {
  const whole = { text: answer, proposals: [] };
  const block = lastBlock(answer, 'updates');
  if (block === null) return whole;
  let json: unknown;
  try {
    json = JSON.parse(block.replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    return whole;
  }
  const parsed = Proposals.safeParse(json);
  if (!parsed.success) return whole;
  const end = answer.lastIndexOf('</updates>');
  const start = answer.lastIndexOf('<updates>', end);
  const after = answer.slice(end + '</updates>'.length).trim();
  return {
    text: [answer.slice(0, start).trim(), after].filter((part) => part !== '').join('\n\n'),
    proposals: parsed.data,
  };
}
