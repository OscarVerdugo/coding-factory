import { z } from 'zod';
import { EndReason } from './runs';
import { LinkedRepoIds, Risk } from './updates';

/** Largest message the user can send in a chat, in characters. */
export const CHAT_MESSAGE_MAX_LENGTH = 20_000;

/** An update the agent suggests in a chat. Nothing exists until the user creates it. */
export const ChatProposal = z.object({
  title: z.string(),
  notes: z.string(),
  risk: Risk.nullable(),
  /** Other repos of the project the agent says it touches, besides the chat's repo (ADR 0011). */
  linkedRepoIds: z.array(z.number().int()),
  /** The update the user created from it. Null = not created, or deleted since. */
  update: z.object({ id: z.number().int(), key: z.string() }).nullable(),
});
export type ChatProposal = z.infer<typeof ChatProposal>;

/** One tool call of the agent: `Read`, `src/app.ts`. */
export const ChatStep = z.object({ tool: z.string(), summary: z.string() });
export type ChatStep = z.infer<typeof ChatStep>;

/** A message of the user and the agent's answer to it. */
export const ChatTurn = z.object({
  id: z.number().int(),
  chatId: z.number().int(),
  prompt: z.string(),
  /** Markdown, without the block of suggested updates. Null until the agent answers. */
  answer: z.string().nullable(),
  steps: z.array(ChatStep),
  proposals: z.array(ChatProposal),
  status: z.enum(['running', ...EndReason.options]),
  /** Why it did not finish, for the user. */
  endMessage: z.string().nullable(),
  model: z.string().nullable(),
  /** Estimate from the CLI at list prices. Null when the turn reported none. */
  costUsdEstimate: z.number().nullable(),
  /** Tokens that did not come from the prompt cache. */
  newTokens: z.number().int().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type ChatTurn = z.infer<typeof ChatTurn>;

/** A conversation with the agent about one repo. The agent only reads. */
export const Chat = z.object({
  id: z.number().int(),
  projectId: z.number().int(),
  repoId: z.number().int(),
  repoName: z.string(),
  /** The start of the first message. */
  title: z.string(),
  /** Null when no turn reported a cost. */
  costUsdEstimate: z.number().nullable(),
  active: z.boolean(),
  updatedAt: z.string(),
});
export type Chat = z.infer<typeof Chat>;

export const ChatDetail = Chat.extend({ turns: z.array(ChatTurn) });
export type ChatDetail = z.infer<typeof ChatDetail>;

const ChatText = z.string().trim().min(1).max(CHAT_MESSAGE_MAX_LENGTH);

/** Body of `POST /api/projects/:id/chats`: starts a chat with its first message. */
export const StartChatRequest = z.object({ repoId: z.number().int().positive(), text: ChatText });
export type StartChatRequest = z.infer<typeof StartChatRequest>;

/** Body of `POST /api/chats/:id/messages`. */
export const SendChatMessageRequest = z.object({ text: ChatText });
export type SendChatMessageRequest = z.infer<typeof SendChatMessageRequest>;

/**
 * Body of `POST /api/chats/:id/turns/:turnId/proposals/:index`. `linkedRepoIds` replaces the
 * repos the agent suggested; left out, the agent's are used.
 */
export const CreateFromProposalRequest = z.object({ linkedRepoIds: LinkedRepoIds.optional() });
export type CreateFromProposalRequest = z.infer<typeof CreateFromProposalRequest>;
