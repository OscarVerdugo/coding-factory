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
import type { GitSummary, Update } from '@factory/shared';
import { LucideCircleAlert, LucideGitMerge, LucideUpload } from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { UiEmptyState } from '../../ui/empty-state';
import { ToastService } from '../../ui/toast';

const commitLine = (c: { sha: string; subject: string }) => `${c.sha.slice(0, 7)} ${c.subject}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The Merge tab, the last step of an update: push the branch, merge it into the base branch
 * and then push the base. Each one confirms first and shows the commits it affects (ADR 0004).
 */
@Component({
  selector: 'app-merge-panel',
  imports: [UiButton, UiEmptyState, LucideCircleAlert, LucideGitMerge, LucideUpload],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let u = update();
    @if (u.state === 'merged') {
      <section class="panel" aria-labelledby="merged-title">
        <div class="panel__header">
          <h2 class="panel__title" id="merged-title">Merged</h2>
        </div>
        <ui-empty-state title="Merged into {{ u.baseBranch }}" [description]="mergedText()">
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
          } @else if (error(); as message) {
            <p class="callout callout--danger" role="alert">
              <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
            </p>
          }
        </ui-empty-state>
      </section>
    } @else {
      <section class="panel" aria-labelledby="merge-title">
        <div class="panel__header">
          <h2 class="panel__title" id="merge-title">Merge</h2>
        </div>
        @if (error(); as message) {
          <div class="panel__body">
            <p class="callout callout--danger" role="alert">
              <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
            </p>
          </div>
        } @else if (git(); as g) {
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
                  · checked out in {{ path }}
                } @else {
                  · not checked out; merged without touching any folder
                }
              </span>
            </dd>
          </dl>
          <div class="panel__footer git__actions">
            <span class="subtle git__hint" role="status">{{ hint() }}</span>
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
            <button
              ui-button
              variant="primary"
              type="button"
              [disabled]="acting() !== null || blocked() !== null"
              [loading]="acting() === 'merge'"
              (click)="merge()"
            >
              <svg lucideGitMerge aria-hidden="true"></svg>Merge into {{ g.baseBranch }}
            </button>
          </div>
        } @else {
          <div class="panel__body" aria-busy="true"><span class="skeleton"></span></div>
        }
      </section>
    }
  `,
  styles: `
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
    .git__actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--space-2);
    }
    .git__hint {
      flex: 1 1 16rem;
      align-self: center;
      font-size: var(--text-xs);
      overflow-wrap: anywhere;
    }
  `,
})
export class MergePanel {
  private readonly api = inject(ApiService);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly update = input.required<Update>();
  /** The update was merged. */
  readonly stateChanged = output<void>();

  protected readonly git = signal<GitSummary | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly acting = signal<'push' | 'push-base' | 'merge' | null>(null);
  protected readonly plural = plural;

  /** Why the update cannot be merged now, or null. The server checks all of it again. */
  protected readonly blocked = computed(() => {
    const g = this.git();
    if (g === null) return '';
    if (g.changedSinceApproval) {
      return 'The code changed since you approved it. Approve it again in the Diff tab.';
    }
    switch (this.update().state) {
      case 'running':
        return 'The agent is working on this update.';
      case 'qa':
        return 'Pass every check in the QA tab to merge.';
      case 'ready_to_merge':
        break;
      default:
        return 'Approve the code in the Diff tab and pass QA to merge.';
    }
    if (g.uncommitted > 0) {
      return 'The worktree has uncommitted changes. Commit them in the Diff tab.';
    }
    if (g.baseCheckout.dirty) {
      return `${g.baseCheckout.path} has uncommitted changes. Commit or stash them, then come back.`;
    }
    return null;
  });
  protected readonly hint = computed(() =>
    this.acting() === 'merge'
      ? 'Merging, then deleting the worktree. This can take a moment.'
      : (this.blocked() ?? 'QA passed. This is the last step.'),
  );
  protected readonly mergedText = computed(() => {
    const u = this.update();
    const worktree = u.worktreePath
      ? 'The worktree folder is still being deleted, or could not be deleted.'
      : 'The worktree was removed.';
    return `${worktree} The branch ${u.branch} is kept in ${u.repoName}.`;
  });

  private loadSeq = 0;

  constructor() {
    // Reload when the update changes on the server (QA passed, a merge).
    effect(() => {
      const u = this.update();
      void u.state;
      void u.updatedAt;
      untracked(() => void this.reload());
    });
  }

  private async reload(): Promise<void> {
    const seq = ++this.loadSeq;
    this.error.set(null);
    try {
      const git = await this.api.getGitSummary(this.update().id);
      if (seq === this.loadSeq) this.git.set(git);
    } catch (error) {
      if (seq === this.loadSeq) this.error.set(errorMessage(error));
    }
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
    if (!g || this.acting()) return;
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
    this.acting.set('merge');
    try {
      await this.api.merge(u.id);
      this.toast.success('Merged', `${u.key} is in ${g.baseBranch}.`);
      this.stateChanged.emit();
    } catch (error) {
      this.toast.error('Could not merge', errorMessage(error));
      // The base branch or the worktree may have changed: show why it is blocked now.
      void this.reload();
    } finally {
      this.acting.set(null);
    }
  }
}
