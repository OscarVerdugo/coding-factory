import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  untracked,
  inject,
  input,
  numberAttribute,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Repo, Risk, Spec, Update, UpdateState } from '@factory/shared';
import {
  LucideBot,
  LucideCheck,
  LucideCircleAlert,
  LucideFileText,
  LucideSave,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { LiveService } from '../../core/live.service';
import { ProjectsStore } from '../../core/projects.store';
import { RISK_LABEL, STATE_INFO, chipClass } from '../../shared/update-state';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { UiField } from '../../ui/field';
import { ToastService } from '../../ui/toast';
import { DiffPanel } from './diff-panel';
import { MergePanel } from './merge-panel';
import { MetricsPanel } from './metrics-panel';
import { QaPanel } from './qa-panel';
import { RunPanel } from './run-panel';
import { formatCost, isActive, logFrom, pendingPermissions, runItems } from './run-view';
import { LinkedRepos } from '../../shared/linked-repos';
import { Markdown } from '../../shared/markdown';

/** States in which the spec can still be edited (design-v0.1 §5). */
const EDITABLE: ReadonlySet<Update['state']> = new Set(['spec_draft', 'spec_approved']);

/** States in which the Run tab is what the user came to see. */
const RUN_FIRST: ReadonlySet<UpdateState> = new Set(['running']);

/** States with a branch to review and merge: the Diff and Merge tabs exist. */
const BRANCH_STATES: ReadonlySet<UpdateState> = new Set([
  'running',
  'agent_done',
  'in_review',
  'qa',
  'ready_to_merge',
  'merged',
]);

/** States with a QA checklist: the QA tab exists. */
const QA_STATES: ReadonlySet<UpdateState> = new Set(['qa', 'ready_to_merge', 'merged']);

/** States whose next action is in the Merge tab: merging, then pushing the base branch. */
const MERGE_STATES: ReadonlySet<UpdateState> = new Set(['ready_to_merge', 'merged']);

type Tab = 'spec' | 'run' | 'diff' | 'qa' | 'merge' | 'metrics';

@Component({
  selector: 'app-update-page',
  imports: [
    RouterLink,
    LinkedRepos,
    DiffPanel,
    MergePanel,
    MetricsPanel,
    QaPanel,
    Markdown,
    RunPanel,
    UiButton,
    UiField,
    LucideBot,
    LucideCheck,
    LucideCircleAlert,
    LucideFileText,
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
            @if (u.linkedRepos.length > 0) {
              <div class="facts__wide">
                <dt>Also touches</dt>
                <dd class="facts__linked">
                  @for (repo of u.linkedRepos; track repo.repoId) {
                    <span class="chip chip--violet mono" [title]="repo.worktreePath ?? repo.name">{{
                      repo.name
                    }}</span>
                  }
                </dd>
              </div>
            }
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
                  {{
                    u.state === 'discarded' || u.state === 'merged' ? 'removed' : 'not created yet'
                  }}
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
                  (change)="setRisk($any($event.target))"
                >
                  <option value="" [selected]="u.risk === null">Not set</option>
                  @for (r of risks; track r) {
                    <option [value]="r" [selected]="r === u.risk">{{ riskLabel[r] }}</option>
                  }
                </select>
              </dd>
            </div>
            @if (totalCost() !== null) {
              <div>
                <dt>Cost</dt>
                <dd>
                  <span
                    title="Estimate at list prices from the CLI; not a bill under a subscription"
                    >{{ cost(totalCost()!) }} est.</span
                  >
                </dd>
              </div>
            }
          </dl>
        </section>

        @if (u.state !== 'idea') {
          <div class="tabs" role="tablist" aria-label="Update sections">
            <button
              ui-button
              variant="ghost"
              size="sm"
              type="button"
              role="tab"
              id="tab-spec"
              aria-controls="tabpanel-spec"
              class="tab"
              [class.tab--active]="tab() === 'spec'"
              [attr.aria-selected]="tab() === 'spec'"
              [attr.tabindex]="tab() === 'spec' ? 0 : -1"
              (click)="tab.set('spec')"
              (keydown)="onTabKey($event)"
            >
              Spec
            </button>
            <button
              ui-button
              variant="ghost"
              size="sm"
              type="button"
              role="tab"
              id="tab-run"
              aria-controls="tabpanel-run"
              class="tab"
              [class.tab--active]="tab() === 'run'"
              [attr.aria-selected]="tab() === 'run'"
              [attr.tabindex]="tab() === 'run' ? 0 : -1"
              (click)="tab.set('run')"
              (keydown)="onTabKey($event)"
            >
              Run
              @if (waitingOnYou().size > 0) {
                <span class="dot dot--warn" aria-label="needs your answer"></span>
              } @else if (u.state === 'running' || specRunActive()) {
                <span class="dot dot--violet" aria-label="running"></span>
              }
            </button>
            @if (hasDiff()) {
              <button
                ui-button
                variant="ghost"
                size="sm"
                type="button"
                role="tab"
                id="tab-diff"
                aria-controls="tabpanel-diff"
                class="tab"
                [class.tab--active]="tab() === 'diff'"
                [attr.aria-selected]="tab() === 'diff'"
                [attr.tabindex]="tab() === 'diff' ? 0 : -1"
                (click)="tab.set('diff')"
                (keydown)="onTabKey($event)"
              >
                Diff
                @if (u.state === 'in_review' || u.state === 'agent_done') {
                  <span class="dot dot--accent" aria-label="ready for review"></span>
                }
              </button>
            }
            @if (hasQa()) {
              <button
                ui-button
                variant="ghost"
                size="sm"
                type="button"
                role="tab"
                id="tab-qa"
                aria-controls="tabpanel-qa"
                class="tab"
                [class.tab--active]="tab() === 'qa'"
                [attr.aria-selected]="tab() === 'qa'"
                [attr.tabindex]="tab() === 'qa' ? 0 : -1"
                (click)="tab.set('qa')"
                (keydown)="onTabKey($event)"
              >
                QA
                @if (qaRunActive()) {
                  <span class="dot dot--violet" aria-label="writing the checklist"></span>
                } @else if (u.state === 'qa') {
                  <span class="dot dot--accent" aria-label="checks to do"></span>
                }
              </button>
            }
            @if (hasMerge()) {
              <button
                ui-button
                variant="ghost"
                size="sm"
                type="button"
                role="tab"
                id="tab-merge"
                aria-controls="tabpanel-merge"
                class="tab"
                [class.tab--active]="tab() === 'merge'"
                [attr.aria-selected]="tab() === 'merge'"
                [attr.tabindex]="tab() === 'merge' ? 0 : -1"
                (click)="tab.set('merge')"
                (keydown)="onTabKey($event)"
              >
                Merge
                @if (u.state === 'ready_to_merge') {
                  <span class="dot dot--accent" aria-label="ready to merge"></span>
                }
              </button>
            }
            <button
              ui-button
              variant="ghost"
              size="sm"
              type="button"
              role="tab"
              id="tab-metrics"
              aria-controls="tabpanel-metrics"
              class="tab"
              [class.tab--active]="tab() === 'metrics'"
              [attr.aria-selected]="tab() === 'metrics'"
              [attr.tabindex]="tab() === 'metrics' ? 0 : -1"
              (click)="tab.set('metrics')"
              (keydown)="onTabKey($event)"
            >
              Metrics
            </button>
          </div>
        }

        @if (tab() === 'qa' && hasQa()) {
          <div role="tabpanel" id="tabpanel-qa" aria-labelledby="tab-qa">
            <app-qa-panel [update]="u" (stateChanged)="refresh()" (openTab)="tab.set($event)" />
          </div>
        } @else if (tab() === 'merge' && hasMerge()) {
          <div role="tabpanel" id="tabpanel-merge" aria-labelledby="tab-merge">
            <app-merge-panel [update]="u" (stateChanged)="refresh()" />
          </div>
        } @else if (tab() === 'diff' && hasDiff()) {
          <div role="tabpanel" id="tabpanel-diff" aria-labelledby="tab-diff">
            <!-- CodeMirror is loaded only when the Diff tab opens. -->
            @defer (on immediate) {
              <app-diff-panel [update]="u" (stateChanged)="refresh()" />
            } @loading (minimum 200ms) {
              <section class="panel" aria-busy="true">
                <div class="panel__body"><span class="skeleton"></span></div>
              </section>
            } @error {
              <p class="callout callout--danger" role="alert">
                The diff viewer could not be loaded.
              </p>
            }
          </div>
        } @else if (tab() === 'metrics' && u.state !== 'idea') {
          <div
            role="tabpanel"
            id="tabpanel-metrics"
            class="metrics-tab"
            aria-labelledby="tab-metrics"
          >
            <app-metrics-panel [update]="u" />
          </div>
        } @else if (tab() === 'run' && u.state !== 'idea') {
          <div role="tabpanel" id="tabpanel-run" aria-labelledby="tab-run">
            <app-run-panel [update]="u" (stateChanged)="refresh()" />
          </div>
        } @else {
          <section class="panel" aria-labelledby="spec-title" role="tabpanel" id="tabpanel-spec">
            <div class="panel__header">
              <h2 class="panel__title" id="spec-title">Spec</h2>
              @if (u.specPath) {
                <span class="mono subtle spec-path">{{ u.specPath }}</span>
              }
              @if (spec() && u.state !== 'idea' && u.state !== 'discarded') {
                <div class="segmented spec-view" role="group" aria-label="Spec view">
                  <button
                    type="button"
                    class="segmented__item"
                    [attr.aria-pressed]="view() === 'edit'"
                    (click)="view.set('edit')"
                  >
                    {{ editable() ? 'Edit' : 'Source' }}
                  </button>
                  <button
                    type="button"
                    class="segmented__item"
                    [attr.aria-pressed]="view() === 'preview'"
                    (click)="view.set('preview')"
                  >
                    Preview
                  </button>
                </div>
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
                  @if (reposState() === 'loading') {
                    <span class="skeleton linked-skeleton" aria-hidden="true"></span>
                  } @else if (reposState() === 'error') {
                    <p class="subtle linked-error" role="alert">
                      Could not load the project's repos, so the linked repos cannot be changed.
                      <button
                        ui-button
                        size="sm"
                        variant="ghost"
                        type="button"
                        (click)="retryRepos()"
                      >
                        Try again
                      </button>
                    </p>
                  }
                  <app-linked-repos
                    [repos]="projectRepos()"
                    [mainRepoId]="u.repoId"
                    [selected]="linkedIds()"
                    (selectedChange)="setLinked($event)"
                    [disabled]="busy() || savingLinked()"
                    hint="Saved at once. Each repo gets its own branch and worktree when the spec starts."
                    name="update-linked"
                  />
                  <div class="start__row">
                    <p class="subtle start__text">
                      Creates a branch from <span class="mono">{{ u.baseBranch }}</span> in its own
                      worktree, then writes <span class="mono">specs/{{ u.key }}.md</span> there.
                      Your checkout of {{ u.repoName }} is not touched. The agent drafts it by
                      reading the repo, without changing anything.
                    </p>
                    <span class="start__actions">
                      <button
                        ui-button
                        type="button"
                        [disabled]="busy() || savingLinked()"
                        (click)="startSpec()"
                      >
                        <svg lucideFileText aria-hidden="true"></svg>Write it myself
                      </button>
                      <button
                        ui-button
                        variant="primary"
                        type="button"
                        [loading]="busy()"
                        [disabled]="savingLinked()"
                        (click)="draftWithAgent()"
                      >
                        <svg lucideBot aria-hidden="true"></svg>Draft with agent
                      </button>
                    </span>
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
                  @if (specRunActive()) {
                    <div class="drafting" role="status">
                      <span class="dot dot--violet" aria-hidden="true"></span>
                      <span
                        >The agent is drafting this spec. It appears here when the run ends.</span
                      >
                      <button ui-button size="sm" type="button" (click)="tab.set('run')">
                        Watch run
                      </button>
                    </div>
                  }
                  @if (canReply()) {
                    <form class="reply" (submit)="$event.preventDefault(); replyToDraft()">
                      @if (spec()?.agentDraft?.questions; as questions) {
                        <h3 class="reply__title">The agent has questions</h3>
                        <app-markdown [source]="questions" />
                      }
                      <ui-field
                        label="Answer the agent"
                        for="spec-reply"
                        hint="It updates this draft with your answer. Nothing is coded until you approve the spec."
                      >
                        <textarea
                          id="spec-reply"
                          class="input"
                          rows="3"
                          maxlength="20000"
                          placeholder="Your answers, or what to change in the spec"
                          [value]="reply()"
                          (input)="reply.set($any($event.target).value)"
                        ></textarea>
                      </ui-field>
                      <button
                        ui-button
                        type="submit"
                        [disabled]="reply().trim() === '' || dirty() || saving()"
                        [title]="dirty() ? 'Save first' : ''"
                        [loading]="drafting()"
                      >
                        <svg lucideBot aria-hidden="true"></svg>Send answer
                      </button>
                    </form>
                  }
                  @if (view() === 'preview') {
                    <app-markdown class="panel__body preview" [source]="draft()" />
                  } @else {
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
                  }
                  @if (editable()) {
                    <div class="panel__footer spec-footer">
                      <span class="subtle spec-hint">
                        @if (u.state === 'spec_approved') {
                          Saving a change sends the spec back to draft for approval.
                        } @else {
                          Approve when the goal and acceptance criteria are right. Ctrl+S saves.
                        }
                      </span>
                      @if (u.state === 'spec_draft') {
                        <button
                          ui-button
                          type="button"
                          [disabled]="dirty() || saving()"
                          [title]="dirty() ? 'Save first' : ''"
                          [loading]="drafting()"
                          (click)="draftWithAgent()"
                        >
                          <svg lucideBot aria-hidden="true"></svg>Draft with agent
                        </button>
                      }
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
                } @else if (u.state === 'merged') {
                  <p class="panel__body muted">
                    Merged with the code. Read it in {{ u.baseBranch }}:
                    <span class="mono">{{ u.specPath }}</span>
                  </p>
                } @else {
                  <div class="panel__body" aria-busy="true">
                    <span class="skeleton"></span>
                  </div>
                }
              }
            }
          </section>
        }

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
    /* A grid item: without this, the run table widens the page instead of scrolling. */
    .metrics-tab {
      min-width: 0;
    }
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
    .facts__linked {
      flex-wrap: wrap;
      gap: var(--space-1);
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
    .linked-skeleton {
      display: block;
      width: 16rem;
      height: var(--space-4);
    }
    .linked-error {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      margin: 0;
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
    .start__actions {
      display: flex;
      gap: var(--space-2);
      flex-wrap: wrap;
    }
    .spec-view {
      margin-left: auto;
    }
    .spec-view + .panel__actions {
      margin-left: var(--space-3);
    }
    .drafting {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      padding: var(--space-3) var(--space-4);
      border-bottom: 1px solid var(--border);
      font-size: var(--text-sm);
      color: var(--text-muted);
    }
    .drafting button {
      margin-left: auto;
    }
    .reply {
      display: grid;
      gap: var(--space-3);
      padding: var(--space-4);
      border-bottom: 1px solid var(--border);
    }
    .reply__title {
      font-size: var(--text-sm);
      font-weight: 600;
    }
    .reply button {
      justify-self: end;
    }
    .preview {
      display: block;
      min-height: 28rem;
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
  private readonly live = inject(LiveService);

  /** Route parameter, bound by the router (`withComponentInputBinding`). */
  readonly id = input.required({ transform: numberAttribute });

  protected readonly update = signal<Update | null>(null);
  protected readonly project = computed(() => {
    const u = this.update();
    return u ? (this.store.projects()?.find((p) => p.id === u.projectId) ?? null) : null;
  });
  protected readonly loadError = signal<string | null>(null);
  /** The project's repos, to choose the linked ones while the update is an idea. */
  protected readonly projectRepos = signal<readonly Repo[]>([]);
  protected readonly linkedIds = computed<ReadonlySet<number>>(
    () => new Set(this.update()?.linkedRepos.map((repo) => repo.repoId) ?? []),
  );
  protected readonly savingLinked = signal(false);
  protected readonly reposState = signal<'idle' | 'loading' | 'error'>('idle');
  protected readonly spec = signal<Spec | null>(null);
  protected readonly specError = signal<string | null>(null);
  /** Editor content; differs from `spec().content` while there are unsaved changes. */
  protected readonly draft = signal('');
  protected readonly saving = signal(false);
  protected readonly tab = signal<Tab>('spec');
  protected readonly view = signal<'edit' | 'preview'>('edit');
  protected readonly hasMerge = computed(() => {
    const u = this.update();
    return u !== null && u.branch !== null && BRANCH_STATES.has(u.state);
  });
  /** The diff is read from the worktree, which the merge removes. */
  protected readonly hasDiff = computed(() => this.hasMerge() && this.update()?.state !== 'merged');
  protected readonly hasQa = computed(() => {
    const u = this.update();
    return u !== null && QA_STATES.has(u.state);
  });
  /** A `qa_gen` run is writing the checklist. */
  protected readonly qaRunActive = signal(false);
  /** A `spec` run is drafting: the editor is read-only until it ends. */
  protected readonly specRunActive = signal(false);
  protected readonly drafting = signal(false);
  /** The user's answer to the agent's draft, not sent yet. */
  protected readonly reply = signal('');
  protected readonly canReply = computed(
    () =>
      this.update()?.state === 'spec_draft' &&
      !this.specRunActive() &&
      (this.spec()?.agentDraft ?? null) !== null,
  );
  /** Permission requests of the active run waiting for the user. */
  protected readonly waitingOnYou = signal<ReadonlySet<string>>(new Set());
  /** Estimated cost of every run of the update, failed ones included; null without runs. */
  protected readonly totalCost = signal<number | null>(null);
  protected readonly busy = signal(false);

  protected readonly cost = formatCost;
  protected readonly risks: readonly Risk[] = ['low', 'medium', 'high'];
  protected readonly riskLabel = RISK_LABEL;

  protected readonly editable = computed(() => {
    const u = this.update();
    return u !== null && EDITABLE.has(u.state) && !this.specRunActive();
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
        this.projectRepos.set([]);
        this.reposState.set('idle');
        this.spec.set(null);
        this.specError.set(null);
        this.draft.set('');
        this.reply.set('');
        this.specRunActive.set(false);
        this.qaRunActive.set(false);
        this.waitingOnYou.set(new Set());
        this.totalCost.set(null);
        this.stopLive?.();
        // A run that ends changes the update's state and, for a spec draft, the spec itself.
        this.stopLive = this.live.subscribe(`update:${this.id()}`, {
          onMessage: (m) => {
            if (m.type === 'run.event' && m.event.type === 'permission.request') {
              const id = m.event.requestId;
              this.waitingOnYou.update((ids) => new Set(ids).add(id));
            } else if (m.type === 'run.event' && m.event.type === 'permission.resolved') {
              const id = m.event.requestId;
              this.waitingOnYou.update((ids) => {
                const next = new Set(ids);
                next.delete(id);
                return next;
              });
            } else if (m.type === 'run.changed' && !isActive(m.run.status)) {
              this.waitingOnYou.set(new Set());
              void this.refresh();
            }
          },
          onReconnect: () => void this.refresh(),
        });
        void this.load();
      });
    });
    inject(DestroyRef).onDestroy(() => this.stopLive?.());
  }

  private stopLive: (() => void) | null = null;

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
      this.tab.set('run');
    } catch (error) {
      this.toast.error('Could not approve the spec', errorMessage(error));
      await this.loadSpec();
    } finally {
      this.busy.set(false);
    }
  }

  /** Reloads the update after a run started or ended on the server. */
  protected async refresh(): Promise<void> {
    const u = this.update();
    if (!u) return;
    try {
      const fresh = await this.api.getUpdate(u.id);
      this.update.set(fresh);
      // Approving the code opens QA, passing QA opens the merge, sending failures the run.
      if (fresh.state !== u.state) {
        if (MERGE_STATES.has(fresh.state)) this.tab.set('merge');
        else if (fresh.state === 'qa' && u.state !== 'ready_to_merge') this.tab.set('qa');
        else if (fresh.state === 'running') this.tab.set('run');
      }
      const wasDrafting = this.specRunActive();
      await this.loadRunState(fresh.id);
      if (this.specOnDisk(fresh) && !this.dirty()) await this.loadSpec();
      if (wasDrafting && !this.specRunActive()) this.tab.set('spec');
    } catch (error) {
      this.toast.error('Could not refresh the update', errorMessage(error));
    }
  }

  /** Starts a read-only `spec` run; starts the spec first when the update is an idea. */
  protected async draftWithAgent(): Promise<void> {
    const u = this.update();
    if (!u || this.drafting() || this.busy()) return;
    if (u.state === 'spec_draft') {
      const ok = await this.confirmer.confirm({
        title: 'Replace the spec with a new draft?',
        message:
          'The agent reads the repo and the current spec, then writes a new version over it. Your saved text is its starting point.',
        target: u.specPath ?? u.key,
        confirmLabel: 'Draft with agent',
      });
      if (!ok) return;
    }
    await this.startDraft(u);
  }

  /** Sends the user's answer: the agent goes on from its draft. */
  protected async replyToDraft(): Promise<void> {
    const u = this.update();
    const reply = this.reply().trim();
    if (!u || reply === '' || this.dirty() || this.drafting() || this.busy()) return;
    await this.startDraft(u, reply);
  }

  private async startDraft(u: Update, reply?: string): Promise<void> {
    this.drafting.set(true);
    this.busy.set(true);
    try {
      const { update } = await this.api.draftSpec(u.id, reply);
      this.reply.set('');
      this.update.set(update);
      this.specRunActive.set(true);
      this.tab.set('run');
      if (!this.spec()) await this.loadSpec();
    } catch (error) {
      this.toast.error('Could not start the draft', errorMessage(error));
    } finally {
      this.drafting.set(false);
      this.busy.set(false);
    }
  }

  private async loadRunState(updateId: number): Promise<void> {
    try {
      const runs = await this.api.listRuns(updateId);
      // A slow answer for the previous update: the page already shows another one.
      if (updateId !== this.id()) return;
      this.totalCost.set(
        runs.length === 0 ? null : runs.reduce((sum, r) => sum + r.costUsdEstimate, 0),
      );
      const active = runs.find((r) => isActive(r.status));
      this.specRunActive.set(active?.kind === 'spec');
      this.qaRunActive.set(active?.kind === 'qa_gen');
      if (active) {
        const detail = await this.api.getRun(updateId, active.id);
        const pending = pendingPermissions(runItems(logFrom(detail.events)));
        this.waitingOnYou.set(new Set(pending.map((p) => p.requestId)));
      } else {
        this.waitingOnYou.set(new Set());
      }
    } catch {
      // The Run tab shows run errors; the spec stays usable.
      this.specRunActive.set(false);
      this.qaRunActive.set(false);
    }
  }

  private firstTab(state: UpdateState): Tab {
    if (RUN_FIRST.has(state) || this.specRunActive()) return 'run';
    if (state === 'qa') return 'qa';
    if (MERGE_STATES.has(state)) return 'merge';
    return BRANCH_STATES.has(state) ? 'diff' : 'spec';
  }

  /** Arrow keys move between tabs (WAI-ARIA tabs pattern). */
  protected onTabKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const tabs: Tab[] = ['spec', 'run'];
    if (this.hasDiff()) tabs.push('diff');
    if (this.hasQa()) tabs.push('qa');
    if (this.hasMerge()) tabs.push('merge');
    tabs.push('metrics');
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const next = tabs[(tabs.indexOf(this.tab()) + step + tabs.length) % tabs.length]!;
    this.tab.set(next);
    document.getElementById(`tab-${next}`)?.focus();
  }

  /** Saves at once: there is no save button, so the toast says it. */
  protected async setRisk(select: HTMLSelectElement): Promise<void> {
    const u = this.update();
    if (!u) return;
    const risk = select.value === '' ? null : (select.value as Risk);
    try {
      this.update.set(await this.api.patchUpdate(u.id, { risk }));
      this.toast.success('Risk saved', risk === null ? 'Not set' : RISK_LABEL[risk]);
    } catch (error) {
      select.value = u.risk ?? '';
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
      if (u.state === 'idea') void this.loadProjectRepos(u.projectId);
      await this.loadRunState(u.id);
      this.tab.set(this.firstTab(u.state));
      this.loadError.set(null);
      if (this.specOnDisk(u)) await this.loadSpec();
    } catch (error) {
      this.loadError.set(errorMessage(error));
    }
  }

  /** Without them the choice is hidden and the update keeps the repos it has. */
  private async loadProjectRepos(projectId: number): Promise<void> {
    this.reposState.set('loading');
    try {
      const project = await this.api.getProject(projectId);
      if (this.update()?.projectId !== projectId) return;
      this.projectRepos.set(project.repos);
      this.reposState.set('idle');
    } catch {
      if (this.update()?.projectId !== projectId) return;
      this.projectRepos.set([]);
      this.reposState.set('error');
    }
  }

  protected retryRepos(): void {
    const u = this.update();
    if (u) void this.loadProjectRepos(u.projectId);
  }

  /** Saves at once, like the risk: only while the update is an idea. */
  protected async setLinked(repoIds: ReadonlySet<number>): Promise<void> {
    const u = this.update();
    if (!u || this.savingLinked()) return;
    this.savingLinked.set(true);
    try {
      this.update.set(await this.api.patchUpdate(u.id, { linkedRepoIds: [...repoIds] }));
      const names = this.projectRepos()
        .filter((repo) => repoIds.has(repo.id))
        .map((repo) => repo.name);
      this.toast.success('Repos saved', names.length > 0 ? names.join(', ') : 'Only ' + u.repoName);
    } catch (error) {
      this.toast.error('Could not change the repos', errorMessage(error));
    } finally {
      this.savingLinked.set(false);
    }
  }

  /** Once merged, the worktree is gone or being deleted. */
  private specOnDisk(u: Update): boolean {
    return u.specPath !== null && u.worktreePath !== null && u.state !== 'merged';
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
