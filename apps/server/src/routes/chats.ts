import {
  CreateFromProposalRequest,
  SendChatMessageRequest,
  StartChatRequest,
  type Chat,
  type ChatDetail,
  type ChatTurn,
  type Update,
} from '@factory/shared';
import { and, asc, desc, eq, gte, inArray, notInArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ChatManager, ChatRow } from '../chats/chat-manager';
import {
  CHAT_SYSTEM_PROMPT,
  chatHistory,
  chatPrompt,
  type RepoFact,
  type UpdateFact,
} from '../chats/prompts';
import type { Db } from '../db';
import { chatTurns, chats, projects, repos, updates } from '../db/schema';
import { resolveInsideRoots } from '../fs/paths';
import { HttpError, parseInput } from '../http/errors';
import { CHAT_DISALLOWED_TOOLS } from '../runs/permissions';
import { chatProfile } from '../runs/profile';
import type { SkillStore } from '../skills/skill-store';
import { audit, getOwner, getSettings } from '../services/owner';
import { createUpdate, toUpdate, type RepoRow } from '../services/updates';

const IdParams = z.object({ id: z.coerce.number().int().positive() });
const ProposalParams = IdParams.extend({
  turnId: z.coerce.number().int().positive(),
  index: z.coerce.number().int().min(0),
});

const TITLE_LENGTH = 80;
/** Finished updates told to the agent at the start of a chat. Open ones are all told. */
const RECENT_FINISHED = 10;

/** The first line of the first message. */
function chatTitle(text: string): string {
  const line = text.split('\n')[0]!.trim();
  return line.length <= TITLE_LENGTH ? line : `${line.slice(0, TITLE_LENGTH - 1).trimEnd()}…`;
}

export interface ChatRoutesOptions {
  db: Db;
  chats: ChatManager;
  skills: SkillStore;
}

/** Free conversations with the agent about a project, and the updates it suggests. */
export async function chatRoutes(
  app: FastifyInstance,
  { db, chats: manager, skills }: ChatRoutesOptions,
): Promise<void> {
  function findChat(userId: number, id: number): { chat: ChatRow; repo: RepoRow } {
    const row = db
      .select({ chat: chats, repo: repos })
      .from(chats)
      .innerJoin(repos, eq(chats.repoId, repos.id))
      .innerJoin(projects, eq(chats.projectId, projects.id))
      .where(and(eq(chats.id, id), eq(projects.userId, userId)))
      .get();
    if (!row) throw new HttpError('not_found', `Chat ${id} not found`);
    return row;
  }

  function assertProject(userId: number, id: number): void {
    const project = db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.userId, userId)))
      .get();
    if (!project) throw new HttpError('not_found', `Project ${id} not found`);
  }

  function toChat({ chat, repo }: { chat: ChatRow; repo: RepoRow }): Chat {
    const costs = db
      .select({ cost: chatTurns.costUsdEstimate })
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chat.id))
      .all()
      .flatMap(({ cost }) => (cost === null ? [] : [cost]));
    return {
      id: chat.id,
      projectId: chat.projectId,
      repoId: chat.repoId,
      repoName: repo.name,
      title: chat.title,
      costUsdEstimate: costs.length === 0 ? null : costs.reduce((a, b) => a + b, 0),
      active: manager.isActive(chat.id),
      updatedAt: chat.updatedAt.toISOString(),
    };
  }

  const toDetail = (found: { chat: ChatRow; repo: RepoRow }): ChatDetail => ({
    ...toChat(found),
    turns: manager.turns(found.chat.id),
  });

  /** The updates to tell the agent about: the open and last finished ones, or the changed ones. */
  function updateFacts(projectId: number, since: Date | null): UpdateFact[] {
    const fields = { key: updates.key, title: updates.title, state: updates.state };
    const inProject = eq(updates.projectId, projectId);
    if (since !== null) {
      return db
        .select(fields)
        .from(updates)
        .where(and(inProject, gte(updates.updatedAt, since)))
        .orderBy(asc(updates.number))
        .all();
    }
    const finished = db
      .select(fields)
      .from(updates)
      .where(and(inProject, inArray(updates.state, ['merged', 'discarded'])))
      .orderBy(desc(updates.number))
      .limit(RECENT_FINISHED)
      .all();
    const open = db
      .select(fields)
      .from(updates)
      .where(and(inProject, notInArray(updates.state, ['merged', 'discarded'])))
      .orderBy(asc(updates.number))
      .all();
    return [...finished.reverse(), ...open];
  }

  /** The repos of the chat's project, so the agent can say which ones an update touches. */
  function repoFacts(chat: ChatRow): RepoFact[] {
    return db
      .select({ id: repos.id, name: repos.name })
      .from(repos)
      .where(eq(repos.projectId, chat.projectId))
      .orderBy(asc(repos.id))
      .all()
      .map((r) => ({ name: r.name, current: r.id === chat.repoId }));
  }

  /**
   * A repo was added since the last message: the agent is told the list again. Repo times are
   * in seconds, so one added in the same second counts too: better told twice than missed.
   */
  function reposChangedSince(chat: ChatRow, since: Date): boolean {
    return (
      db
        .select({ id: repos.id })
        .from(repos)
        .where(and(eq(repos.projectId, chat.projectId), gte(repos.createdAt, since)))
        .get() !== undefined
    );
  }

  function send(userId: number, chat: ChatRow, repo: RepoRow, text: string): ChatTurn {
    const settings = getSettings(db, userId);
    // Roots can change after a repo was added: check again before an agent reads it.
    const cwd = resolveInsideRoots(repo.path, settings.allowedRoots);
    const last = db
      .select({ startedAt: chatTurns.startedAt })
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chat.id))
      .orderBy(desc(chatTurns.id))
      .get();
    // Without a session, the agent has seen nothing yet.
    const since = chat.sessionId === null ? null : (last?.startedAt ?? null);
    const turn = manager.send(chat, text, {
      cwd,
      prompt: [
        // A chat that lost its session starts another one, which has to know what was said.
        ...(chat.sessionId === null ? [chatHistory(manager.turns(chat.id))] : []),
        chatPrompt(
          text,
          updateFacts(chat.projectId, since),
          since === null,
          since === null || reposChangedSince(chat, since) ? repoFacts(chat) : [],
        ),
      ]
        .filter((part) => part !== '')
        .join('\n\n'),
      permissionMode: 'plan',
      appendSystemPrompt: CHAT_SYSTEM_PROMPT,
      allowedTools: [],
      disallowedTools: CHAT_DISALLOWED_TOOLS,
      ...chatProfile(cwd, settings, skills.setup(chat.projectId, repo.id)),
    });
    audit(db, userId, 'chat.message', `chat:${chat.id}`, { turnId: turn.id, length: text.length });
    return turn;
  }

  app.get('/api/projects/:id/chats', async (request): Promise<Chat[]> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    assertProject(owner.id, id);
    return db
      .select({ chat: chats, repo: repos })
      .from(chats)
      .innerJoin(repos, eq(chats.repoId, repos.id))
      .where(eq(chats.projectId, id))
      .orderBy(desc(chats.updatedAt), desc(chats.id))
      .all()
      .map(toChat);
  });

  app.post('/api/projects/:id/chats', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const body = parseInput(StartChatRequest, request.body);
    assertProject(owner.id, id);
    const repo = db
      .select()
      .from(repos)
      .where(and(eq(repos.id, body.repoId), eq(repos.projectId, id)))
      .get();
    if (!repo) throw new HttpError('bad_request', `Repo ${body.repoId} is not in this project`);
    // Before the chat exists: a repo that cannot be opened must not leave an empty one.
    resolveInsideRoots(repo.path, getSettings(db, owner.id).allowedRoots);
    const now = new Date();
    const chat = db
      .insert(chats)
      .values({
        projectId: id,
        repoId: repo.id,
        title: chatTitle(body.text),
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    send(owner.id, chat, repo, body.text);
    return reply.code(201).send(toDetail({ chat, repo }));
  });

  app.get('/api/chats/:id', async (request): Promise<ChatDetail> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    return toDetail(findChat(owner.id, id));
  });

  app.post('/api/chats/:id/messages', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    const { text } = parseInput(SendChatMessageRequest, request.body);
    const { chat, repo } = findChat(owner.id, id);
    return reply.code(201).send(send(owner.id, chat, repo, text));
  });

  app.post('/api/chats/:id/stop', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    findChat(owner.id, id);
    await manager.stop(id);
    audit(db, owner.id, 'chat.stop', `chat:${id}`);
    return reply.code(204).send();
  });

  app.delete('/api/chats/:id', async (request, reply) => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    findChat(owner.id, id);
    if (manager.isActive(id)) {
      throw new HttpError('conflict', 'The agent is still answering. Stop it first.');
    }
    db.delete(chats).where(eq(chats.id, id)).run();
    audit(db, owner.id, 'chat.delete', `chat:${id}`);
    return reply.code(204).send();
  });

  /**
   * Creates the update the agent suggested, once, with the repos the user chose. Without a
   * choice, the agent's repos that are still in the project.
   */
  app.post('/api/chats/:id/turns/:turnId/proposals/:index', async (request, reply) => {
    const owner = getOwner(db);
    const { id, turnId, index } = parseInput(ProposalParams, request.params);
    const body = parseInput(CreateFromProposalRequest, request.body ?? {});
    const { chat, repo } = findChat(owner.id, id);
    const row = db
      .select()
      .from(chatTurns)
      .where(and(eq(chatTurns.id, turnId), eq(chatTurns.chatId, id)))
      .get();
    const proposal = row?.proposals[index];
    if (!row || !proposal) throw new HttpError('not_found', 'This suggestion does not exist');
    if (manager.toTurn(row).proposals[index]!.update !== null) {
      throw new HttpError('conflict', 'This suggestion is already an update.');
    }
    const suggested = new Set(proposal.linkedRepoIds ?? []);
    const linkedRepoIds =
      body.linkedRepoIds ??
      db
        .select({ id: repos.id })
        .from(repos)
        .where(eq(repos.projectId, chat.projectId))
        .all()
        .map((r) => r.id)
        .filter((repoId) => suggested.has(repoId) && repoId !== repo.id);
    const update = db.transaction((tx) => {
      const created = createUpdate(tx, owner.id, chat.projectId, {
        title: proposal.title,
        notes: proposal.notes,
        risk: proposal.risk,
        repoId: repo.id,
        linkedRepoIds,
      }).update;
      tx.update(chatTurns)
        .set({
          proposals: row.proposals.map((p, i) =>
            i === index ? { ...p, updateId: created.id } : p,
          ),
        })
        .where(eq(chatTurns.id, turnId))
        .run();
      return created;
    });
    audit(db, owner.id, 'update.create', `update:${update.id}`, {
      key: update.key,
      chatId: id,
      linkedRepoIds,
    });
    const result: Update = toUpdate(db, update, repo);
    return reply.code(201).send(result);
  });
}
