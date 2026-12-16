import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  untracked,
  inject,
  input,
  numberAttribute,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Risk, Spec, Update } from '@factory/shared';
import {
  LucideCheck,
  LucideCircleAlert,
  LucideFileText,
  LucideGitBranch,
  LucideSave,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { ProjectsStore } from '../../core/projects.store';
import { RISK_LABEL, STATE_INFO, chipClass } from '../../shared/update-state';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { ToastService } from '../../ui/toast';

/** States in which the spec can still be edited (design-v0.1 §5). */
const EDITABLE: ReadonlySet<Update['state']> = new Set(['spec_draft', 'spec_approved']);

@Component({
  selector: 'app-update-page',
  imports: [
    RouterLink,
    UiButton,
    LucideCheck,
    LucideCircleAlert,
    LucideFileText,
    LucideGitBranch,
    LucideSave,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  template: `
    <header class="page-bar">
      <nav class="page-bar__crumbs" aria-label="Breadcrumb">
        <a routerLink="/">Projects</a>
        <span class="page-bar__sep" aria-hidden="true">/</span>
        @if (update(); as u) {
          @if (project(); as p) {
            <a class="crumb-project" [routerLink]="['/projects', p.id]">{{ p.name }}</a>
            <span class="page-bar__sep" aria-hidden="true">/</span>
          }
          <span class="key">{{ u.key }}</span>
          <h1 class="page-title" aria-current="page">{{ u.title }}</h1>
          <span [class]="stateChip()">{{ stateLabel() }}</span>
        }
      </nav>
    </header>

    <div class="page-body">
      @if (update(); as u) {
        <section class="panel" aria-labelledby="details-title">
          <div class="panel__header">
            <h2 class="panel__title" id="details-title">Details</h2>
          </div>
          <dl class="facts">
            <div>
              <dt>Repo</dt>
              <dd>{{ u.repoName }}</dd>
            </div>
            <div>
              <dt>Base</dt>
              <dd>{{ u.baseBranch }}</dd>
            </div>
            <div>
              <dt>Branch</dt>
              <dd class="facts__branch" [class.zero]="!u.branch">
                {{ u.branch ?? 'not created yet' }}
              </dd>
            </div>
            <div class="facts__wide">
              <dt>Worktree</dt>
              <dd [class.zero]="!u.worktreePath">
                @if (u.worktreePath; as path) {
                  <span class="truncate-start" [title]="path"
                    ><bdi>{{ path }}</bdi></span
                  >
                } @else {
                  {{ u.state === 'discarded' ? 'removed' : 'not created yet' }}
                }
              </dd>
            </div>
            <div>
              <dt><label for="update-risk">Risk</label></dt>
              <dd>
                <select
                  id="update-risk"
                  class="input risk"
                  [disabled]="u.state === 'discarded' || u.state === 'merged'"
                  [value]="u.risk ?? ''"
                  (change)="setRisk($any($event.target).value)"
                >
                  <option value="">Not set</option>
                  @for (r of risks; track r) {
                    <option [value]="r">{{ riskLabel[r] }}</option>
                  }
                </select>
              </dd>
            </div>
          </dl>
        </section>

        <section class="panel" aria-labelledby="spec-title">
          <div class="panel__header">
            <h2 class="panel__title" id="spec-title">Spec</h2>
            @if (u.specPath) {
              <span class="mono subtle spec-path">{{ u.specPath }}</span>
            }
            @if (spec() && editable()) {
              <span class="panel__actions">
                @if (dirty()) {
                  <span class="chip chip--warn">Unsaved</span>
                } @else if (spec()?.approved) {
                  <span class="chip chip--ok"
                    ><svg lucideCheck [size]="12" aria-hidden="true"></svg>Approved</span
                  >
                } @else {
                  <span class="chip">Saved</span>
                }
              </span>
            }
          </div>

          @switch (u.state) {
            @case ('idea') {
              <div class="panel__body start">
                @if (u.notes) {
                  <p class="notes">{{ u.notes }}</p>
                } @else {
                  <p class="muted">No notes. The spec starts from a blank goal.</p>
                }
                <div class="start__row">
                  <p class="subtle start__text">
                    Creates a branch from <span class="mono">{{ u.baseBranch }}</span> in its own
                    worktree, then writes <span class="mono">specs/{{ u.key }}.md</span> there. Your
                    checkout of {{ u.repoName }} is not touched.
                  </p>
                  <button
                    ui-button
                    variant="primary"
                    type="button"
                    [loading]="busy()"
                    (click)="startSpec()"
                  >
                    <svg lucideFileText aria-hidden="true"></svg>Start spec
                  </button>
                </div>
              </div>
            }
            @case ('discarded') {
              <div class="panel__body">
                <p class="muted">
                  Discarded. The worktree was removed.
                  @if (u.branch) {
                    The branch <span class="mono">{{ u.branch }}</span> is still in
                    {{ u.repoName }}.
                  }
                </p>
              </div>
            }
            @default {
              @if (specError(); as message) {
                <p class="callout callout--danger spec-error" role="alert">
                  <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
                </p>
              } @else if (spec()) {
                <label class="cdk-visually-hidden" for="spec-editor">Spec markdown</label>
                <textarea
                  id="spec-editor"
                  class="editor"
                  spellcheck="false"
                  [readOnly]="!editable()"
                  [value]="draft()"
                  (input)="draft.set($any($event.target).value)"
                  (keydown)="onEditorKey($event)"
                ></textarea>
                @if (editable()) {
                  <div class="panel__footer spec-footer">
                    <span class="subtle spec-hint">
                      @if (u.state === 'spec_approved') {
                        Saving a change sends the spec back to draft for approval.
                      } @else {
                        Approve when the goal and acceptance criteria are right. Ctrl+S saves.
                      }
                    </span>
                    <button
                      ui-button
                      type="button"
                      [disabled]="!dirty()"
                      [loading]="saving()"
                      (click)="save()"
                    >
                      <svg lucideSave aria-hidden="true"></svg>Save
                    </button>
                    @if (u.state === 'spec_draft') {
                      <button
                        ui-button
                        variant="primary"
                        type="button"
                        [disabled]="dirty() || saving()"
                        [title]="dirty() ? 'Save first' : ''"
                        [loading]="busy()"
                        (click)="approve()"
                      >
                        <svg lucideCheck aria-hidden="true"></svg>Approve spec
                      </button>
                    }
                  </div>
                }
              } @else {
                <div class="panel__body" aria-busy="true">
                  <span class="skeleton"></span>
                </div>
              }
            }
          }
        </section>

        @if (u.state !== 'discarded' && u.state !== 'merged') {
          <section class="panel danger-zone" aria-labelledby="danger-title">
            <div class="panel__header">
              <h2 class="panel__title" id="danger-title">Danger zone</h2>
            </div>
            <div class="danger-zone__row">
              <div>
                <p class="danger-zone__label">Discard this update</p>
                <p class="subtle danger-zone__text">
                  Removes its worktree. The branch stays in the repo.
                </p>
              </div>
              <button ui-button variant="danger" type="button" (click)="discard()">
                Discard update
              </button>
            </div>
          </section>
        }
      } @else if (loadError(); as message) {
        <p class="callout callout--danger" role="alert">
          <svg lucideCircleAlert aria-hidden="true"></svg>Could not load the update: {{ message }}
        </p>
      } @else {
        <div class="panel" aria-busy="true">
          <div class="panel__header"><span class="skeleton" style="width: 4rem"></span></div>
          <div class="panel__body"><span class="skeleton"></span></div>
          <p class="cdk-visually-hidden" role="status">Loading update…</p>
        </div>
      }
    </div>
  `,
  styles: `
    .crumb-project {
      max-width: 14rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .facts {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-4) var(--space-8);
      padding: var(--space-4);
    }
    .facts > div {
      display: grid;
      align-content: start;
      gap: var(--space-1);
      min-width: 0;
      max-width: 100%;
    }
    .facts__wide {
      flex: 1 1 16rem;
    }
    .facts dt {
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .facts dd {
      display: flex;
      align-items: center;
      min-height: var(--control-h-sm);
      min-width: 0;
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      color: var(--text);
    }
    .facts dd.zero {
      color: var(--text-subtle);
    }
    .facts__branch {
      overflow-wrap: anywhere;
    }
    .risk {
      width: auto;
      height: var(--control-h-sm);
      font-size: var(--text-xs);
    }
    .spec-path {
      font-size: var(--text-xs);
    }
    .start {
      display: grid;
      gap: var(--space-4);
    }
    .notes {
      max-width: 72ch;
      white-space: pre-wrap;
      font-size: var(--text-sm);
      line-height: 1.55;
    }
    .start__row {
      display: flex;
      align-items: center;
      gap: var(--space-6);
      justify-content: space-between;
      flex-wrap: wrap;
    }
    .start__text {
      max-width: 60ch;
      font-size: var(--text-xs);
      line-height: 1.6;
    }
    .editor {
      display: block;
      width: 100%;
      min-height: 28rem;
      padding: var(--space-4);
      border: none;
      background: var(--bg-panel);
      color: var(--text);
      font-family: var(--font-mono);
      font-size: var(--text-sm);
      line-height: 1.65;
      tab-size: 2;
      resize: vertical;
    }
    .editor:focus,
    .editor:focus-visible {
      outline: none;
      box-shadow: inset 0 0 0 1px var(--accent-text);
    }
    .editor[readonly] {
      color: var(--text-muted);
    }
    .spec-footer {
      flex-wrap: wrap;
    }
    .spec-hint {
      margin-right: auto;
      font-size: var(--text-xs);
    }
    .spec-error {
      margin: var(--space-4);
    }
    .danger-zone {
      margin-top: var(--space-6);
      border-color: color-mix(in srgb, var(--danger) 30%, var(--border));
    }
    .danger-zone__row {
      display: flex;
      align-items: center;
      gap: var(--space-6);
      justify-content: space-between;
      padding: var(--space-4);
    }
    .danger-zone__label {
      font-weight: 500;
      font-size: var(--text-sm);
    }
    .danger-zone__text {
      font-size: var(--text-xs);
    }
  `,
})
export class UpdatePage {
  private readonly api = inject(ApiService);
  private readonly store = inject(ProjectsStore);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  /** Route parameter, bound by the router (`withComponentInputBinding`). */
  readonly id = input.required({ transform: numberAttribute });

  protected readonly update = signal<Update | null>(null);
  protected readonly project = computed(() => {
    const u = this.update();
    return u ? (this.store.projects()?.find((p) => p.id === u.projectId) ?? null) : null;
  });
  protected readonly loadError = signal<string | null>(null);
  protected readonly spec = signal<Spec | null>(null);
  protected readonly specError = signal<string | null>(null);
  /** Editor content; differs from `spec().content` while there are unsaved changes. */
  protected readonly draft = signal('');
  protected readonly saving = signal(false);
  protected readonly busy = signal(false);

  protected readonly risks: readonly Risk[] = ['low', 'medium', 'high'];
  protected readonly riskLabel = RISK_LABEL;

  protected readonly editable = computed(() => {
    const u = this.update();
    return u !== null && EDITABLE.has(u.state);
  });
  protected readonly dirty = computed(() => {
    const s = this.spec();
    return s !== null && this.editable() && this.draft() !== s.content;
  });
  protected readonly stateChip = computed(() => {
    const u = this.update();
    return u ? chipClass(STATE_INFO[u.state].tone) : 'chip';
  });
  protected readonly stateLabel = computed(() => {
    const u = this.update();
    return u ? STATE_INFO[u.state].label : '';
  });

  constructor() {
    // The router reuses this page when only `:id` changes: reload on every id.
    effect(() => {
      this.id();
      untracked(() => {
        this.update.set(null);
        this.loadError.set(null);
        this.spec.set(null);
        this.specError.set(null);
        this.draft.set('');
        void this.load();
      });
    });
  }

  /** Read by the route's `canDeactivate` guard. */
  hasUnsavedChanges(): boolean {
    return this.dirty();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }

  protected onEditorKey(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (this.dirty()) void this.save();
    }
  }

  protected async startSpec(): Promise<void> {
    const u = this.update();
    if (!u || this.busy()) return;
    this.busy.set(true);
    try {
      const started = await this.api.startSpec(u.id);
      this.update.set(started);
      this.toast.success('Spec started', started.branch ?? started.key);
      await this.loadSpec();
    } catch (error) {
      this.toast.error('Could not start the spec', errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async save(): Promise<void> {
    const u = this.update();
    if (!u || this.saving()) return;
    this.saving.set(true);
    const content = this.draft();
    try {
      const saved = await this.api.saveSpec(u.id, content);
      this.spec.set(saved);
      const wasApproved = u.state === 'spec_approved';
      this.update.set(await this.api.getUpdate(u.id));
      if (wasApproved && this.update()?.state === 'spec_draft') {
        this.toast.info('Spec saved', 'It changed, so it needs approval again.');
      } else {
        this.toast.success('Spec saved', u.specPath ?? u.key);
      }
    } catch (error) {
      this.toast.error('Could not save the spec', errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  protected async approve(): Promise<void> {
    const u = this.update();
    const s = this.spec();
    if (!u || !s || this.dirty() || this.busy()) return;
    this.busy.set(true);
    try {
      this.update.set(await this.api.approveSpec(u.id, s.hash));
      this.spec.set({ ...s, approved: true });
      this.toast.success('Spec approved', `${u.key} is ready to run`);
    } catch (error) {
      this.toast.error('Could not approve the spec', errorMessage(error));
      await this.loadSpec();
    } finally {
      this.busy.set(false);
    }
  }

  protected async setRisk(value: string): Promise<void> {
    const u = this.update();
    if (!u) return;
    const risk = value === '' ? null : (value as Risk);
    try {
      this.update.set(await this.api.patchUpdate(u.id, { risk }));
    } catch (error) {
      this.toast.error('Could not change the risk', errorMessage(error));
    }
  }

  protected async discard(): Promise<void> {
    const u = this.update();
    if (!u) return;
    const ok = await this.confirmer.confirm({
      title: `Discard ${u.key}?`,
      message: u.worktreePath
        ? `The worktree folder is deleted, uncommitted files in it included. The branch ${u.branch ?? ''} stays in ${u.repoName}.`
        : 'The update moves to discarded. Nothing exists on disk yet.',
      target: u.worktreePath ?? `${u.key} · ${u.title}`,
      confirmLabel: 'Discard update',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      const discarded = await this.api.discardUpdate(u.id);
      this.update.set(discarded);
      this.spec.set(null);
      this.toast.success('Update discarded', u.key);
    } catch (error) {
      this.toast.error('Could not discard the update', errorMessage(error));
    }
  }

  private async load(): Promise<void> {
    try {
      const u = await this.api.getUpdate(this.id());
      this.update.set(u);
      this.loadError.set(null);
      if (u.specPath && u.worktreePath) await this.loadSpec();
    } catch (error) {
      this.loadError.set(errorMessage(error));
    }
  }

  private async loadSpec(): Promise<void> {
    const u = this.update();
    if (!u) return;
    try {
      const s = await this.api.getSpec(u.id);
      this.spec.set(s);
      this.draft.set(s.content);
      this.specError.set(null);
    } catch (error) {
      this.specError.set(errorMessage(error));
    }
  }
}
