import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import type { DiffFile, DiffFileContent, GitSummary, Update, UpdateDiff } from '@factory/shared';
import {
  LucideCheck,
  LucideCircleAlert,
  LucideGitBranch,
  LucideGitCommitHorizontal,
  LucideGitMerge,
  LucideMessageSquare,
  LucideRefreshCw,
  LucideUpload,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { DiffView, type DiffMode } from '../../editor/diff-view';
import { ConfirmService } from '../../ui/confirm';
import { UiButton } from '../../ui/button';
import { UiEmptyState } from '../../ui/empty-state';
import { ToastService } from '../../ui/toast';

const STATUS_LETTER: Record<DiffFile['status'], { letter: string; tone: string; label: string }> = {
  added: { letter: 'A', tone: 'ok', label: 'Added' },
  modified: { letter: 'M', tone: 'warn', label: 'Modified' },
  deleted: { letter: 'D', tone: 'danger', label: 'Deleted' },
  renamed: { letter: 'R', tone: 'violet', label: 'Renamed' },
};

/** States where the diff and the review actions are shown. */
const REVIEWABLE = new Set<Update['state']>(['agent_done', 'in_review', 'qa', 'ready_to_merge']);

const commitLine = (c: { sha: string; subject: string }) => `${c.sha.slice(0, 7)} ${c.subject}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The Diff tab: what the update changed, the commit box, the review (approve or request
 * changes) and the git actions (push, merge). Push and merge confirm first and show the
 * commits they affect (ADR 0004).
 */
@Component({
  selector: 'app-diff-panel',
  imports: [
    DiffView,
    UiButton,
    UiEmptyState,
    LucideCheck,
    LucideCircleAlert,
    LucideGitBranch,
    LucideGitCommitHorizontal,
    LucideGitMerge,
    LucideMessageSquare,
    LucideRefreshCw,
    LucideUpload,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let u = update();
    @if (u.state === 'merged') {
      <section class="panel" aria-labelledby="merged-title">
        <div class="panel__header">
          <h2 class="panel__title" id="merged-title">Merged</h2>
        </div>
        <ui-empty-state
          title="Merged into {{ u.baseBranch }}"
          description="The worktree was removed. The branch {{ u.branch }} is kept in {{
            u.repoName
          }}."
        >
          <svg icon lucideGitMerge aria-hidden="true"></svg>
          @if (git(); as g) {
            @if (g.remote && g.baseUnpushed.length > 0) {
              <button
                ui-button
                type="button"
                [loading]="acting() === 'push-base'"
                (click)="pushBase()"
              >
                <svg lucideUpload aria-hidden="true"></svg>Push {{ g.baseBranch }}
              </button>
            } @else if (g.remote) {
              <p class="subtle mono">{{ g.baseBranch }} is up to date on {{ g.remote }}</p>
            }
          }
        </ui-empty-state>
      </section>
    } @else {
      <section class="panel diff" aria-labelledby="diff-title">
        <div class="panel__header diff__header">
          <h2 class="panel__title" id="diff-title">Changes</h2>
          @if (diff(); as d) {
            <span
              class="mono subtle diff__branch truncate"
              [title]="d.branch + ' → ' + d.baseBranch"
            >
              {{ d.branch }} → {{ d.baseBranch }}
            </span>
            <span class="mono diff__stats">
              <span>{{ plural(d.files.length, 'file') }}</span>
              <span class="add">+{{ totals().additions }}</span>
              <span class="del">−{{ totals().deletions }}</span>
              <span>{{ plural(d.commits.length, 'commit') }}</span>
            </span>
            @if (d.behindBase > 0) {
              <span class="chip chip--warn" title="The base branch moved since this branch started">
                {{ d.baseBranch }} +{{ d.behindBase }}
              </span>
            }
          }
          <span class="diff__tools">
            <div class="segmented" role="group" aria-label="Diff layout">
              <button
                type="button"
                class="segmented__item"
                [attr.aria-pressed]="mode() === 'unified'"
                (click)="mode.set('unified')"
              >
                Unified
              </button>
              <button
                type="button"
                class="segmented__item"
                [attr.aria-pressed]="mode() === 'split'"
                (click)="mode.set('split')"
              >
                Split
              </button>
            </div>
            <button
              ui-button
              variant="ghost"
              size="sm"
              icon
              type="button"
              aria-label="Reload the diff"
              title="Reload the diff"
              [loading]="loading()"
              (click)="reload()"
            >
              <svg lucideRefreshCw aria-hidden="true"></svg>
            </button>
          </span>
        </div>

        @if (u.state === 'running') {
          <p class="callout diff__note" role="status">
            The agent is working. The diff shows the worktree as it is now; reload to see more.
          </p>
        }

        @if (error(); as message) {
          <p class="callout callout--danger diff__note" role="alert">
            <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
          </p>
        } @else if (diff(); as d) {
          @if (d.files.length === 0) {
            <ui-empty-state
              compact
              title="No changes yet"
              description="The branch has the same files as {{ d.baseBranch }}."
            >
              <svg icon lucideGitBranch aria-hidden="true"></svg>
            </ui-empty-state>
          } @else {
            <div class="diff__body">
              <nav class="files" aria-label="Changed files">
                <ul class="files__list">
                  @for (f of d.files; track f.path) {
                    <li>
                      <button
                        type="button"
                        class="file"
                        [class.file--active]="f.path === selected()"
                        [attr.aria-current]="f.path === selected() ? 'true' : null"
                        (click)="select(f.path)"
                      >
                        <span
                          class="file__status mono status--{{ letter(f).tone }}"
                          [title]="letter(f).label"
                          >{{ letter(f).letter }}</span
                        >
                        <span class="file__path mono truncate-start" [title]="f.path">{{
                          f.path
                        }}</span>
                        @if (f.uncommitted) {
                          <span
                            class="dot dot--warn"
                            title="Uncommitted"
                            aria-label="uncommitted"
                          ></span>
                        }
                        <span class="file__counts mono">
                          @if (f.binary) {
                            bin
                          } @else {
                            <span class="add">+{{ f.additions }}</span>
                            <span class="del">−{{ f.deletions }}</span>
                          }
                        </span>
                      </button>
                    </li>
                  }
                </ul>
              </nav>
              <div class="viewer">
                @if (content(); as c) {
                  <div class="viewer__head mono">
                    <span class="truncate-start" [title]="c.path">{{ c.path }}</span>
                    @if (selectedFile()?.oldPath; as old) {
                      <span class="subtle truncate-start" [title]="old">from {{ old }}</span>
                    }
                  </div>
                  @if (c.binary) {
                    <p class="viewer__note muted">Binary file. Its content is not shown.</p>
                  } @else if (c.tooLarge) {
                    <p class="viewer__note muted">
                      This file is larger than 1 MB. Open it in your editor.
                    </p>
                  } @else {
                    <app-diff-view
                      class="viewer__code"
                      [path]="c.path"
                      [oldContent]="c.oldContent ?? ''"
                      [newContent]="c.newContent ?? ''"
                      [mode]="mode()"
                    />
                  }
                } @else if (fileError(); as message) {
                  <p class="callout callout--danger diff__note" role="alert">
                    <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
                  </p>
                } @else {
                  <div class="viewer__note" aria-busy="true"><span class="skeleton"></span></div>
                }
              </div>
            </div>
          }
        } @else {
          <div class="panel__body" aria-busy="true">
            <span class="skeleton"></span>
            <span class="skeleton"></span>
          </div>
        }

        @if (uncommitted() > 0 && canAct()) {
          <form class="panel__footer commit" (submit)="commit($event)">
            <label class="cdk-visually-hidden" for="commit-message">Commit message</label>
            <input
              id="commit-message"
              class="input commit__input"
              placeholder="Commit message"
              autocomplete="off"
              [value]="commitMessage()"
              (input)="commitMessage.set($any($event.target).value)"
            />
            <button
              ui-button
              type="submit"
              [disabled]="commitMessage().trim() === '' || acting() !== null"
              [loading]="acting() === 'commit'"
            >
              <svg lucideGitCommitHorizontal aria-hidden="true"></svg>Commit
              {{ plural(uncommitted(), 'file') }}
            </button>
          </form>
        }
      </section>

      @if (inReview()) {
        <section class="panel review" aria-labelledby="review-title">
          <div class="panel__header">
            <h2 class="panel__title" id="review-title">Review</h2>
          </div>
          <div class="panel__body review__body">
            @if (git()?.changedSinceApproval) {
              <p class="callout callout--warn" role="status">
                <svg lucideCircleAlert aria-hidden="true"></svg>
                <span
                  >The code changed since you approved it. Approve it again: every QA check goes
                  back to pending.</span
                >
              </p>
            }
            <label class="review__label" for="review-comment"
              >What should the agent change? It continues its session with your comment.</label
            >
            <textarea
              id="review-comment"
              class="input review__input"
              rows="3"
              [value]="comment()"
              (input)="comment.set($any($event.target).value)"
            ></textarea>
          </div>
          <div class="panel__footer review__actions">
            @if (uncommitted() > 0) {
              <span class="subtle git__hint">Commit the changes to approve.</span>
            }
            <button
              ui-button
              type="button"
              [disabled]="comment().trim() === '' || acting() !== null"
              [loading]="acting() === 'changes'"
              (click)="requestChanges()"
            >
              <svg lucideMessageSquare aria-hidden="true"></svg>Request changes
            </button>
            <button
              ui-button
              variant="primary"
              type="button"
              [disabled]="uncommitted() > 0 || acting() !== null"
              [loading]="acting() === 'approve'"
              (click)="approve()"
            >
              <svg lucideCheck aria-hidden="true"></svg>Approve code
            </button>
          </div>
        </section>
      }

      @if (git(); as g) {
        @if (canAct()) {
          <section class="panel" aria-labelledby="git-title">
            <div class="panel__header">
              <h2 class="panel__title" id="git-title">Git</h2>
            </div>
            <dl class="panel__body git">
              <dt>Branch</dt>
              <dd class="mono">
                {{ g.branch }}
                @if (!g.remote) {
                  <span class="subtle">· no remote</span>
                } @else if (!g.branchOnRemote) {
                  <span class="subtle">· not on {{ g.remote }}</span>
                } @else if (g.unpushed.length > 0) {
                  <span class="subtle">· {{ plural(g.unpushed.length, 'commit') }} to push</span>
                } @else {
                  <span class="subtle">· up to date on {{ g.remote }}</span>
                }
              </dd>
              <dt>Merge into</dt>
              <dd class="mono">
                {{ g.baseBranch }}
                <span class="subtle">
                  @if (g.baseCheckout.path; as path) {
                    · checked out in {{ path
                    }}{{ g.baseCheckout.dirty ? ', with uncommitted changes' : '' }}
                  } @else {
                    · not checked out; merged without touching any folder
                  }
                </span>
              </dd>
            </dl>
            <div class="panel__footer git__actions">
              @if (g.remote) {
                <button
                  ui-button
                  type="button"
                  [disabled]="acting() !== null || g.unpushed.length === 0"
                  [loading]="acting() === 'push'"
                  (click)="pushBranch()"
                >
                  <svg lucideUpload aria-hidden="true"></svg>Push branch
                </button>
              }
              @if (u.state === 'ready_to_merge' && !g.changedSinceApproval) {
                <button
                  ui-button
                  variant="primary"
                  type="button"
                  [disabled]="acting() !== null || g.baseCheckout.dirty || uncommitted() > 0"
                  [title]="
                    g.baseCheckout.dirty
                      ? 'Commit or stash the changes in ' + g.baseCheckout.path + ' first'
                      : ''
                  "
                  [loading]="acting() === 'merge'"
                  (click)="merge()"
                >
                  <svg lucideGitMerge aria-hidden="true"></svg>Merge into {{ g.baseBranch }}
                </button>
              } @else if (u.state === 'qa' && !g.changedSinceApproval) {
                <span class="subtle git__hint">Pass QA to merge.</span>
              } @else {
                <span class="subtle git__hint">Approve the code and pass QA to merge.</span>
              }
            </div>
          </section>
        }
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-4);
    }
    .diff__header {
      flex-wrap: wrap;
      gap: var(--space-3);
    }
    .diff__branch {
      min-width: 0;
      max-width: 24rem;
      font-size: var(--text-xs);
    }
    .diff__stats {
      display: inline-flex;
      gap: var(--space-2);
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .add {
      color: var(--ok);
    }
    .del {
      color: var(--danger);
    }
    .diff__tools {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      margin-left: auto;
    }
    .diff__note {
      margin: var(--space-3) var(--space-4);
    }
    .diff__body {
      display: grid;
      grid-template-columns: minmax(12rem, 18rem) minmax(0, 1fr);
      height: min(70vh, 48rem);
      min-height: 20rem;
    }
    .files {
      overflow-y: auto;
      border-right: 1px solid var(--border);
    }
    .files__list {
      margin: 0;
      padding: var(--space-1) 0;
      list-style: none;
    }
    .file {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      width: 100%;
      min-height: 2rem;
      padding: 0 var(--space-3);
      border: 0;
      background: none;
      color: var(--text-muted);
      font-size: var(--text-xs);
      text-align: left;
      cursor: pointer;
    }
    .file:hover {
      background: var(--bg-hover);
      color: var(--text);
    }
    .file--active {
      background: var(--bg-active);
      color: var(--text);
    }
    .file:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
    .file__status {
      flex: none;
      width: 1rem;
      font-weight: 600;
      text-align: center;
    }
    .status--ok {
      color: var(--ok);
    }
    .status--warn {
      color: var(--warn);
    }
    .status--danger {
      color: var(--danger);
    }
    .status--violet {
      color: var(--violet);
    }
    .file__path {
      flex: 1;
      min-width: 0;
    }
    .file__counts {
      display: inline-flex;
      gap: var(--space-1);
      flex: none;
    }
    .viewer {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
    }
    .viewer__head {
      display: flex;
      gap: var(--space-3);
      align-items: center;
      min-height: 2rem;
      padding: 0 var(--space-3);
      border-bottom: 1px solid var(--border);
      font-size: var(--text-xs);
    }
    .viewer__code {
      flex: 1;
      min-height: 0;
      overflow: auto;
    }
    .viewer__note {
      padding: var(--space-4);
      font-size: var(--text-sm);
    }
    .commit {
      display: flex;
      gap: var(--space-2);
    }
    .commit__input {
      flex: 1;
      min-width: 0;
    }
    .review__body {
      display: grid;
      gap: var(--space-2);
    }
    .review__label {
      font-size: var(--text-sm);
      color: var(--text-muted);
    }
    .review__input {
      resize: vertical;
    }
    .review__actions,
    .git__actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--space-2);
    }
    .git {
      display: grid;
      grid-template-columns: max-content minmax(0, 1fr);
      gap: var(--space-2) var(--space-4);
      margin: 0;
      font-size: var(--text-sm);
    }
    .git dt {
      color: var(--text-muted);
    }
    .git dd {
      margin: 0;
      overflow-wrap: anywhere;
      font-size: var(--text-xs);
    }
    .git__hint {
      align-self: center;
      font-size: var(--text-xs);
    }
    @media (width < 48rem) {
      .diff__body {
        grid-template-columns: 1fr;
        grid-template-rows: auto minmax(0, 1fr);
        height: auto;
      }
      .files {
        max-height: 12rem;
        border-right: 0;
        border-bottom: 1px solid var(--border);
      }
      .viewer__code {
        height: 60vh;
      }
    }
  `,
})
export class DiffPanel {
  private readonly api = inject(ApiService);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly update = input.required<Update>();
  /** The update's state changed on the server (commit, approve, merge, a fix run started). */
  readonly stateChanged = output<void>();

  protected readonly diff = signal<UpdateDiff | null>(null);
  protected readonly git = signal<GitSummary | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly selected = signal<string | null>(null);
  protected readonly content = signal<DiffFileContent | null>(null);
  protected readonly fileError = signal<string | null>(null);
  protected readonly mode = signal<DiffMode>('unified');
  protected readonly commitMessage = signal('');
  protected readonly comment = signal('');
  protected readonly acting = signal<
    'commit' | 'approve' | 'changes' | 'push' | 'push-base' | 'merge' | null
  >(null);

  protected readonly plural = plural;
  protected readonly letter = (f: DiffFile) => STATUS_LETTER[f.status];

  protected readonly totals = computed(() => {
    let additions = 0;
    let deletions = 0;
    for (const f of this.diff()?.files ?? []) {
      additions += f.additions ?? 0;
      deletions += f.deletions ?? 0;
    }
    return { additions, deletions };
  });
  protected readonly uncommitted = computed(
    () => this.diff()?.files.filter((f) => f.uncommitted).length ?? 0,
  );
  protected readonly selectedFile = computed(
    () => this.diff()?.files.find((f) => f.path === this.selected()) ?? null,
  );
  /** The user can commit and review while no agent works on the update. */
  protected readonly canAct = computed(() => REVIEWABLE.has(this.update().state));

  /** The code waits for approval: in review, or changed after it was approved. */
  protected readonly inReview = computed(() => {
    const state = this.update().state;
    return (
      state === 'in_review' || state === 'agent_done' || this.git()?.changedSinceApproval === true
    );
  });

  private loadSeq = 0;

  constructor() {
    // Reload when the update changes on the server (a run ended, a commit, a merge).
    effect(() => {
      const u = this.update();
      void u.state;
      void u.updatedAt;
      untracked(() => void this.reload());
    });
  }

  protected async reload(): Promise<void> {
    const u = this.update();
    const seq = ++this.loadSeq;
    this.loading.set(true);
    this.error.set(null);
    try {
      const [diff, git] = await Promise.all([
        u.state === 'merged' ? Promise.resolve(null) : this.api.getDiff(u.id),
        u.branch ? this.api.getGitSummary(u.id) : Promise.resolve(null),
      ]);
      if (seq !== this.loadSeq) return;
      this.diff.set(diff);
      this.git.set(git);
      const keep = diff?.files.some((f) => f.path === this.selected());
      const next = keep ? this.selected() : (diff?.files[0]?.path ?? null);
      if (next !== null) await this.select(next, true);
      else {
        this.selected.set(null);
        this.content.set(null);
      }
    } catch (error) {
      if (seq === this.loadSeq) this.error.set(errorMessage(error));
    } finally {
      if (seq === this.loadSeq) this.loading.set(false);
    }
  }

  protected async select(path: string, force = false): Promise<void> {
    if (!force && path === this.selected()) return;
    this.selected.set(path);
    this.content.set(null);
    this.fileError.set(null);
    try {
      const content = await this.api.getDiffFile(this.update().id, path);
      if (this.selected() === path) this.content.set(content);
    } catch (error) {
      if (this.selected() === path) this.fileError.set(errorMessage(error));
    }
  }

  protected async commit(event: Event): Promise<void> {
    event.preventDefault();
    const message = this.commitMessage().trim();
    if (message === '' || this.acting()) return;
    await this.act('commit', 'Could not commit', async () => {
      await this.api.commit(this.update().id, message);
      this.commitMessage.set('');
      this.toast.success('Committed', message);
    });
  }

  protected async approve(): Promise<void> {
    await this.act('approve', 'Could not approve the code', async () => {
      await this.api.approveCode(this.update().id);
      this.toast.success('Code approved', 'Next: the QA checklist.');
    });
  }

  protected async requestChanges(): Promise<void> {
    const comment = this.comment().trim();
    if (comment === '') return;
    await this.act('changes', 'Could not request changes', async () => {
      await this.api.requestChanges(this.update().id, comment);
      this.comment.set('');
      this.toast.success('Changes requested', 'The agent continues its session with your comment.');
    });
  }

  protected async pushBranch(): Promise<void> {
    const g = this.git();
    if (!g || !g.remote) return;
    const ok = await this.confirmer.confirm({
      title: `Push ${g.branch}?`,
      message: g.branchOnRemote
        ? `Sends the new commits of the branch to ${g.remote}. Never forced.`
        : `Creates the branch on ${g.remote} and sends its commits. Never forced.`,
      target: `${g.remote} (${g.remoteUrl ?? ''}) ← ${g.branch}`,
      detailsLabel: plural(g.unpushed.length, 'commit'),
      details: g.unpushed.map(commitLine),
      confirmLabel: 'Push branch',
    });
    if (!ok) return;
    // A push does not change the update: only the git summary is refreshed.
    this.acting.set('push');
    try {
      this.git.set(await this.api.push(this.update().id, 'branch'));
      this.toast.success('Pushed', `${g.branch} is on ${g.remote}.`);
    } catch (error) {
      this.toast.error('Could not push', errorMessage(error));
    } finally {
      this.acting.set(null);
    }
  }

  protected async pushBase(): Promise<void> {
    const g = this.git();
    if (!g || !g.remote) return;
    const ok = await this.confirmer.confirm({
      title: `Push ${g.baseBranch}?`,
      message: `Sends the merge to ${g.remote}. Never forced: if ${g.remote} has commits you do not, the push is refused.`,
      target: `${g.remote} (${g.remoteUrl ?? ''}) ← ${g.baseBranch}`,
      detailsLabel: plural(g.baseUnpushed.length, 'commit'),
      details: g.baseUnpushed.map(commitLine),
      confirmLabel: `Push ${g.baseBranch}`,
    });
    if (!ok) return;
    this.acting.set('push-base');
    try {
      this.git.set(await this.api.push(this.update().id, 'base'));
      this.toast.success('Pushed', `${g.baseBranch} is on ${g.remote}.`);
    } catch (error) {
      this.toast.error(`Could not push ${g.baseBranch}`, errorMessage(error));
    } finally {
      this.acting.set(null);
    }
  }

  protected async merge(): Promise<void> {
    const g = this.git();
    const u = this.update();
    if (!g) return;
    const where = g.baseCheckout.path
      ? `Runs git merge --no-ff in ${g.baseCheckout.path}, where ${g.baseBranch} is checked out.`
      : `${g.baseBranch} is not checked out, so the merge commit is made without touching any folder.`;
    const ok = await this.confirmer.confirm({
      title: `Merge ${u.key} into ${g.baseBranch}?`,
      message: `${where} Then the worktree is removed; the branch is kept. Nothing is pushed. If there are conflicts, nothing changes.`,
      target: `${g.branch} → ${g.baseBranch}`,
      detailsLabel: plural(g.commits.length, 'commit'),
      details: g.commits.map(commitLine),
      confirmLabel: `Merge into ${g.baseBranch}`,
    });
    if (!ok) return;
    await this.act('merge', 'Could not merge', async () => {
      await this.api.merge(u.id);
      this.toast.success('Merged', `${u.key} is in ${g.baseBranch}.`);
    });
  }

  /** Runs an action that changes the update, then tells the page to reload it. */
  private async act(
    name: NonNullable<ReturnType<typeof this.acting>>,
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
