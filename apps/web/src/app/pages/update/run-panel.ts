import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { unfinishedSession, type Run, type Update, type WsTopicMessage } from '@factory/shared';
import {
  LucideBan,
  LucideBot,
  LucideCheck,
  LucideCircleAlert,
  LucideCircleCheck,
  LucideCircleX,
  LucideFilePen,
  LucideFileText,
  LucideLoaderCircle,
  LucidePause,
  LucidePlay,
  LucideSearch,
  LucideSend,
  LucideShieldAlert,
  LucideShieldCheck,
  LucideSquare,
  LucideTerminal,
  LucideTriangleAlert,
  LucideWrench,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { LiveService } from '../../core/live.service';
import { chipClass } from '../../shared/update-state';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { UiEmptyState } from '../../ui/empty-state';
import { ToastService } from '../../ui/toast';
import {
  EMPTY_LOG,
  END_REASON_LABEL,
  RUN_KIND_LABEL,
  RUN_STATUS,
  addActivity,
  addDelta,
  addSetupOutput,
  addStored,
  formatCost,
  formatDuration,
  formatElapsed,
  isActive,
  isSettingUp,
  limitWarning,
  liveStatus,
  pendingPermissions,
  permissionOutcome,
  runItems,
  type PermissionItem,
  type RunLog,
} from './run-view';

type ToolIcon = 'terminal' | 'edit' | 'read' | 'search' | 'other';

const TOOL_ICON: Record<string, ToolIcon> = {
  Bash: 'terminal',
  PowerShell: 'terminal',
  Edit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Read: 'read',
  Grep: 'search',
  Glob: 'search',
};

/** Pixels from the bottom within which the log keeps following new output. */
const STICK_PX = 48;

/**
 * The Run tab: starts an `implement` run and shows it live (design-v0.1 §9): messages,
 * tool cards, denied commands, turn costs, steer messages, Interrupt and Stop.
 */
@Component({
  selector: 'app-run-panel',
  imports: [
    UiButton,
    UiEmptyState,
    LucideBan,
    LucideBot,
    LucideCheck,
    LucideCircleAlert,
    LucideCircleCheck,
    LucideCircleX,
    LucideFilePen,
    LucideFileText,
    LucideLoaderCircle,
    LucidePause,
    LucidePlay,
    LucideSearch,
    LucideSend,
    LucideShieldAlert,
    LucideShieldCheck,
    LucideSquare,
    LucideTerminal,
    LucideTriangleAlert,
    LucideWrench,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel" aria-labelledby="run-title">
      <div class="panel__header run-header">
        <h2 class="panel__title" id="run-title">Run</h2>
        @if (run(); as r) {
          @if (runs().length > 1) {
            <label class="cdk-visually-hidden" for="run-select">Run</label>
            <select
              id="run-select"
              class="input run-select"
              (change)="select(+$any($event.target).value)"
            >
              @for (item of runs(); track item.id; let i = $index) {
                <option [value]="item.id" [selected]="item.id === r.id">
                  #{{ runs().length - i }} · {{ kindLabel[item.kind] }} ·
                  {{ status(item.status).label }}
                </option>
              }
            </select>
          } @else {
            <span class="run-kind">{{ kindLabel[r.kind] }}</span>
          }
          <span [class]="statusChip()">
            @if (r.status === 'running') {
              <svg lucideLoaderCircle class="spin" [size]="12" aria-hidden="true"></svg>
            }
            {{ status(r.status).label }}
          </span>
          @if (waitingOnYou() > 0 && active()) {
            <span class="chip chip--warn" role="status">
              <svg lucideShieldAlert [size]="12" aria-hidden="true"></svg>Needs your answer
            </span>
          }
          <span class="run-meta mono">
            @if (r.model) {
              <span>{{ r.model }}</span>
            }
            <span>{{ r.numTurns }} {{ r.numTurns === 1 ? 'turn' : 'turns' }}</span>
            <span title="Estimate at list prices from the CLI; not a bill under a subscription"
              >{{ cost(r.costUsdEstimate) }} est.</span
            >
          </span>
        }
        <span class="panel__actions">
          @if (run(); as r) {
            @if (active()) {
              <button
                ui-button
                size="sm"
                type="button"
                [disabled]="r.status !== 'running' || settingUp()"
                [loading]="acting() === 'interrupt'"
                (click)="interrupt()"
              >
                <svg lucidePause aria-hidden="true"></svg>Interrupt
              </button>
              <button
                ui-button
                size="sm"
                variant="danger"
                type="button"
                [loading]="acting() === 'stop'"
                (click)="stop()"
              >
                <svg lucideSquare aria-hidden="true"></svg>Stop
              </button>
            } @else if (canRun()) {
              @if (resumable()) {
                <button
                  ui-button
                  size="sm"
                  type="button"
                  title="Starts a new session. Files already changed stay in the worktree."
                  [disabled]="acting() !== null"
                  (click)="start(true)"
                >
                  Start over
                </button>
              }
              <button
                ui-button
                size="sm"
                variant="primary"
                type="button"
                [loading]="acting() === 'start'"
                (click)="start()"
              >
                <svg lucidePlay aria-hidden="true"></svg
                >{{ resumable() ? 'Continue' : implemented() ? 'Run again' : 'Run agent' }}
              </button>
            }
          }
        </span>
      </div>

      @if (loadError(); as message) {
        <p class="callout callout--danger run-callout" role="alert">
          <svg lucideCircleAlert aria-hidden="true"></svg>Could not load the runs: {{ message }}
        </p>
      } @else if (loading()) {
        <div class="panel__body" aria-busy="true">
          <span class="skeleton"></span>
          <p class="cdk-visually-hidden" role="status">Loading runs…</p>
        </div>
      } @else if (!run()) {
        @if (canRun()) {
          <ui-empty-state
            title="Ready to run"
            description="The agent implements the approved spec in this update's worktree. It can edit files; commands that need approval come to you here."
          >
            <svg icon lucideBot aria-hidden="true"></svg>
            <button
              ui-button
              variant="primary"
              type="button"
              [loading]="acting() === 'start'"
              (click)="start()"
            >
              <svg lucidePlay aria-hidden="true"></svg>Run agent
            </button>
          </ui-empty-state>
        } @else {
          <ui-empty-state
            title="No runs yet"
            description="Approve the spec to let the agent implement it."
          >
            <svg icon lucideBot aria-hidden="true"></svg>
          </ui-empty-state>
        }
      } @else {
        @if (nextStep(); as next) {
          <p class="callout run-next"><strong>Next:</strong> {{ next }}</p>
        }
        @if (limit(); as message) {
          <p class="callout callout--warn run-next" role="status">
            <svg lucideTriangleAlert aria-hidden="true"></svg>{{ message }}
          </p>
        }
        <ol class="log" #log (scroll)="onScroll()" aria-label="Run events">
          @for (item of items(); track item.key) {
            @switch (item.kind) {
              @case ('user') {
                <li class="entry entry--user">
                  @if (item.prompt) {
                    <details>
                      <summary class="entry__who">Prompt sent to the agent</summary>
                      <pre class="entry__pre">{{ item.text }}</pre>
                    </details>
                  } @else {
                    <span class="entry__who">You</span>
                    <p class="entry__text">{{ item.text }}</p>
                  }
                </li>
              }
              @case ('assistant') {
                <li class="entry entry--agent" [attr.aria-busy]="item.streaming">
                  <span class="entry__who">Agent</span>
                  <p class="entry__text">{{ item.text }}</p>
                </li>
              }
              @case ('tool') {
                <li class="entry">
                  <details class="tool" [class.tool--denied]="item.denied !== null">
                    <summary class="tool__summary">
                      @switch (icon(item.name)) {
                        @case ('terminal') {
                          <svg lucideTerminal [size]="14" aria-hidden="true"></svg>
                        }
                        @case ('edit') {
                          <svg lucideFilePen [size]="14" aria-hidden="true"></svg>
                        }
                        @case ('read') {
                          <svg lucideFileText [size]="14" aria-hidden="true"></svg>
                        }
                        @case ('search') {
                          <svg lucideSearch [size]="14" aria-hidden="true"></svg>
                        }
                        @default {
                          <svg lucideWrench [size]="14" aria-hidden="true"></svg>
                        }
                      }
                      <span class="tool__name mono">{{ item.name }}</span>
                      <span class="tool__args mono" [title]="item.summary">{{ item.summary }}</span>
                      @if (item.denied !== null) {
                        <span class="chip chip--warn"
                          ><svg lucideBan [size]="12" aria-hidden="true"></svg>Denied</span
                        >
                      } @else if (item.result === null) {
                        @if (active()) {
                          <svg
                            lucideLoaderCircle
                            class="spin tool__state"
                            [size]="14"
                            aria-label="Running"
                          ></svg>
                        }
                      } @else if (item.result.ok) {
                        <svg
                          lucideCircleCheck
                          class="tool__state tool__state--ok"
                          [size]="14"
                          aria-label="Succeeded"
                        ></svg>
                      } @else {
                        <svg
                          lucideCircleX
                          class="tool__state tool__state--failed"
                          [size]="14"
                          aria-label="Failed"
                        ></svg>
                      }
                    </summary>
                    <div class="tool__body">
                      @if (item.denied !== null) {
                        <p class="tool__denied">{{ item.denied }}</p>
                      }
                      <p class="tool__label">Input</p>
                      <pre class="entry__pre">{{ item.input }}</pre>
                      @if (item.result; as result) {
                        <p class="tool__label">Result</p>
                        <pre class="entry__pre">{{ result.summary || '(empty)' }}</pre>
                      }
                    </div>
                  </details>
                </li>
              }
              @case ('setup') {
                <li class="entry">
                  <!-- Open while it runs and after a failure; folds when it succeeds. -->
                  <details class="tool setup" [open]="item.result ? !item.result.ok : active()">
                    <summary class="tool__summary">
                      <svg lucideTerminal [size]="14" aria-hidden="true"></svg>
                      <span class="setup__name">Setup</span>
                      <span class="tool__args mono">{{ item.command }}</span>
                      @if (item.result; as result) {
                        <span class="mono setup__time">{{ duration(result.durationMs) }}</span>
                        @if (result.ok) {
                          <svg
                            lucideCircleCheck
                            class="tool__state tool__state--ok"
                            [size]="14"
                            aria-label="Succeeded"
                          ></svg>
                        } @else {
                          <svg
                            lucideCircleX
                            class="tool__state tool__state--failed"
                            [size]="14"
                            aria-label="Failed"
                          ></svg>
                        }
                      } @else if (active()) {
                        <svg
                          lucideLoaderCircle
                          class="spin tool__state"
                          [size]="14"
                          aria-label="Running"
                        ></svg>
                      } @else {
                        <span class="setup__time">Did not finish</span>
                      }
                    </summary>
                    <div class="tool__body">
                      @if (item.result?.error; as error) {
                        <p class="setup__error">Failed: {{ error }}.</p>
                      }
                      <p class="tool__label">Output</p>
                      <div class="entry__pre setup__output">
                        <div
                          [textContent]="
                            item.output || (item.result || !active() ? '(empty)' : 'No output yet.')
                          "
                        ></div>
                      </div>
                    </div>
                  </details>
                </li>
              }
              @case ('permission') {
                <li class="entry">
                  @if (item.answer; as answer) {
                    <div class="perm perm--done">
                      <svg
                        lucideShieldCheck
                        class="perm__icon"
                        [size]="14"
                        aria-hidden="true"
                      ></svg>
                      <span class="tool__name mono">{{ item.tool }}</span>
                      <span class="tool__args mono" [title]="item.summary">{{ item.summary }}</span>
                      <span class="chip chip--{{ outcome(answer).tone }}">{{
                        outcome(answer).label
                      }}</span>
                    </div>
                  } @else {
                    <section
                      class="perm perm--pending"
                      role="group"
                      [attr.aria-labelledby]="'perm-' + item.key"
                    >
                      <div class="perm__head">
                        <svg
                          lucideShieldAlert
                          class="perm__icon perm__icon--warn"
                          [size]="16"
                          aria-hidden="true"
                        ></svg>
                        <h3 class="perm__title" [id]="'perm-' + item.key">
                          The agent asks to use {{ item.tool }}
                        </h3>
                      </div>
                      <pre class="entry__pre perm__command">{{ item.summary }}</pre>
                      @if (item.description) {
                        <p class="perm__text">{{ item.description }}</p>
                      }
                      <p class="subtle perm__note">
                        {{ item.reason ?? 'This tool use needs approval.' }}. Denied automatically
                        after 10 minutes without an answer.
                      </p>
                      <div class="perm__actions">
                        <button
                          ui-button
                          type="button"
                          [loading]="answering() === item.requestId + ':deny'"
                          [disabled]="answering() !== null || !active()"
                          (click)="answer(item, 'deny', false)"
                        >
                          <svg lucideBan aria-hidden="true"></svg>Deny
                        </button>
                        <span class="perm__spacer"></span>
                        @if (item.rule) {
                          <button
                            ui-button
                            type="button"
                            [title]="'Allows ' + item.rule + ' for the rest of ' + update().key"
                            [loading]="answering() === item.requestId + ':always'"
                            [disabled]="answering() !== null || !active()"
                            (click)="answer(item, 'allow', true)"
                          >
                            Always for {{ update().key }}
                          </button>
                        }
                        <button
                          ui-button
                          variant="primary"
                          type="button"
                          [loading]="answering() === item.requestId + ':allow'"
                          [disabled]="answering() !== null || !active()"
                          (click)="answer(item, 'allow', false)"
                        >
                          <svg lucideCheck aria-hidden="true"></svg>Allow once
                        </button>
                      </div>
                    </section>
                  }
                </li>
              }
              @case ('turn') {
                <li class="turn mono">
                  <span>{{ reasonLabel[item.reason] }}</span>
                  <span>{{ cost(item.costUsd) }}</span>
                  <span>{{ duration(item.durationMs) }}</span>
                </li>
              }
              @case ('ended') {
                <li class="turn turn--end mono">Run ended · {{ status(item.reason).label }}</li>
              }
            }
          }
        </ol>

        @if (doing(); as now) {
          <!-- Outside the log: it stays in view while the user reads back. -->
          <p class="now">
            <svg lucideLoaderCircle class="spin" [size]="14" aria-hidden="true"></svg>
            <span>{{ now.label }}…</span>
            <span class="mono setup__time">{{ now.elapsed }}</span>
          </p>
        }

        @if (run(); as r) {
          @if (r.endMessage) {
            <p
              class="callout run-callout"
              [class.callout--danger]="r.status === 'error'"
              [class.callout--warn]="r.status !== 'error'"
              role="status"
            >
              <svg lucideTriangleAlert aria-hidden="true"></svg>{{ r.endMessage }}
            </p>
          }
        }

        @if (active()) {
          <form class="panel__footer composer" (submit)="send($event)">
            <label class="cdk-visually-hidden" for="run-message">Message to the agent</label>
            <textarea
              id="run-message"
              class="input composer__input"
              rows="2"
              placeholder="Steer the agent…"
              aria-describedby="run-message-hint"
              [disabled]="settingUp()"
              [value]="message()"
              (input)="message.set($any($event.target).value)"
              (keydown)="onComposerKey($event)"
            ></textarea>
            <button
              ui-button
              type="submit"
              [disabled]="message().trim() === '' || settingUp()"
              [loading]="acting() === 'send'"
            >
              <svg lucideSend aria-hidden="true"></svg>Send
            </button>
            <span class="subtle composer__hint" id="run-message-hint">
              @if (settingUp()) {
                The setup command is running. The agent starts when it succeeds.
              } @else if (run()?.status === 'waiting') {
                Interrupted. Send a message to continue, or Stop.
              } @else {
                Ctrl+Enter sends. The agent reads it after its current step.
              }
            </span>
          </form>
        }
      }
    </section>
  `,
  styles: `
    .run-header {
      flex-wrap: wrap;
      row-gap: var(--space-2);
    }
    .run-select {
      width: auto;
      height: var(--control-h-sm);
      font-size: var(--text-xs);
    }
    .run-meta {
      display: inline-flex;
      gap: var(--space-3);
      font-size: var(--text-xs);
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }
    .log {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-3);
      max-height: min(70vh, 48rem);
      overflow-y: auto;
      padding: var(--space-4);
      margin: 0;
      list-style: none;
    }
    .entry {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-1);
      min-width: 0;
    }
    .entry__who {
      font-size: var(--text-xs);
      font-weight: 500;
      color: var(--text-muted);
      cursor: default;
    }
    details > .entry__who {
      cursor: pointer;
    }
    .entry__text {
      max-width: 88ch;
      font-size: var(--text-md);
      line-height: 1.55;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .entry--user .entry__text {
      color: var(--text-muted);
    }
    .entry__pre {
      margin: var(--space-2) 0 0;
      max-height: 20rem;
      overflow: auto;
      padding: var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--bg-inset);
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      line-height: 1.55;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .tool {
      border: 1px solid var(--border);
      border-radius: var(--radius);
    }
    .tool--denied {
      border-color: color-mix(in srgb, var(--warn) 40%, var(--border));
    }
    .tool__summary,
    .perm--done {
      display: flex;
      align-items: flex-start;
      gap: var(--space-2);
      min-width: 0;
      /* One line is as tall as a control; icons are as tall as a line. */
      padding: calc((var(--control-h) - 1.5em) / 2) var(--space-3);
      font-size: var(--text-xs);
      line-height: 1.5;
    }
    .tool__summary > svg,
    .perm--done > svg {
      flex: none;
      height: 1.5em;
    }
    .tool__summary > .chip,
    .perm--done > .chip {
      flex: none;
      margin-block: calc((1.5em - 1.5rem) / 2);
    }
    .tool__summary {
      color: var(--text-muted);
      cursor: pointer;
      list-style: none;
    }
    .tool__summary::-webkit-details-marker {
      display: none;
    }
    .tool__summary:hover {
      background: var(--bg-hover);
    }
    .tool__name {
      font-size: var(--text-xs);
      font-weight: 500;
      color: var(--text);
    }
    .tool__args {
      /* Wraps. Long scripts stop at four lines; the open card shows all of them. */
      display: -webkit-box;
      flex: 1;
      min-width: 0;
      overflow: hidden;
      overflow-wrap: anywhere;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 4;
    }
    .tool__state {
      flex: none;
    }
    .tool__state--ok {
      color: var(--ok);
    }
    .tool__state--failed {
      color: var(--danger);
    }
    .tool__body {
      padding: 0 var(--space-3) var(--space-3);
      border-top: 1px solid var(--border);
    }
    .tool__label {
      margin-top: var(--space-3);
      font-size: var(--text-xs);
      color: var(--text-subtle);
    }
    .tool__denied {
      margin-top: var(--space-3);
      font-size: var(--text-sm);
      color: var(--warn);
    }
    .setup__name {
      flex: none;
      font-weight: 500;
      color: var(--text);
    }
    .setup__time {
      flex: none;
      color: var(--text-subtle);
    }
    .setup__error {
      margin-top: var(--space-3);
      font-size: var(--text-sm);
      color: var(--danger);
      overflow-wrap: anywhere;
    }
    /* A reversed column stays scrolled to its end: the newest output, where errors are. */
    .setup__output {
      display: flex;
      flex-direction: column-reverse;
    }
    .perm {
      border: 1px solid var(--border);
      border-radius: var(--radius);
    }
    .perm--pending {
      display: grid;
      gap: var(--space-3);
      padding: var(--space-4);
      border-color: color-mix(in srgb, var(--warn) 55%, var(--border));
    }
    .perm__head,
    .now {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }
    .perm__title {
      margin: 0;
      font-size: var(--text-sm);
      font-weight: 600;
    }
    .perm__icon {
      flex: none;
      color: var(--text-subtle);
    }
    .perm__icon--warn {
      color: var(--warn);
    }
    .perm__command {
      margin: 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .perm__text {
      margin: 0;
      font-size: var(--text-sm);
    }
    .perm__note {
      margin: 0;
      font-size: var(--text-xs);
    }
    .perm__actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
    }
    .perm__spacer {
      flex: 1;
    }
    .turn {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      font-size: var(--text-xs);
      color: var(--text-subtle);
      font-variant-numeric: tabular-nums;
    }
    .turn::before,
    .turn::after {
      content: '';
      flex: 1;
      height: 1px;
      background: var(--border);
    }
    .turn--end {
      color: var(--text-muted);
    }
    .now {
      padding: 0 var(--space-4) var(--space-4);
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .run-kind {
      font-size: var(--text-sm);
    }
    .run-next {
      margin: var(--space-4) var(--space-4) 0;
    }
    .run-callout {
      margin: 0 var(--space-4) var(--space-4);
    }
    .composer {
      flex-wrap: wrap;
      align-items: flex-end;
    }
    .composer__input {
      flex: 1 1 20rem;
      height: auto;
      min-height: var(--control-h);
      padding-top: var(--space-2);
      padding-bottom: var(--space-2);
      resize: vertical;
      font-family: var(--font-sans);
    }
    .composer__hint {
      flex-basis: 100%;
      font-size: var(--text-xs);
    }
  `,
})
export class RunPanel {
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveService);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly update = input.required<Update>();
  /** This panel started a run, or saw one start elsewhere: the update's state changed. */
  readonly stateChanged = output<void>();

  protected readonly runs = signal<Run[]>([]);
  protected readonly selectedId = signal<number | null>(null);
  protected readonly log = signal<RunLog>(EMPTY_LOG);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly acting = signal<'start' | 'interrupt' | 'stop' | 'send' | null>(null);
  protected readonly message = signal('');

  protected readonly run = computed(
    () => this.runs().find((r) => r.id === this.selectedId()) ?? null,
  );
  protected readonly active = computed(() => {
    const r = this.run();
    return r !== null && isActive(r.status);
  });
  protected readonly canRun = computed(
    () => this.update().state === 'spec_approved' && !this.runs().some((r) => isActive(r.status)),
  );
  /** An implementation ran before: the button offers another one. */
  protected readonly implemented = computed(() => this.runs().some((r) => r.kind === 'implement'));
  /** The last implementation did not finish: the server continues its session by default. */
  protected readonly resumable = computed(() => unfinishedSession(this.runs()) !== null);
  /** A finished run does not say what comes after it; the update's state does. */
  protected readonly nextStep = computed(() => {
    if (this.runs().some((r) => isActive(r.status))) return null;
    switch (this.update().state) {
      case 'spec_draft':
        return 'review the spec in the Spec tab and approve it.';
      case 'spec_approved':
        if (this.resumable())
          return 'the implementation is not finished. Continue it: the agent keeps its session and its changes.';
        return this.implemented()
          ? 'the implementation is not finished. Run the agent again.'
          : 'the spec is approved and nothing is implemented yet. Run the agent to build it.';
      case 'agent_done':
      case 'in_review':
        return 'review the changes in the Diff tab.';
      case 'qa':
        return 'go through the checks in the QA tab.';
      case 'ready_to_merge':
        return 'every check passed. Merge it from the Merge tab.';
      default:
        return null;
    }
  });
  protected readonly items = computed(() => runItems(this.log()));
  /** The agent has not started yet: there is nothing to interrupt or steer. */
  protected readonly settingUp = computed(() => this.active() && isSettingUp(this.items()));
  /** Ticks while a run is active, for the elapsed time of the current step. */
  private readonly now = signal(Date.now());
  protected readonly doing = computed(() => {
    if (this.run()?.status !== 'running' || this.settingUp()) return null;
    const live = liveStatus(this.log());
    return live === null
      ? null
      : { label: live.label, elapsed: formatElapsed(this.now() - Date.parse(live.since)) };
  });
  /** Only for the newest run: an older one says nothing about the limit now. */
  protected readonly limit = computed(() =>
    this.run() !== null && this.run() === this.runs()[0]
      ? limitWarning(this.log(), new Date(this.now()))
      : null,
  );
  protected readonly waitingOnYou = computed(() => pendingPermissions(this.items()).length);
  protected readonly statusChip = computed(() => {
    const r = this.run();
    return r ? chipClass(RUN_STATUS[r.status].tone) : 'chip';
  });

  protected readonly kindLabel = RUN_KIND_LABEL;
  protected readonly reasonLabel = END_REASON_LABEL;
  protected readonly cost = formatCost;
  protected readonly duration = formatDuration;
  protected status(s: Run['status']) {
    return RUN_STATUS[s];
  }
  protected icon(name: string): ToolIcon {
    return TOOL_ICON[name] ?? 'other';
  }

  private readonly logEl = viewChild<ElementRef<HTMLElement>>('log');
  private stick = true;
  /** Live messages for the selected run that arrive while its stored events load. */
  private pending: Extract<WsTopicMessage, { type: 'run.event' }>[] | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.unsubscribe?.());

    // Follow one update's topic; the router reuses the page when only the id changes.
    let currentId: number | null = null;
    effect(() => {
      const id = this.update().id;
      if (id === currentId) return;
      currentId = id;
      untracked(() => {
        this.unsubscribe?.();
        this.unsubscribe = this.live.subscribe(`update:${id}`, {
          onMessage: (m) => this.onLive(m),
          onReconnect: () => void this.reload(),
        });
        void this.reload();
      });
    });

    effect((onCleanup) => {
      if (!this.active()) return;
      this.now.set(Date.now());
      const timer = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(timer));
    });

    // Keep the newest output in view unless the user scrolled up to read.
    effect(() => {
      this.items();
      const el = this.logEl()?.nativeElement;
      if (!el || !this.stick) return;
      queueMicrotask(() => (el.scrollTop = el.scrollHeight));
    });
  }

  protected onScroll(): void {
    const el = this.logEl()?.nativeElement;
    if (el) this.stick = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
  }

  /** `<requestId>:<allow|always|deny>` while an answer is being sent. */
  protected readonly answering = signal<string | null>(null);
  protected readonly outcome = permissionOutcome;

  protected async answer(
    item: PermissionItem,
    decision: 'allow' | 'deny',
    always: boolean,
  ): Promise<void> {
    const r = this.run();
    if (!r || this.answering() !== null) return;
    this.answering.set(`${item.requestId}:${always ? 'always' : decision}`);
    try {
      await this.api.answerPermission(r.updateId, r.id, item.requestId, { decision, always });
      this.stick = true;
    } catch (error) {
      this.toast.error('Could not answer the request', errorMessage(error));
    } finally {
      this.answering.set(null);
    }
  }

  protected async select(runId: number): Promise<void> {
    this.selectedId.set(runId);
    this.log.set(EMPTY_LOG);
    this.stick = true;
    await this.loadRun(runId);
  }

  protected async start(fresh = false): Promise<void> {
    if (this.acting()) return;
    this.acting.set('start');
    try {
      const run = await this.api.startRun(this.update().id, fresh);
      this.upsert(run);
      this.selectedId.set(run.id);
      this.log.set(EMPTY_LOG);
      this.stateChanged.emit();
      await this.loadRun(run.id);
    } catch (error) {
      this.toast.error('Could not start the run', errorMessage(error));
    } finally {
      this.acting.set(null);
    }
  }

  protected async interrupt(): Promise<void> {
    const r = this.run();
    if (!r || this.acting()) return;
    this.acting.set('interrupt');
    try {
      await this.api.interruptRun(r.updateId, r.id);
    } catch (error) {
      this.toast.error('Could not interrupt the run', errorMessage(error));
    } finally {
      this.acting.set(null);
    }
  }

  protected async stop(): Promise<void> {
    const r = this.run();
    if (!r || this.acting()) return;
    const ok = await this.confirmer.confirm({
      title: `Stop run #${this.runs().length - this.runs().indexOf(r)}?`,
      message: this.settingUp()
        ? 'The setup command is stopped and the agent does not start. You can run again later.'
        : 'The agent process is stopped. Files it already changed stay in the worktree; you can run again later.',
      target: this.update().worktreePath ?? this.update().key,
      confirmLabel: 'Stop run',
      tone: 'danger',
    });
    if (!ok) return;
    this.acting.set('stop');
    try {
      await this.api.stopRun(r.updateId, r.id);
    } catch (error) {
      this.toast.error('Could not stop the run', errorMessage(error));
    } finally {
      this.acting.set(null);
    }
  }

  protected onComposerKey(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void this.send();
    }
  }

  protected async send(event?: Event): Promise<void> {
    event?.preventDefault();
    const r = this.run();
    const text = this.message().trim();
    if (!r || text === '' || this.acting() || this.settingUp()) return;
    this.acting.set('send');
    try {
      await this.api.sendRunMessage(r.updateId, r.id, text);
      this.message.set('');
      this.stick = true;
    } catch (error) {
      this.toast.error('Could not send the message', errorMessage(error));
    } finally {
      this.acting.set(null);
    }
  }

  private async reload(): Promise<void> {
    const updateId = this.update().id;
    try {
      const runs = await this.api.listRuns(updateId);
      if (updateId !== this.update().id) return;
      this.runs.set(runs);
      this.loadError.set(null);
      const keep = runs.find((r) => r.id === this.selectedId());
      const selected = keep ?? runs[0] ?? null;
      if (selected === null) {
        this.selectedId.set(null);
        this.log.set(EMPTY_LOG);
      } else {
        if (selected.id !== this.selectedId()) {
          this.selectedId.set(selected.id);
          this.log.set(EMPTY_LOG);
        }
        await this.loadRun(selected.id);
      }
    } catch (error) {
      this.loadError.set(errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  private async loadRun(runId: number): Promise<void> {
    this.pending = [];
    try {
      const detail = await this.api.getRun(this.update().id, runId);
      if (this.selectedId() !== runId) return;
      this.upsert(detail.run);
      let log = addStored(this.log(), detail.events);
      for (const m of this.pending ?? []) log = this.applyEvent(log, m);
      this.log.set(log);
    } catch (error) {
      this.toast.error('Could not load the run', errorMessage(error));
    } finally {
      this.pending = null;
    }
  }

  private onLive(message: WsTopicMessage): void {
    if (message.type === 'run.changed') {
      const known = this.runs().find((r) => r.id === message.run.id);
      this.upsert(message.run);
      if (!known && !this.active()) {
        // A run started elsewhere (another tab): follow it.
        void this.select(message.run.id);
      }
      // The page refreshes itself when a run ends; a run started elsewhere is news to it.
      if (!known) this.stateChanged.emit();
      return;
    }
    if (message.type !== 'run.event' || message.runId !== this.selectedId()) return;
    if (this.pending !== null) {
      this.pending.push(message);
      return;
    }
    this.log.update((log) => this.applyEvent(log, message));
  }

  private applyEvent(log: RunLog, m: Extract<WsTopicMessage, { type: 'run.event' }>): RunLog {
    if (m.seq === null) {
      if (m.event.type === 'message.delta') return addDelta(log, m.event.messageId, m.event.text);
      if (m.event.type === 'activity') return addActivity(log, m.event, m.at);
      return m.event.type === 'setup.output' ? addSetupOutput(log, m.event.text) : log;
    }
    return addStored(log, [{ seq: m.seq, event: m.event, at: m.at }]);
  }

  private upsert(run: Run): void {
    this.runs.update((runs) => {
      const index = runs.findIndex((r) => r.id === run.id);
      if (index === -1) return [run, ...runs].sort((a, b) => b.id - a.id);
      const next = [...runs];
      next[index] = run;
      return next;
    });
  }
}
