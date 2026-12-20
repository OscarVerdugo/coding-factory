import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import type { QaChecklist, QaItem, QaItemInput, QaState, Risk, Update } from '@factory/shared';
import {
  LucideBot,
  LucideCheck,
  LucideCircleCheck,
  LucideCircleX,
  LucidePencil,
  LucidePlus,
  LucideRefreshCw,
  LucideSend,
  LucideTrash,
  LucideTriangleAlert,
  LucideX,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { InlineCodePipe } from '../../shared/inline-code';
import { RISK_LABEL } from '../../shared/update-state';
import { ConfirmService } from '../../ui/confirm';
import { UiButton } from '../../ui/button';
import { UiEmptyState } from '../../ui/empty-state';
import { UiField } from '../../ui/field';
import { ToastService } from '../../ui/toast';

const SOURCE_LABEL: Record<QaItem['source'], string> = {
  criterion: 'criterion',
  diff: 'diff',
  user: 'yours',
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The form for a new check or an edit: steps are one per line. */
interface ItemDraft {
  title: string;
  steps: string;
  expected: string;
  risk: Risk;
}
const EMPTY_DRAFT: ItemDraft = { title: '', steps: '', expected: '', risk: 'low' };

function toInput(draft: ItemDraft): QaItemInput {
  return {
    title: draft.title.trim(),
    steps: draft.steps
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
    expected: draft.expected.trim(),
    risk: draft.risk,
  };
}

/**
 * The QA tab (design-v0.1 §7): the checklist the agent wrote from the spec and the diff.
 * Each check passes or fails with a note; the last pass makes the update ready to merge,
 * and failures go back to the agent together, in one fix run.
 */
@Component({
  selector: 'app-qa-panel',
  imports: [
    InlineCodePipe,
    NgTemplateOutlet,
    UiButton,
    UiEmptyState,
    UiField,
    LucideBot,
    LucideCheck,
    LucideCircleCheck,
    LucideCircleX,
    LucidePencil,
    LucidePlus,
    LucideRefreshCw,
    LucideSend,
    LucideTrash,
    LucideTriangleAlert,
    LucideX,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let u = update();
    <section class="panel" aria-labelledby="qa-title">
      <div class="panel__header qa__header">
        <h2 class="panel__title" id="qa-title">QA</h2>
        @if (checklist(); as c) {
          @if (c.items.length > 0) {
            <span class="mono qa__counts">
              <span>{{ counts().passed }}/{{ c.items.length }} passed</span>
              @if (counts().failed > 0) {
                <span class="qa__failed">{{ counts().failed }} failed</span>
              }
            </span>
          }
          @if (editable()) {
            <span class="qa__tools">
              <button
                ui-button
                variant="ghost"
                size="sm"
                type="button"
                [disabled]="acting() !== null || form() !== null"
                (click)="openForm(null)"
              >
                <svg lucidePlus aria-hidden="true"></svg>Add check
              </button>
              <button
                ui-button
                variant="ghost"
                size="sm"
                type="button"
                [disabled]="acting() !== null"
                [loading]="acting() === 'generate'"
                (click)="regenerate()"
              >
                <svg lucideRefreshCw aria-hidden="true"></svg>Regenerate
              </button>
            </span>
          }
        }
      </div>

      @if (error(); as message) {
        <div class="panel__body">
          <p class="callout callout--danger" role="alert">
            <svg lucideTriangleAlert aria-hidden="true"></svg>
            <span>{{ message }}</span>
          </p>
          <button ui-button size="sm" type="button" (click)="reload()">Try again</button>
        </div>
      } @else if (checklist(); as c) {
        @if (c.generating) {
          <ui-empty-state
            title="Writing the checklist"
            description="The agent reads the spec and the diff, read-only. Follow it in the Run tab."
          >
            <svg icon lucideBot aria-hidden="true"></svg>
            <button ui-button size="sm" type="button" (click)="openTab.emit('run')">
              Open Run tab
            </button>
          </ui-empty-state>
        } @else {
          @if (!c.current && u.state !== 'merged') {
            <p class="callout callout--warn qa__note" role="status">
              <svg lucideTriangleAlert aria-hidden="true"></svg>
              <span
                >The code changed since these checks were made. Approve it again from the Diff tab:
                every check goes back to pending.</span
              >
            </p>
          } @else if (u.state === 'ready_to_merge') {
            <p class="callout qa__note" role="status">
              <svg lucideCircleCheck class="ok" aria-hidden="true"></svg>
              <span>QA passed. The last step is the merge.</span>
              <button ui-button size="sm" type="button" (click)="openTab.emit('merge')">
                Open Merge tab
              </button>
            </p>
          }

          @if (form(); as f) {
            <form class="qa__form" (submit)="saveForm($event)">
              <ui-field label="Check" for="qa-title-input">
                <input
                  id="qa-title-input"
                  class="input"
                  maxlength="300"
                  [value]="f.title"
                  (input)="patchForm({ title: $any($event.target).value })"
                />
              </ui-field>
              <ui-field label="Steps" for="qa-steps-input" hint="One step per line.">
                <textarea
                  id="qa-steps-input"
                  class="input"
                  rows="3"
                  aria-describedby="qa-steps-input-msg"
                  [value]="f.steps"
                  (input)="patchForm({ steps: $any($event.target).value })"
                ></textarea>
              </ui-field>
              <div class="qa__form-row">
                <ui-field label="Expected" for="qa-expected-input">
                  <input
                    id="qa-expected-input"
                    class="input"
                    maxlength="2000"
                    [value]="f.expected"
                    (input)="patchForm({ expected: $any($event.target).value })"
                  />
                </ui-field>
                <ui-field label="Risk" for="qa-risk-input">
                  <select
                    id="qa-risk-input"
                    class="input"
                    (change)="patchForm({ risk: $any($event.target).value })"
                  >
                    @for (r of risks; track r) {
                      <option [value]="r" [selected]="r === f.risk">{{ riskLabel[r] }}</option>
                    }
                  </select>
                </ui-field>
              </div>
              <div class="qa__form-actions">
                <button ui-button type="button" (click)="form.set(null)">Cancel</button>
                <button
                  ui-button
                  variant="primary"
                  type="submit"
                  [disabled]="f.title.trim() === ''"
                  [loading]="acting() === 'save'"
                >
                  {{ editing() === null ? 'Add check' : 'Save check' }}
                </button>
              </div>
            </form>
          }

          @if (c.items.length === 0) {
            @if (form() === null) {
              <ui-empty-state
                [title]="c.problem ? 'The checklist was not written' : 'No manual checks'"
                [description]="
                  c.problem ?? 'Add a check, or finish QA if nothing here needs a human eye.'
                "
              >
                @if (c.problem) {
                  <svg icon lucideTriangleAlert aria-hidden="true"></svg>
                } @else {
                  <svg icon lucideCircleCheck aria-hidden="true"></svg>
                }
                @if (u.state === 'qa') {
                  <button
                    ui-button
                    [variant]="c.problem ? 'secondary' : 'primary'"
                    size="sm"
                    type="button"
                    [loading]="acting() === 'complete'"
                    (click)="complete()"
                  >
                    Finish QA
                  </button>
                }
              </ui-empty-state>
            }
          } @else {
            <ol class="qa__list">
              @for (item of c.items; track item.id) {
                <li class="qa-item" [attr.data-status]="item.status">
                  <span class="qa-item__status" [attr.aria-label]="item.status">
                    @switch (item.status) {
                      @case ('passed') {
                        <svg lucideCircleCheck [size]="16" aria-hidden="true"></svg>
                      }
                      @case ('failed') {
                        <svg lucideCircleX [size]="16" aria-hidden="true"></svg>
                      }
                      @default {
                        <span class="dot" aria-hidden="true"></span>
                      }
                    }
                  </span>
                  <div class="qa-item__main">
                    <div class="qa-item__head">
                      <span class="qa-item__title"
                        ><ng-container
                          [ngTemplateOutlet]="inline"
                          [ngTemplateOutletContext]="{ $implicit: item.title }"
                      /></span>
                      <span class="mono subtle qa-item__source">{{
                        sourceLabel[item.source]
                      }}</span>
                      <span class="qa-item__risk" [class.qa-item__risk--high]="item.risk === 'high'"
                        >{{ riskLabel[item.risk] }} risk</span
                      >
                    </div>
                    @if (item.steps.length > 0) {
                      <ol class="qa-item__steps">
                        @for (step of item.steps; track $index) {
                          <li>
                            <ng-container
                              [ngTemplateOutlet]="inline"
                              [ngTemplateOutletContext]="{ $implicit: step }"
                            />
                          </li>
                        }
                      </ol>
                    }
                    @if (item.expected) {
                      <p class="qa-item__expected">
                        <span class="subtle">Expect</span>&ngsp;<ng-container
                          [ngTemplateOutlet]="inline"
                          [ngTemplateOutletContext]="{ $implicit: item.expected }"
                        />
                      </p>
                    }
                    @if (item.note && failing() !== item.id) {
                      <p
                        class="qa-item__note"
                        [class.qa-item__note--failed]="item.status === 'failed'"
                      >
                        {{ item.note }}
                      </p>
                    }

                    @if (failing() === item.id) {
                      <form class="qa-item__fail" (submit)="fail($event, item)">
                        <ui-field
                          label="What did you see?"
                          [for]="'qa-note-' + item.id"
                          hint="Sent to the agent with the check."
                        >
                          <textarea
                            class="input"
                            rows="2"
                            [id]="'qa-note-' + item.id"
                            [attr.aria-describedby]="'qa-note-' + item.id + '-msg'"
                            [value]="note()"
                            (input)="note.set($any($event.target).value)"
                          ></textarea>
                        </ui-field>
                        <div class="qa__form-actions">
                          <button ui-button size="sm" type="button" (click)="failing.set(null)">
                            Cancel
                          </button>
                          <button
                            ui-button
                            variant="danger"
                            size="sm"
                            type="submit"
                            [disabled]="note().trim() === ''"
                            [loading]="acting() === 'result'"
                          >
                            Mark failed
                          </button>
                        </div>
                      </form>
                    } @else if (editable()) {
                      <div class="qa-item__actions">
                        @if (item.status !== 'passed') {
                          <button
                            ui-button
                            size="sm"
                            type="button"
                            [disabled]="acting() !== null || !c.current"
                            (click)="setResult(item, 'passed')"
                          >
                            <svg lucideCheck aria-hidden="true"></svg>Pass
                          </button>
                        }
                        @if (item.status !== 'failed') {
                          <button
                            ui-button
                            size="sm"
                            type="button"
                            [disabled]="acting() !== null || !c.current"
                            (click)="startFail(item)"
                          >
                            <svg lucideX aria-hidden="true"></svg>Fail
                          </button>
                        }
                        @if (item.status !== 'pending') {
                          <button
                            ui-button
                            variant="ghost"
                            size="sm"
                            type="button"
                            [disabled]="acting() !== null || !c.current"
                            (click)="setResult(item, 'pending')"
                          >
                            Reset
                          </button>
                        }
                        <span class="qa-item__edit">
                          <button
                            ui-button
                            variant="ghost"
                            size="sm"
                            type="button"
                            [attr.aria-label]="'Edit ' + item.title"
                            [disabled]="acting() !== null || form() !== null"
                            (click)="openForm(item)"
                          >
                            <svg lucidePencil aria-hidden="true"></svg>
                          </button>
                          <button
                            ui-button
                            variant="ghost"
                            size="sm"
                            type="button"
                            [attr.aria-label]="'Delete ' + item.title"
                            [disabled]="acting() !== null"
                            (click)="remove(item)"
                          >
                            <svg lucideTrash aria-hidden="true"></svg>
                          </button>
                        </span>
                      </div>
                    }
                  </div>
                </li>
              }
            </ol>
          }

          @if (u.state === 'qa' && counts().failed > 0) {
            <div class="panel__footer qa__footer">
              <span class="subtle qa__hint"
                >The agent continues its session with every failed check and its note.</span
              >
              <button
                ui-button
                variant="primary"
                type="button"
                [disabled]="acting() !== null"
                [loading]="acting() === 'send'"
                (click)="sendFailures()"
              >
                <svg lucideSend aria-hidden="true"></svg>Send
                {{ plural(counts().failed, 'failure') }} to the agent
              </button>
            </div>
          }
        }
      } @else {
        <div class="panel__body" aria-busy="true">
          <span class="skeleton"></span>
          <span class="skeleton"></span>
        </div>
      }
    </section>

    <!-- Untrusted text: interpolation escapes it. The ng-container keeps spaces out of the parts. -->
    <ng-template #inline let-value>
      @for (part of value | inlineCode; track $index) {
        @if (part.code) {
          <code>{{ part.text }}</code>
        } @else {
          <ng-container>{{ part.text }}</ng-container>
        }
      }
    </ng-template>
  `,
  styles: `
    :host {
      display: block;
    }
    .qa__header {
      flex-wrap: wrap;
      gap: var(--space-3);
    }
    .qa__counts {
      display: inline-flex;
      gap: var(--space-2);
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .qa__failed {
      color: var(--danger);
    }
    .qa__tools {
      display: inline-flex;
      gap: var(--space-1);
      margin-left: auto;
    }
    .qa__note {
      margin: var(--space-3) var(--space-4) 0;
      align-items: center;
    }
    .qa__note > span {
      flex: 1;
    }
    .ok {
      color: var(--ok);
    }
    .qa__form {
      display: grid;
      gap: var(--space-3);
      padding: var(--space-4);
      border-bottom: 1px solid var(--border);
    }
    .qa__form-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 10rem;
      gap: var(--space-3);
    }
    .qa__form-actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-2);
    }
    .qa__list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .qa-item {
      display: grid;
      grid-template-columns: 1.25rem minmax(0, 1fr);
      gap: var(--space-3);
      padding: var(--space-4);
    }
    .qa-item + .qa-item {
      border-top: 1px solid var(--border);
    }
    .qa-item__status {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 1.375rem;
      color: var(--text-subtle);
    }
    .qa-item[data-status='passed'] .qa-item__status {
      color: var(--ok);
    }
    .qa-item[data-status='failed'] .qa-item__status {
      color: var(--danger);
    }
    .qa-item__main {
      display: grid;
      gap: var(--space-2);
      min-width: 0;
    }
    .qa-item__main code {
      padding: 0.1em 0.35em;
      border-radius: var(--radius-sm);
      background: var(--bg-hover);
    }
    .qa-item__head {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: var(--space-2);
    }
    .qa-item__title {
      font-size: var(--text-sm);
      font-weight: 500;
      line-height: 1.4;
      text-wrap: pretty;
      overflow-wrap: anywhere;
    }
    .qa-item[data-status='passed'] .qa-item__title {
      color: var(--text-muted);
    }
    .qa-item__source {
      font-size: var(--text-2xs);
    }
    .qa-item__risk {
      margin-left: auto;
      font-size: var(--text-2xs);
      color: var(--text-subtle);
    }
    .qa-item__risk--high {
      color: var(--danger);
    }
    .qa-item__steps {
      list-style: decimal;
      margin: 0;
      padding-left: var(--space-5);
      font-size: var(--text-sm);
      color: var(--text-muted);
      display: grid;
      gap: var(--space-1);
      overflow-wrap: anywhere;
    }
    .qa-item__expected,
    .qa-item__note {
      margin: 0;
      font-size: var(--text-sm);
      overflow-wrap: anywhere;
    }
    .qa-item__note {
      padding: var(--space-2) var(--space-3);
      border-left: 2px solid var(--border-strong);
      color: var(--text-muted);
    }
    .qa-item__note--failed {
      border-left-color: var(--danger);
    }
    .qa-item__fail {
      display: grid;
      gap: var(--space-2);
    }
    .qa-item__actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2);
    }
    .qa-item__edit {
      display: inline-flex;
      gap: var(--space-1);
      margin-left: auto;
    }
    .qa__footer {
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .qa__hint {
      font-size: var(--text-xs);
    }
    .skeleton + .skeleton {
      margin-top: var(--space-2);
    }
    @media (width < 48rem) {
      .qa__form-row {
        grid-template-columns: minmax(0, 1fr);
      }
      .qa-item {
        padding: var(--space-3);
      }
    }
  `,
})
export class QaPanel {
  private readonly api = inject(ApiService);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly update = input.required<Update>();
  /** The update's state changed on the server. */
  readonly stateChanged = output<void>();
  /** The panel points the user to another tab. */
  readonly openTab = output<'run' | 'merge'>();

  protected readonly checklist = signal<QaChecklist | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly acting = signal<
    'save' | 'result' | 'delete' | 'complete' | 'generate' | 'send' | null
  >(null);
  /** The add or edit form; `editing` is the item being edited, null for a new one. */
  protected readonly form = signal<ItemDraft | null>(null);
  protected readonly editing = signal<number | null>(null);
  /** The item whose failure note is being written. */
  protected readonly failing = signal<number | null>(null);
  protected readonly note = signal('');

  protected readonly plural = plural;
  protected readonly risks: readonly Risk[] = ['low', 'medium', 'high'];
  protected readonly riskLabel = RISK_LABEL;
  protected readonly sourceLabel = SOURCE_LABEL;

  protected readonly counts = computed(() => {
    const items = this.checklist()?.items ?? [];
    return {
      passed: items.filter((i) => i.status === 'passed').length,
      failed: items.filter((i) => i.status === 'failed').length,
    };
  });
  /** The checklist can change while the update is in QA and no agent writes it. */
  protected readonly editable = computed(() => {
    const state = this.update().state;
    return (state === 'qa' || state === 'ready_to_merge') && this.checklist()?.generating === false;
  });

  private loadSeq = 0;

  constructor() {
    // Reload when the update changes on the server (the checklist was written, a fix ended).
    effect(() => {
      const u = this.update();
      void u.state;
      void u.updatedAt;
      untracked(() => void this.reload());
    });
  }

  protected async reload(): Promise<void> {
    const seq = ++this.loadSeq;
    this.error.set(null);
    try {
      const checklist = await this.api.getQa(this.update().id);
      if (seq === this.loadSeq) this.checklist.set(checklist);
    } catch (error) {
      if (seq === this.loadSeq) this.error.set(errorMessage(error));
    }
  }

  protected openForm(item: QaItem | null): void {
    this.failing.set(null);
    this.editing.set(item?.id ?? null);
    this.form.set(
      item
        ? {
            title: item.title,
            steps: item.steps.join('\n'),
            expected: item.expected,
            risk: item.risk,
          }
        : { ...EMPTY_DRAFT },
    );
    // The form opens above the list: focus brings it into view from any item.
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('#qa-title-input')?.focus(),
      { injector: this.injector },
    );
  }

  protected patchForm(patch: Partial<ItemDraft>): void {
    this.form.update((f) => (f ? { ...f, ...patch } : f));
  }

  protected async saveForm(event: Event): Promise<void> {
    event.preventDefault();
    const draft = this.form();
    if (!draft || draft.title.trim() === '') return;
    const id = this.editing();
    const ok = await this.act(
      'save',
      id === null ? 'Could not add the check' : 'Could not save the check',
      () =>
        id === null
          ? this.api.addQaItem(this.update().id, toInput(draft))
          : this.api.editQaItem(this.update().id, id, toInput(draft)),
    );
    if (ok) {
      this.form.set(null);
      this.editing.set(null);
    }
  }

  protected startFail(item: QaItem): void {
    this.form.set(null);
    this.note.set(item.note);
    this.failing.set(item.id);
  }

  protected async fail(event: Event, item: QaItem): Promise<void> {
    event.preventDefault();
    const note = this.note().trim();
    if (note === '') return;
    const ok = await this.act('result', 'Could not save the result', () =>
      this.api.setQaResult(this.update().id, item.id, { status: 'failed', note }),
    );
    if (ok) this.failing.set(null);
  }

  protected async setResult(item: QaItem, status: 'passed' | 'pending'): Promise<void> {
    const ok = await this.act('result', 'Could not save the result', () =>
      this.api.setQaResult(this.update().id, item.id, { status, note: item.note }),
    );
    if (ok && status === 'passed' && this.update().state === 'ready_to_merge') {
      this.toast.success('QA passed', `${this.update().key} is ready to merge.`);
    }
  }

  protected async remove(item: QaItem): Promise<void> {
    const ok = await this.confirmer.confirm({
      title: 'Delete this check?',
      message: 'It is removed from the checklist. Regenerating writes a new list.',
      target: item.title,
      confirmLabel: 'Delete check',
      tone: 'danger',
    });
    if (!ok) return;
    await this.act('delete', 'Could not delete the check', () =>
      this.api.deleteQaItem(this.update().id, item.id),
    );
  }

  /** Offered only on an empty checklist, so it always means merging with no manual check. */
  protected async complete(): Promise<void> {
    const u = this.update();
    const confirmed = await this.confirmer.confirm({
      title: 'Finish QA with no checks?',
      message: `Nobody checked this change by hand${
        u.risk !== null ? `, and its risk is ${RISK_LABEL[u.risk].toLowerCase()}` : ''
      }. It will be ready to merge.`,
      target: `${u.key} · ${u.title}`,
      confirmLabel: 'Finish QA',
    });
    if (!confirmed) return;
    const ok = await this.act('complete', 'Could not finish QA', () =>
      this.api.completeQa(this.update().id),
    );
    if (ok) this.toast.success('QA done', `${this.update().key} is ready to merge.`);
  }

  protected async regenerate(): Promise<void> {
    const u = this.update();
    const count = this.checklist()?.items.length ?? 0;
    const ok = await this.confirmer.confirm({
      title: 'Write a new checklist?',
      message:
        count > 0
          ? `The ${plural(count, 'check')} and their results are replaced by a new list the agent writes from the spec and the diff.`
          : 'The agent reads the spec and the diff, read-only, and writes the checks.',
      target: `${u.key} · ${u.title}`,
      confirmLabel: 'Regenerate',
      tone: count > 0 ? 'danger' : 'default',
    });
    if (!ok) return;
    await this.run('generate', 'Could not start the checklist', async () => {
      await this.api.generateQa(u.id);
    });
  }

  protected async sendFailures(): Promise<void> {
    const failed = this.checklist()?.items.filter((i) => i.status === 'failed') ?? [];
    const ok = await this.confirmer.confirm({
      title: `Send ${plural(failed.length, 'failure')} to the agent?`,
      message:
        'The agent continues its session with each failed check and your note, fixes the code and commits. Then you review the new code and approve it again; the checks go back to pending.',
      target: `${this.update().key} · ${this.update().title}`,
      detailsLabel: plural(failed.length, 'failed check'),
      details: failed.map((i) => `${i.title}: ${i.note}`),
      confirmLabel: 'Send to the agent',
    });
    if (!ok) return;
    await this.run('send', 'Could not send the failures', async () => {
      await this.api.sendQaFailures(this.update().id);
      this.openTab.emit('run');
    });
  }

  /** A checklist change: the response carries the checklist and the update. */
  private async act(
    name: NonNullable<ReturnType<typeof this.acting>>,
    failure: string,
    action: () => Promise<QaState>,
  ): Promise<boolean> {
    if (this.acting()) return false;
    this.acting.set(name);
    const before = this.update().state;
    try {
      const { checklist, update } = await action();
      this.checklist.set(checklist);
      if (update.state !== before) this.stateChanged.emit();
      return true;
    } catch (error) {
      this.toast.error(failure, errorMessage(error));
      return false;
    } finally {
      this.acting.set(null);
    }
  }

  /** An action that starts a run: the page reloads the update and the run. */
  private async run(
    name: 'generate' | 'send',
    failure: string,
    action: () => Promise<void>,
  ): Promise<void> {
    if (this.acting()) return;
    this.acting.set(name);
    try {
      await action();
      this.stateChanged.emit();
      await this.reload();
    } catch (error) {
      this.toast.error(failure, errorMessage(error));
    } finally {
      this.acting.set(null);
    }
  }
}
