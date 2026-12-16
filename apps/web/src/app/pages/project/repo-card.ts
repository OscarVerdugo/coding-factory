import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Repo, RepoStatus } from '@factory/shared';
import {
  LucideArrowDown,
  LucideArrowUp,
  LucideCircleAlert,
  LucideFolderGit2,
  LucideGitBranch,
  LucideTrash2,
} from '@lucide/angular';
import { UiButton } from '../../ui/button';

type RepoState = { label: string; tone: 'ok' | 'warn' | 'danger' };

/** One repo tile: where it lives, which branch it is on and what changed. */
@Component({
  selector: 'app-repo-card',
  imports: [
    UiButton,
    LucideArrowDown,
    LucideArrowUp,
    LucideCircleAlert,
    LucideFolderGit2,
    LucideGitBranch,
    LucideTrash2,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="repo__head">
      <svg lucideFolderGit2 class="repo__icon" aria-hidden="true"></svg>
      <h3 class="repo__name truncate" [title]="repo().name">{{ repo().name }}</h3>
      @if (state(); as s) {
        <span class="chip" [class]="'chip chip--' + s.tone">{{ s.label }}</span>
      }
      <button
        ui-button
        variant="ghost"
        size="sm"
        icon
        type="button"
        class="repo__remove"
        [attr.aria-label]="'Remove ' + repo().name + ' from this project'"
        title="Remove from project"
        (click)="remove.emit()"
      >
        <svg lucideTrash2 aria-hidden="true"></svg>
      </button>
    </header>
    <p class="repo__path truncate-start" [title]="repo().path">
      <bdi>{{ repo().path }}</bdi>
    </p>

    @if (status(); as s) {
      <p class="repo__branch">
        <svg lucideGitBranch [size]="14" aria-hidden="true"></svg>
        <span class="mono truncate">{{ s.branch ?? 'detached HEAD' }}</span>
        @if (s.branch !== repo().baseBranch) {
          <span class="subtle repo__base">base {{ repo().baseBranch }}</span>
        }
      </p>
      <dl class="kv">
        <dt>Staged</dt>
        <dd [class.zero]="!s.staged">{{ s.staged }}</dd>
        <dt>Modified</dt>
        <dd [class.zero]="!s.unstaged">{{ s.unstaged }}</dd>
        <dt>Untracked</dt>
        <dd [class.zero]="!s.untracked">{{ s.untracked }}</dd>
        <dt>Conflicts</dt>
        <dd [class.zero]="!s.conflicted" [class.repo__conflict]="s.conflicted > 0">
          {{ s.conflicted }}
        </dd>
        <dt>Remote</dt>
        <dd>
          @if (s.upstream) {
            <span class="repo__remote">
              <span class="truncate subtle">{{ s.upstream }}</span>
              <span class="repo__ab" [title]="s.ahead + ' ahead, ' + s.behind + ' behind'">
                <svg lucideArrowUp [size]="12" aria-hidden="true"></svg>{{ s.ahead }}
                <svg lucideArrowDown [size]="12" aria-hidden="true"></svg>{{ s.behind }}
                <span class="cdk-visually-hidden">ahead, behind</span>
              </span>
            </span>
          } @else {
            <span class="subtle">no upstream</span>
          }
        </dd>
      </dl>
    } @else if (statusError(); as message) {
      <p class="callout callout--danger repo__error" role="alert">
        <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
      </p>
    } @else {
      <div class="repo__loading" aria-hidden="true">
        <span class="skeleton" style="width: 45%"></span>
        <span class="skeleton"></span>
        <span class="skeleton"></span>
        <span class="skeleton" style="width: 70%"></span>
      </div>
      <p class="cdk-visually-hidden" role="status">Reading git status…</p>
    }
  `,
  host: { class: 'repo' },
  styles: `
    :host {
      display: grid;
      align-content: start;
      gap: var(--space-2);
      padding: var(--space-4);
      background: var(--bg-panel);
    }
    .repo__head {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-width: 0;
    }
    .repo__icon {
      flex: none;
      color: var(--text-muted);
    }
    .repo__name {
      flex: 1;
      font-size: var(--text-md);
    }
    .repo__remove {
      margin: calc(var(--space-1) * -1) calc(var(--space-2) * -1) calc(var(--space-1) * -1) 0;
    }
    .repo__remove:hover,
    .repo__remove:focus-visible {
      color: var(--danger);
      background: var(--danger-soft);
    }
    .repo__path {
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      color: var(--text-subtle);
    }
    .repo__branch {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-width: 0;
      margin: var(--space-2) 0 var(--space-1);
      font-size: var(--text-sm);
      color: var(--text-muted);
    }
    .repo__branch .mono {
      color: var(--text);
    }
    .repo__base {
      flex: none;
      font-size: var(--text-xs);
    }
    .repo__conflict {
      color: var(--danger);
      font-weight: 600;
    }
    .repo__remote {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-3);
      min-width: 0;
    }
    .repo__ab {
      display: inline-flex;
      align-items: center;
      gap: 0.125rem;
      flex: none;
    }
    .repo__ab svg + svg,
    .repo__ab svg:nth-of-type(2) {
      margin-left: var(--space-1);
    }
    .repo__loading {
      display: grid;
      gap: var(--space-3);
      padding-top: var(--space-2);
    }
    .repo__error {
      margin-top: var(--space-2);
    }
  `,
})
export class RepoCard {
  readonly repo = input.required<Repo>();
  readonly status = input<RepoStatus | null>(null);
  readonly statusError = input<string | null>(null);
  readonly remove = output<void>();

  protected readonly state = computed<RepoState | null>(() => {
    const s = this.status();
    if (!s) return null;
    if (s.conflicted > 0) return { label: 'Conflicts', tone: 'danger' };
    if (s.clean) return { label: 'Clean', tone: 'ok' };
    return { label: 'Changes', tone: 'warn' };
  });
}
