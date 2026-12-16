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
import { ApiService, errorMessage } from '../../core/api.service';

/**
 * Lets the user browse folders inside the allowed roots and pick a git repo.
 * The server does the listing, so the browser never sees anything outside the roots.
 */
@Component({
  selector: 'app-folder-picker',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="backdrop" (click)="cancelled.emit()" aria-hidden="true"></div>
    <section class="dialog card" role="dialog" aria-modal="true" aria-labelledby="picker-title">
      <header class="dialog-header">
        <h3 id="picker-title">Add a repo</h3>
        <button type="button" class="link" (click)="cancelled.emit()">Close</button>
      </header>

      @if (listing(); as list) {
        <p class="location">
          @if (list.path === null) {
            Allowed roots
          } @else {
            <code>{{ list.path }}</code>
          }
        </p>

        @if (list.path === null && list.entries.length === 0) {
          <p class="empty">
            No allowed roots yet. Add a folder in <a routerLink="/settings">Settings</a>.
          </p>
        }

        <ul class="entries">
          @if (list.path !== null) {
            <li>
              <button type="button" class="entry" (click)="open(list.parent ?? undefined)">
                ↑ {{ list.parent === null ? 'Allowed roots' : 'Up' }}
              </button>
            </li>
          }
          @for (entry of list.entries; track entry.path) {
            <li>
              <button type="button" class="entry" (click)="open(entry.path)">
                {{ entry.name }}
                @if (entry.isGitRepo) {
                  <span class="badge">git</span>
                }
              </button>
            </li>
          }
        </ul>
        @if (list.truncated) {
          <p class="hint">Only the first 500 folders are shown.</p>
        }

        <footer class="dialog-footer">
          @if (list.path !== null && list.isGitRepo) {
            <button type="button" (click)="picked.emit(list.path)">Add this repo</button>
          } @else if (list.path !== null) {
            <span class="hint">Open a folder marked <span class="badge">git</span> to add it.</span>
          }
        </footer>
      } @else if (!error()) {
        <p role="status">Loading…</p>
      }

      @if (error(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      }
    </section>
  `,
  styles: `
    .backdrop {
      position: fixed;
      inset: 0;
      background: rgb(0 0 0 / 40%);
    }
    .dialog {
      position: fixed;
      inset: 10vh auto auto 50%;
      transform: translateX(-50%);
      width: min(40rem, 92vw);
      max-height: 80vh;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      z-index: 1;
    }
    .dialog-header,
    .dialog-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .entries {
      list-style: none;
      padding: 0;
      margin: 0;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: 0.5rem;
    }
    .entry {
      width: 100%;
      text-align: left;
      background: none;
      border: 0;
      border-bottom: 1px solid var(--border);
      padding: 0.5rem 0.75rem;
      color: inherit;
      cursor: pointer;
    }
    .entry:hover,
    .entry:focus-visible {
      background: var(--surface-2);
    }
    .location code {
      word-break: break-all;
    }
  `,
})
export class FolderPicker implements OnInit {
  private readonly api = inject(ApiService);

  readonly picked = output<string>();
  readonly cancelled = output<void>();

  protected readonly listing = signal<FsListResponse | null>(null);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.open(undefined);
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
