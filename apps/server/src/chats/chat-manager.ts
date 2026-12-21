import type { AgentDriver, RunHandle, StartRunInput } from '@factory/engine';
import { toolSummary, type ChatTurn, type EndReason, type RunEventOf } from '@factory/shared';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db';
import { chatTurns, chats, repos, updates } from '../db/schema';
import { HttpError } from '../http/errors';
import { endMessage } from '../runs/end-message';
import { chatTopic, type TopicHub } from '../runs/hub';
import { namedRepoIds, splitAnswer } from './prompts';

export type ChatRow = typeof chats.$inferSelect;
export type ChatTurnRow = typeof chatTurns.$inferSelect;

export const CHAT_RESTART_MESSAGE =
  'The server stopped before the agent answered. Send the message again.';

export const CHAT_SESSION_GONE_MESSAGE =
  'Claude no longer has this conversation on this computer. Send the message again: the agent will get what was said and go on.';

/** What the CLI says when `--resume` finds nothing. */
const SESSION_GONE = /No conversation found with session ID/i;

/** Longest line kept for a tool call. */
const STEP_LENGTH = 300;

interface ActiveTurn {
  chatId: number;
  projectId: number;
  repoId: number;
  handle: RunHandle;
  finished: Promise<void>;
}

/**
 * Runs the turns of the project chats: one process per message, all in the chat's session.
 * Chats only read, so they do not take the repo's place for runs. A turn keeps the answer
 * and one line per tool call, not the raw events.
 */
export class ChatManager {
  /** By chat: a chat answers one message at a time. */
  private readonly active = new Map<number, ActiveTurn>();

  constructor(
    private readonly db: Db,
    private readonly driver: AgentDriver,
    private readonly hub: TopicHub,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Closes the turns that a previous server process left open. */
  recover(): void {
    this.db
      .update(chatTurns)
      .set({ status: 'error', endMessage: CHAT_RESTART_MESSAGE, endedAt: this.now() })
      .where(eq(chatTurns.status, 'running'))
      .run();
  }

  isActive(chatId: number): boolean {
    return this.active.has(chatId);
  }

  isProjectActive(projectId: number): boolean {
    return [...this.active.values()].some((turn) => turn.projectId === projectId);
  }

  /** `text` is what the user wrote; `input.prompt` may add context for the agent. */
  send(chat: ChatRow, text: string, input: StartRunInput): ChatTurn {
    if (this.active.has(chat.id)) {
      throw new HttpError('conflict', 'The agent is still answering. Wait for it or stop it.');
    }
    const at = this.now();
    const row = this.db
      .insert(chatTurns)
      .values({ chatId: chat.id, prompt: text, startedAt: at })
      .returning()
      .get();
    this.db.update(chats).set({ updatedAt: at }).where(eq(chats.id, chat.id)).run();
    let handle: RunHandle;
    try {
      handle =
        chat.sessionId !== null
          ? this.driver.resume(chat.sessionId, input)
          : this.driver.start(input);
    } catch (error) {
      const driverError = error instanceof Error ? error.message : String(error);
      const failed = this.change(chat.id, row.id, {
        status: 'error',
        endMessage: endMessage('error', { driverError, turnErrors: [] }),
        endedAt: this.now(),
      });
      return this.toTurn(failed ?? row);
    }
    const active: ActiveTurn = {
      chatId: chat.id,
      projectId: chat.projectId,
      repoId: chat.repoId,
      handle,
      finished: Promise.resolve(),
    };
    this.active.set(chat.id, active);
    active.finished = this.consume(active, row.id, input.cwd);
    const turn = this.toTurn(row);
    this.hub.publish({ type: 'chat.turn', topic: chatTopic(chat.id), turn });
    return turn;
  }

  async stop(chatId: number): Promise<void> {
    const active = this.active.get(chatId);
    if (!active) throw new HttpError('conflict', 'The agent is not answering.');
    await active.handle.stop();
    await active.finished;
  }

  async stopAll(): Promise<void> {
    const running = [...this.active.values()];
    await Promise.all(running.map((turn) => turn.handle.stop()));
    await Promise.all(running.map((turn) => turn.finished));
  }

  turns(chatId: number): ChatTurn[] {
    return this.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.chatId, chatId))
      .orderBy(asc(chatTurns.id))
      .all()
      .map((row) => this.toTurn(row));
  }

  toTurn(row: ChatTurnRow): ChatTurn {
    const ids = row.proposals.flatMap((p) => (p.updateId !== null ? [p.updateId] : []));
    const created =
      ids.length === 0
        ? []
        : this.db
            .select({ id: updates.id, key: updates.key })
            .from(updates)
            .where(inArray(updates.id, ids))
            .all();
    return {
      id: row.id,
      chatId: row.chatId,
      prompt: row.prompt,
      answer: row.answer,
      steps: row.steps,
      proposals: row.proposals.map(({ updateId, linkedRepoIds, ...proposal }) => ({
        ...proposal,
        linkedRepoIds: linkedRepoIds ?? [],
        update: created.find((u) => u.id === updateId) ?? null,
      })),
      status: row.status,
      endMessage: row.endMessage,
      model: row.model,
      costUsdEstimate: row.costUsdEstimate,
      newTokens: row.newTokens,
      startedAt: row.startedAt.toISOString(),
      endedAt: row.endedAt?.toISOString() ?? null,
    };
  }

  private async consume(active: ActiveTurn, turnId: number, cwd: string): Promise<void> {
    const { chatId } = active;
    const steps: ChatTurn['steps'] = [];
    let answer: string | null = null;
    let cost: number | null = null;
    let newTokens: number | null = null;
    let errors: string[] = [];
    let limit: RunEventOf<'limit'> | null = null;
    let ended: { reason: EndReason; error: string | null } = {
      reason: 'error',
      error: 'The agent ended without a final event.',
    };
    try {
      for await (const { events } of active.handle.output) {
        for (const event of events) {
          switch (event.type) {
            case 'run.started':
              this.db
                .update(chats)
                .set({ sessionId: event.sessionId })
                .where(eq(chats.id, chatId))
                .run();
              this.change(chatId, turnId, { model: event.model });
              break;
            case 'message.delta':
              this.hub.publish({
                type: 'chat.delta',
                topic: chatTopic(chatId),
                turnId,
                messageId: event.messageId,
                text: event.text,
              });
              break;
            case 'message':
              if (event.parentToolUseId === null) answer = event.text;
              break;
            case 'tool.call':
              steps.push({
                tool: event.name,
                summary: toolSummary(event.name, event.input, cwd).slice(0, STEP_LENGTH),
              });
              this.change(chatId, turnId, { steps });
              break;
            case 'usage':
              newTokens = (newTokens ?? 0) + event.inputTokens + event.cacheWrite;
              if (event.model !== undefined) this.change(chatId, turnId, { model: event.model });
              break;
            case 'limit':
              limit = event;
              break;
            case 'turn.ended':
              cost = (cost ?? 0) + event.costUsdEstimate;
              errors = event.errors;
              if (event.reason === 'done') answer = event.text ?? answer;
              break;
            case 'run.ended':
              ended = event;
              break;
            default:
              break;
          }
        }
      }
    } catch (error) {
      ended = { reason: 'error', error: error instanceof Error ? error.message : String(error) };
    } finally {
      this.active.delete(chatId);
    }
    const gone =
      ended.reason === 'error' && [...errors, ended.error ?? ''].some((e) => SESSION_GONE.test(e));
    if (gone) {
      this.db.update(chats).set({ sessionId: null }).where(eq(chats.id, chatId)).run();
    }
    const { text, proposals } = splitAnswer(answer ?? '');
    const projectRepos =
      proposals.length === 0
        ? []
        : this.db
            .select({ id: repos.id, name: repos.name })
            .from(repos)
            .where(eq(repos.projectId, active.projectId))
            .all();
    this.change(chatId, turnId, {
      status: ended.reason,
      answer: text === '' ? null : text,
      proposals: proposals.map(({ repos: names, ...proposal }) => ({
        ...proposal,
        linkedRepoIds: namedRepoIds(names, projectRepos, active.repoId),
        updateId: null,
      })),
      costUsdEstimate: cost,
      newTokens,
      endMessage: gone
        ? CHAT_SESSION_GONE_MESSAGE
        : endMessage(ended.reason, {
            driverError: ended.error,
            turnErrors: errors,
            limit: limit?.status === 'rejected' ? limit : null,
            now: this.now(),
          }),
      endedAt: this.now(),
    });
  }

  private change(
    chatId: number,
    turnId: number,
    changes: Partial<typeof chatTurns.$inferInsert>,
  ): ChatTurnRow | undefined {
    const row = this.db
      .update(chatTurns)
      .set(changes)
      .where(eq(chatTurns.id, turnId))
      .returning()
      .get();
    if (row) {
      this.hub.publish({ type: 'chat.turn', topic: chatTopic(chatId), turn: this.toTurn(row) });
    }
    return row;
  }
}
