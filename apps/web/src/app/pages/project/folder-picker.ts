import {
  ChangeDetectionStrategy,
  Component,
  inject,
  output,
  signal,
  type OnInit,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { FsListResponse } from '@factory/shared';
import {
  LucideArrowUp,
  LucideChevronRight,
  LucideCircleAlert,
  LucideFolder,
  LucideFolderGit2,
  LucideX,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { UiButton } from '../../ui/button';

/**
 * Lets the user browse folders inside the allowed roots and pick a git repo, or a folder
 * whose direct children are git repos (a project made of several repos).
 * The server does the listing, so the browser never sees anything outside the roots.
 * Opened inside a CDK dialog by the project page.
 */
@Component({
  selector: 'app-folder-picker',
  imports: [
    RouterLink,
    UiButton,
    LucideArrowUp,
    LucideChevronRight,
    LucideCircleAlert,
    LucideFolder,
    LucideFolderGit2,
    LucideX,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dialog picker">
      <header class="dialog__header">
        <h2 class="dialog__title" id="picker-title">Add a repo</h2>
        <button
          ui-button
          variant="ghost"
          size="sm"
          icon
          type="button"
          class="picker__close"
          aria-label="Close"
          (click)="cancelled.emit()"
        >
          <svg lucideX aria-hidden="true"></svg>
        </button>
      </header>

      @if (listing(); as list) {
        <div class="picker__location">
          @if (list.path !== null) {
            <button
              ui-button
              size="sm"
              type="button"
              [attr.aria-label]="list.parent === null ? 'Back to allowed roots' : 'Up one folder'"
              (click)="open(list.parent ?? undefined)"
            >
              <svg lucideArrowUp aria-hidden="true"></svg>
              {{ list.parent === null ? 'Allowed roots' : 'Up' }}
            </button>
            <code class="picker__path truncate-start" [title]="list.path"
              ><bdi>{{ list.path }}</bdi></code
            >
          } @else {
            <span class="picker__path">Allowed roots</span>
          }
        </div>

        <div class="picker__list">
          @if (list.path === null && list.entries.length === 0) {
            <p class="picker__empty">
              No allowed roots yet. Add a folder in
              <a routerLink="/settings" (click)="cancelled.emit()">Settings</a>.
            </p>
          } @else if (list.entries.length === 0) {
            <p class="picker__empty">No folders here.</p>
          }
          <ul>
            @for (entry of list.entries; track entry.path) {
              <li>
                <button type="button" class="picker__entry" (click)="open(entry.path)">
                  @if (entry.isGitRepo) {
                    <svg lucideFolderGit2 class="picker__git-icon" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideFolder class="subtle" aria-hidden="true"></svg>
                  }
                  <span class="truncate">{{ entry.name }}</span>
                  @if (entry.isGitRepo) {
                    <span class="chip chip--violet">git</span>
                  }
                  <svg lucideChevronRight class="picker__chevron" aria-hidden="true"></svg>
                </button>
              </li>
            }
          </ul>
          @if (list.truncated) {
            <p class="picker__empty">Only the first 500 folders are shown.</p>
          }
        </div>

        <footer class="dialog__footer">
          @if (list.path !== null && list.isGitRepo) {
            <span class="picker__note">This folder is a git repo.</span>
            <button ui-button variant="primary" type="button" (click)="picked.emit(list.path)">
              Add this repo
            </button>
          } @else if (list.path !== null && gitCount(list) > 0) {
            <span class="picker__note">Adds the repos directly inside, not deeper ones.</span>
            <button
              ui-button
              variant="primary"
              type="button"
              (click)="pickedFolder.emit(list.path)"
            >
              Add {{ gitCount(list) }} {{ gitCount(list) === 1 ? 'repo' : 'repos' }} in this folder
            </button>
          } @else {
            <span class="picker__note">
              Open a folder marked <span class="chip chip--violet">git</span> to add it.
            </span>
            <button ui-button type="button" (click)="cancelled.emit()">Cancel</button>
          }
        </footer>
      } @else if (!error()) {
        <div class="picker__list picker__loading" aria-hidden="true">
          <span class="skeleton"></span><span class="skeleton"></span
          ><span class="skeleton" style="width: 60%"></span>
        </div>
        <p class="cdk-visually-hidden" role="status">Loading folders…</p>
      }

      @if (error(); as message) {
        <p class="callout callout--danger picker__error" role="alert">
          <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
        </p>
      }
    </div>
  `,
  styles: `
    .picker {
      width: 40rem;
      height: min(36rem, calc(100vh - 4rem));
    }
    .picker__close {
      margin-left: auto;
    }
    .picker__location {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      padding: 0 var(--space-5) var(--space-3);
      border-bottom: 1px solid var(--border);
    }
    .picker__path {
      min-width: 0;
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .picker__list {
      flex: 1;
      overflow: auto;
      padding: var(--space-2);
    }
    .picker__entry {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      width: 100%;
      height: 2.25rem;
      padding: 0 var(--space-3);
      border: 0;
      border-radius: var(--radius);
      background: none;
      font-size: var(--text-sm);
      text-align: left;
      cursor: pointer;
    }
    .picker__entry:hover {
      background: var(--bg-hover);
    }
    .picker__git-icon {
      flex: none;
      color: var(--violet);
    }
    .picker__chevron {
      margin-left: auto;
      flex: none;
      color: var(--text-subtle);
    }
    .picker__empty {
      padding: var(--space-4) var(--space-3);
      font-size: var(--text-sm);
      color: var(--text-muted);
    }
    .picker__note {
      margin-right: auto;
      display: flex;
      align-items: center;
      gap: var(--space-1);
      font-size: var(--text-xs);
      color: var(--text-subtle);
    }
    .picker__loading {
      display: grid;
      align-content: start;
      gap: var(--space-4);
      padding: var(--space-5);
    }
    .picker__error {
      margin: var(--space-3) var(--space-5);
    }
  `,
})
export class FolderPicker implements OnInit {
  private readonly api = inject(ApiService);

  readonly picked = output<string>();
  /** A folder whose direct children include git repos: add them all. */
  readonly pickedFolder = output<string>();
  readonly cancelled = output<void>();

  protected readonly listing = signal<FsListResponse | null>(null);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.open(undefined);
  }

  /** Git repos directly inside the open folder. */
  protected gitCount(list: FsListResponse): number {
    return list.entries.filter((entry) => entry.isGitRepo).length;
  }

  protected async open(path: string | undefined): Promise<void> {
    this.error.set(null);
    try {
      this.listing.set(await this.api.listFolders(path));
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }
}
