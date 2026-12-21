import type { ElementRef } from '@angular/core';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Chat, ChatDetail, ChatTurn, Repo, WsTopicMessage } from '@factory/shared';
import { LucideCircleAlert, LucidePlus, LucideSquare, LucideTrash2 } from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { LiveService } from '../../core/live.service';
import { LinkedRepos } from '../../shared/linked-repos';
import { Markdown } from '../../shared/markdown';
import { RISK_LABEL } from '../../shared/update-state';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { ToastService } from '../../ui/toast';
import { formatCost } from '../update/run-view';
import { ChatComposer } from './chat-composer';

/** Distance from the end, in pixels, at which the thread keeps following the answer. */
const FOLLOW_PX = 80;

/** The block of suggested updates is JSON for the app: the cards show it when the turn ends. */
export function withoutUpdates(text: string): string {
  return text.replace(/<updates>[\s\S]*$/, '').trimEnd();
}

/** Free conversation with the agent about the project, which can end in new updates. */
@Component({
  selector: 'app-chat-panel',
  imports: [
    RouterLink,
    ChatComposer,
    LinkedRepos,
    Markdown,
    UiButton,
    LucideCircleAlert,
    LucidePlus,
    LucideSquare,
    LucideTrash2,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel chat" aria-labelledby="chat-title">
      <div class="panel__header chat__header">
        <h2 class="panel__title" id="chat-title">Chat</h2>
        @if (list().length > 0) {
          <select
            class="input chat__select"
            aria-label="Conversation"
            [value]="chat()?.id ?? ''"
            (change)="select($any($event.target).value)"
          >
            <option value="" [selected]="chat() === null">New conversation</option>
            @for (c of list(); track c.id) {
              <option [value]="c.id" [selected]="c.id === chat()?.id">{{ c.title }}</option>
            }
          </select>
        }
        <div class="panel__actions">
          @if (chat(); as c) {
            @if (c.costUsdEstimate !== null) {
              <span class="mono subtle chat__cost" title="Estimated cost of this conversation">{{
                cost(c.costUsdEstimate)
              }}</span>
            }
            <button ui-button size="sm" type="button" (click)="opened.emit('new')">
              <svg lucidePlus aria-hidden="true"></svg>New chat
            </button>
            <button
              ui-button
              variant="ghost"
              size="sm"
              icon
              type="button"
              aria-label="Delete this conversation"
              title="Delete this conversation"
              [disabled]="running() !== null"
              (click)="remove(c)"
            >
              <svg lucideTrash2 aria-hidden="true"></svg>
            </button>
          }
        </div>
      </div>

      <p class="cdk-visually-hidden" role="status">{{ announcement() }}</p>
      <div #thread class="thread" (scroll)="onScroll()">
        @if (error(); as message) {
          <p class="callout callout--danger" role="alert">
            <svg lucideCircleAlert aria-hidden="true"></svg>Could not load the conversation:
            {{ message }}
          </p>
        } @else if (loading()) {
          <div class="wait" aria-busy="true">
            <span class="skeleton"></span><span class="skeleton"></span>
            <p class="cdk-visually-hidden" role="status">Loading the conversation…</p>
          </div>
        } @else {
          @for (turn of chat()?.turns ?? []; track turn.id) {
            <article class="turn">
              <p class="ask">{{ turn.prompt }}</p>
              @if (turn.steps.length > 0) {
                <details class="steps">
                  <summary>
                    {{ turn.steps.length === 1 ? '1 step' : turn.steps.length + ' steps' }}
                  </summary>
                  <ul>
                    @for (step of turn.steps; track $index) {
                      <li class="truncate" [title]="step.summary">
                        <span class="muted">{{ step.tool }}</span> {{ step.summary }}
                      </li>
                    }
                  </ul>
                </details>
              }
              @if (answer(turn); as text) {
                <app-markdown [source]="text" />
              }
              @if (turn.status === 'running') {
                <p class="status muted">
                  <span class="dot dot--violet" aria-hidden="true"></span>{{ doing(turn) }}
                </p>
              } @else {
                @if (turn.endMessage; as message) {
                  <p class="callout callout--warn">
                    <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
                  </p>
                }
                @if (turn.proposals.length > 0) {
                  <ul class="ideas" aria-label="Suggested updates">
                    @for (idea of turn.proposals; track $index) {
                      <li class="idea">
                        <div class="idea__head">
                          <h3 class="idea__title">{{ idea.title }}</h3>
                          @if (idea.risk; as risk) {
                            <span class="subtle" [class.high]="risk === 'high'"
                              >{{ riskLabel[risk] }} risk</span
                            >
                          }
                          @if (idea.update; as made) {
                            <a ui-button size="sm" [routerLink]="['/updates', made.id]"
                              >Open {{ made.key }}</a
                            >
                          } @else {
                            <button
                              ui-button
                              size="sm"
                              type="button"
                              [attr.aria-label]="'Create update: ' + idea.title"
                              [disabled]="creating() !== null"
                              [loading]="creating() === turn.id + '-' + $index"
                              (click)="create(turn, $index)"
                            >
                              <svg lucidePlus aria-hidden="true"></svg>Create update
                            </button>
                          }
                        </div>
                        @if (idea.notes !== '') {
                          <app-markdown class="idea__notes" [source]="idea.notes" />
                        }
                        @if (idea.update === null) {
                          <app-linked-repos
                            class="idea__repos"
                            [repos]="repos()"
                            [mainRepoId]="turnRepoId()"
                            [selected]="picked(turn, $index)"
                            (selectedChange)="pick(turn, $index, $event)"
                            [disabled]="creating() !== null"
                            [name]="'idea-' + turn.id + '-' + $index + '-repo'"
                          />
                        }
                      </li>
                    }
                  </ul>
                }
                @if (turn.costUsdEstimate !== null) {
                  <p class="mono subtle turn__cost" title="Estimated at list prices">
                    {{ cost(turn.costUsdEstimate) }}
                    @if (turn.newTokens !== null) {
                      · {{ turn.newTokens.toLocaleString('en-US') }} new tokens
                    }
                  </p>
                }
              }
            </article>
          } @empty {
            <div class="start">
              <p class="start__title">Think out loud with the agent</p>
              <p class="muted">
                It reads the repo and changes nothing. Ask what to do next, or describe an idea: it
                can end in updates that you create with one click.
              </p>
              <div class="start__ideas">
                @for (example of examples; track example) {
                  <button
                    ui-button
                    size="sm"
                    type="button"
                    [disabled]="repos().length === 0"
                    (click)="draft.set(example)"
                  >
                    {{ example }}
                  </button>
                }
              </div>
            </div>
          }
        }
      </div>

      <div class="panel__footer chat__footer">
        @if (chat() === null && repos().length > 1) {
          <label class="chat__repo">
            <span class="muted">Repo</span>
            <select class="input" (change)="repoId.set(+$any($event.target).value)">
              @for (repo of repos(); track repo.id) {
                <option [value]="repo.id" [selected]="repo.id === repoId()">{{ repo.name }}</option>
              }
            </select>
          </label>
        }
        <app-chat-composer
          inputId="chat-message"
          [placeholder]="chat() === null ? 'What do you want to build or know?' : 'Reply…'"
          [hint]="hint()"
          [disabled]="running() !== null || loading() || repos().length === 0"
          [sending]="sending()"
          [(text)]="draft"
          (send)="send($event)"
        />
        @if (running() !== null) {
          <button ui-button type="button" class="chat__stop" (click)="stop()">
            <svg lucideSquare aria-hidden="true"></svg>Stop
          </button>
        }
      </div>
    </section>
  `,
  styles: `
    .chat {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr) auto;
      height: calc(100dvh - 11rem);
      min-height: 26rem;
    }
    .chat__header {
      flex-wrap: wrap;
    }
    .chat__select {
      width: auto;
      max-width: min(24rem, 100%);
      height: var(--control-h-sm);
      font-size: var(--text-xs);
    }
    .chat__cost {
      align-self: center;
      font-size: var(--text-xs);
    }
    .thread {
      overflow-y: auto;
      padding: var(--space-5) var(--space-4);
    }
    .turn {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-3);
      max-width: 50rem;
      margin: 0 auto;
    }
    .turn + .turn {
      margin-top: var(--space-6);
      padding-top: var(--space-6);
      border-top: 1px solid var(--border);
    }
    .ask {
      justify-self: end;
      max-width: 90%;
      padding: var(--space-2) var(--space-3);
      border-radius: var(--radius-lg);
      background: var(--bg-hover);
      font-size: var(--text-md);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .steps {
      min-width: 0;
      font-size: var(--text-xs);
      color: var(--text-subtle);
    }
    .steps summary {
      width: fit-content;
      cursor: pointer;
    }
    .steps ul {
      margin: var(--space-2) 0 0;
      padding: 0 0 0 var(--space-3);
      border-left: 1px solid var(--border);
      list-style: none;
      font-family: var(--font-mono);
    }
    .status {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--text-sm);
      overflow-wrap: anywhere;
    }
    .turn__cost {
      font-size: var(--text-xs);
    }
    .ideas {
      display: grid;
      margin: 0;
      padding: 0;
      list-style: none;
      border: 1px solid var(--border);
      border-radius: var(--radius);
    }
    .idea {
      display: grid;
      gap: var(--space-2);
      padding: var(--space-3) var(--space-4);
    }
    .idea + .idea {
      border-top: 1px solid var(--border);
    }
    .idea__head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-3);
      font-size: var(--text-xs);
    }
    .idea__title {
      flex: 1 1 14rem;
      font-size: var(--text-sm);
    }
    .idea__repos {
      display: block;
      margin-top: var(--space-2);
    }
    .idea__notes {
      color: var(--text-muted);
    }
    .high {
      color: var(--warn);
    }
    .start {
      display: grid;
      gap: var(--space-2);
      max-width: 50rem;
      margin: 0 auto;
      font-size: var(--text-sm);
    }
    .start__title {
      font-size: var(--text-lg);
      font-weight: 600;
    }
    .start__ideas {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
      margin-top: var(--space-2);
    }
    .wait {
      display: grid;
      gap: var(--space-3);
      max-width: 50rem;
      margin: 0 auto;
    }
    .chat__footer {
      flex-wrap: wrap;
      align-items: start;
    }
    .chat__footer app-chat-composer {
      flex: 1 1 16rem;
    }
    .chat__repo {
      display: flex;
      flex-basis: 100%;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--text-xs);
    }
    .chat__repo .input {
      width: auto;
    }
    @media (max-width: 40rem) {
      .start__ideas .btn {
        height: auto;
        padding-block: var(--space-2);
        white-space: normal;
        text-align: left;
      }
    }
  `,
})
export class ChatPanel {
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveService);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<number>();
  readonly repos = input.required<readonly Repo[]>();
  /** From the URL: a chat id, `new`, or nothing for the last conversation. */
  readonly selected = input<string | undefined>();
  /** The conversation to show, for the URL. */
  readonly opened = output<string>();
  /** An update was created from a suggestion. */
  readonly created = output<void>();

  protected readonly riskLabel = RISK_LABEL;
  protected readonly cost = formatCost;
  protected readonly examples = [
    'What should we do next?',
    'Suggest three small updates that improve this project',
    'Explain how this project is organized',
  ];

  protected readonly list = signal<Chat[]>([]);
  protected readonly chat = signal<ChatDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly draft = signal('');
  protected readonly sending = signal(false);
  protected readonly creating = signal<string | null>(null);
  /** Repos the user changed on a suggestion, by `turnId-index`. Others keep the agent's. */
  private readonly picks = signal<ReadonlyMap<string, ReadonlySet<number>>>(new Map());
  /** The repo of the open conversation: the main repo of what it suggests. */
  protected readonly turnRepoId = computed(() => this.chat()?.repoId ?? 0);
  protected readonly repoId = signal(0);
  /** The answer being written: only its last message, as the server keeps it. */
  private readonly streaming = signal<{ turnId: number; messageId: string; text: string } | null>(
    null,
  );
  protected readonly running = computed(
    () => this.chat()?.turns.find((turn) => turn.status === 'running') ?? null,
  );
  protected readonly hint = computed(() => {
    if (this.repos().length === 0) return 'Add a repo first.';
    if (this.running() !== null) return 'The agent is answering.';
    return 'Enter sends, Shift+Enter adds a line. Long conversations cost more per message: start a new one for a new topic.';
  });

  /** For screen readers: the start and the end of an answer, not each word. */
  protected readonly announcement = computed(() => {
    const last = this.chat()?.turns.at(-1);
    if (last === undefined) return '';
    if (last.status === 'running') return 'The agent is answering.';
    return last.status === 'done' ? 'The agent answered.' : (last.endMessage ?? '');
  });

  private readonly thread = viewChild.required<ElementRef<HTMLElement>>('thread');
  private following = true;
  private stopLive: (() => void) | null = null;
  private loadSeq = 0;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.loadSeq++;
      this.stopLive?.();
    });
    effect(() => {
      const projectId = this.projectId();
      const selected = this.selected();
      untracked(() => void this.open(projectId, selected));
    });
    effect(() => {
      const first = this.repos()[0]?.id ?? 0;
      untracked(() => {
        if (!this.repos().some((repo) => repo.id === this.repoId())) this.repoId.set(first);
      });
    });
    afterRenderEffect(() => {
      this.chat();
      this.streaming();
      const el = this.thread().nativeElement;
      if (this.following) el.scrollTop = el.scrollHeight;
    });
  }

  protected onScroll(): void {
    const el = this.thread().nativeElement;
    this.following = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX;
  }

  protected answer(turn: ChatTurn): string {
    const live = this.streaming();
    if (turn.status !== 'running') return turn.answer ?? '';
    return live?.turnId === turn.id ? withoutUpdates(live.text) : '';
  }

  /** What the agent does now, from its last tool call. */
  protected doing(turn: ChatTurn): string {
    const live = this.streaming();
    if (live?.turnId === turn.id) {
      return live.text.includes('<updates>') ? 'Writing the updates' : 'Writing';
    }
    const step = turn.steps.at(-1);
    return step === undefined ? 'Thinking' : `${step.tool} ${step.summary}`.slice(0, 120);
  }

  protected select(id: string): void {
    this.opened.emit(id === '' ? 'new' : id);
  }

  protected async send(text: string): Promise<void> {
    if (this.sending()) return;
    this.sending.set(true);
    this.following = true;
    try {
      const current = this.chat();
      if (current === null) {
        const seq = this.loadSeq;
        const chat = await this.api.startChat(this.projectId(), { repoId: this.repoId(), text });
        this.clearDraft(text);
        // The user went to another conversation meanwhile: this one is in the list.
        if (seq !== this.loadSeq) return;
        this.show(chat);
        void this.loadList();
        this.opened.emit(String(chat.id));
      } else {
        const turn = await this.api.sendChatMessage(current.id, text);
        this.clearDraft(text);
        this.upsert(turn);
      }
    } catch (error) {
      this.toast.error('Could not send the message', errorMessage(error));
    } finally {
      this.sending.set(false);
    }
  }

  /** Keeps what was typed while the message was being sent. */
  private clearDraft(sent: string): void {
    if (this.draft().trim() === sent) this.draft.set('');
  }

  protected async stop(): Promise<void> {
    const chat = this.chat();
    if (chat === null) return;
    try {
      await this.api.stopChat(chat.id);
    } catch (error) {
      this.toast.error('Could not stop the agent', errorMessage(error));
    }
  }

  /** The repos a suggestion will touch besides the chat's: the user's choice, else the agent's. */
  protected picked(turn: ChatTurn, index: number): ReadonlySet<number> {
    const chosen = this.picks().get(`${turn.id}-${index}`) ?? turn.proposals[index]!.linkedRepoIds;
    // A repo removed from the project since the answer cannot be linked: drop it.
    const here = new Set(this.repos().map((repo) => repo.id));
    return new Set([...chosen].filter((id) => here.has(id) && id !== this.turnRepoId()));
  }

  protected pick(turn: ChatTurn, index: number, repoIds: ReadonlySet<number>): void {
    const next = new Map(this.picks());
    next.set(`${turn.id}-${index}`, repoIds);
    this.picks.set(next);
  }

  protected async create(turn: ChatTurn, index: number): Promise<void> {
    this.creating.set(`${turn.id}-${index}`);
    try {
      const update = await this.api.createFromChat(turn.chatId, turn.id, index, [
        ...this.picked(turn, index),
      ]);
      this.upsert({
        ...turn,
        proposals: turn.proposals.map((p, i) =>
          i === index ? { ...p, update: { id: update.id, key: update.key } } : p,
        ),
      });
      this.toast.success('Update created', `${update.key} · ${update.title}`);
      this.created.emit();
    } catch (error) {
      this.toast.error('Could not create the update', errorMessage(error));
    } finally {
      this.creating.set(null);
    }
  }

  protected async remove(chat: Chat): Promise<void> {
    const ok = await this.confirmer.confirm({
      title: 'Delete this conversation?',
      message: 'Its messages are deleted from the app. The updates created from it stay.',
      target: chat.title,
      confirmLabel: 'Delete conversation',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await this.api.deleteChat(chat.id);
      this.toast.success('Conversation deleted');
      await this.loadList();
      this.opened.emit('new');
    } catch (error) {
      this.toast.error('Could not delete the conversation', errorMessage(error));
    }
  }

  private async open(projectId: number, selected: string | undefined): Promise<void> {
    // The chat that was just started is already here, with its live answer.
    if (selected !== undefined && selected === String(this.chat()?.id)) return;
    const seq = ++this.loadSeq;
    this.error.set(null);
    this.loading.set(true);
    this.show(null);
    try {
      const list = await this.api.listChats(projectId);
      if (seq !== this.loadSeq) return;
      this.list.set(list);
      const id = selected === undefined ? list[0]?.id : Number(selected);
      if (id !== undefined && Number.isInteger(id)) {
        const chat = await this.api.getChat(id);
        if (seq !== this.loadSeq) return;
        if (chat.projectId !== projectId) throw new Error('It belongs to another project.');
        this.following = true;
        this.show(chat);
      }
    } catch (error) {
      if (seq === this.loadSeq) this.error.set(errorMessage(error));
    } finally {
      if (seq === this.loadSeq) this.loading.set(false);
    }
  }

  private async loadList(): Promise<void> {
    try {
      this.list.set(await this.api.listChats(this.projectId()));
    } catch {
      // The conversation on screen still works; the list loads again with the page.
    }
  }

  /** Shows a chat and follows it live. */
  private show(chat: ChatDetail | null): void {
    this.stopLive?.();
    this.stopLive = null;
    this.streaming.set(null);
    this.chat.set(chat);
    if (chat === null || this.destroyed) return;
    this.error.set(null);
    this.stopLive = this.live.subscribe(`chat:${chat.id}`, {
      onMessage: (message) => this.onLive(message),
      onReconnect: () => void this.reload(chat.id),
    });
    // A short answer can end before the subscription reaches the server.
    if (chat.active) void this.reload(chat.id);
  }

  private async reload(id: number): Promise<void> {
    try {
      const chat = await this.api.getChat(id);
      if (this.chat()?.id === id) this.chat.set(chat);
    } catch {
      // Live messages go on; a reload of the page shows the error.
    }
  }

  private onLive(message: WsTopicMessage): void {
    if (message.type === 'chat.delta') {
      this.streaming.update((live) =>
        live?.messageId === message.messageId
          ? { ...live, text: live.text + message.text }
          : { turnId: message.turnId, messageId: message.messageId, text: message.text },
      );
    } else if (message.type === 'chat.turn') {
      this.streaming.set(null);
      this.upsert(message.turn);
      // The cost of the conversation is a sum the server makes.
      if (message.turn.status !== 'running') void this.reload(message.turn.chatId);
    }
  }

  private upsert(turn: ChatTurn): void {
    this.chat.update((chat) => {
      if (chat === null || chat.id !== turn.chatId) return chat;
      const known = chat.turns.some((t) => t.id === turn.id);
      return {
        ...chat,
        turns: known ? chat.turns.map((t) => (t.id === turn.id ? turn : t)) : [...chat.turns, turn],
      };
    });
  }
}
