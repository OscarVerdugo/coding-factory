import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  numberAttribute,
  signal,
  type OnInit,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { ProjectDetail, RepoStatus } from '@factory/shared';
import { ApiService, errorMessage } from '../../core/api.service';
import { FolderPicker } from './folder-picker';
import { RepoCard } from './repo-card';

/** How often git status is refreshed while the page is open and visible. */
export const STATUS_POLL_MS = 5000;

@Component({
  selector: 'app-project-page',
  imports: [RouterLink, FolderPicker, RepoCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p><a routerLink="/">← Projects</a></p>

    @if (project(); as p) {
      <header class="page-header">
        <h2>
          <span class="key">{{ p.keyPrefix }}</span> {{ p.name }}
        </h2>
        <div class="actions">
          <button type="button" (click)="pickerOpen.set(true)">Add repo</button>
          <button type="button" class="link danger" (click)="deleteProject()">
            Delete project
          </button>
        </div>
      </header>

      @if (actionError(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      }

      @if (p.repos.length === 0) {
        <p class="empty">No repos yet. Add the git repos that belong to this project.</p>
      } @else {
        <div class="grid">
          @for (repo of p.repos; track repo.id) {
            <app-repo-card
              [repo]="repo"
              [status]="statuses()[repo.id] ?? null"
              [statusError]="statusErrors()[repo.id] ?? null"
              (remove)="removeRepo(repo.id, repo.name)"
            />
          }
        </div>
      }

      <section class="card board-placeholder">
        <h3>Updates</h3>
        <p class="muted">The updates board arrives in M3.</p>
      </section>
    } @else if (loadError(); as message) {
      <p class="error" role="alert">{{ message }}</p>
    } @else {
      <p role="status">Loading project…</p>
    }

    @if (pickerOpen()) {
      <app-folder-picker (picked)="addRepo($event)" (cancelled)="pickerOpen.set(false)" />
    }
  `,
  styles: `
    .actions {
      display: flex;
      gap: 0.75rem;
      align-items: center;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
      gap: 0.75rem;
    }
    .board-placeholder {
      margin-top: 1.5rem;
    }
  `,
})
export class ProjectPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);

  /** Route parameter, bound by the router (`withComponentInputBinding`). */
  readonly id = input.required({ transform: numberAttribute });

  protected readonly project = signal<ProjectDetail | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly statuses = signal<Record<number, RepoStatus>>({});
  protected readonly statusErrors = signal<Record<number, string>>({});
  protected readonly pickerOpen = signal(false);

  constructor() {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.refreshStatuses();
    }, STATUS_POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  ngOnInit(): void {
    void this.load();
  }

  protected async addRepo(path: string): Promise<void> {
    this.pickerOpen.set(false);
    await this.act(() => this.api.addRepo(this.id(), { path }));
  }

  protected async removeRepo(repoId: number, name: string): Promise<void> {
    if (!confirm(`Remove ${name} from this project? Files on disk are not touched.`)) return;
    await this.act(() => this.api.removeRepo(repoId));
  }

  protected async deleteProject(): Promise<void> {
    const p = this.project();
    if (!p) return;
    if (
      !confirm(`Delete project ${p.name}? Repos are unregistered; files on disk are not touched.`)
    ) {
      return;
    }
    try {
      await this.api.deleteProject(p.id);
      await this.router.navigate(['/']);
    } catch (error) {
      this.actionError.set(errorMessage(error));
    }
  }

  private async act(action: () => Promise<unknown>): Promise<void> {
    this.actionError.set(null);
    try {
      await action();
      await this.load();
    } catch (error) {
      this.actionError.set(errorMessage(error));
    }
  }

  private async load(): Promise<void> {
    try {
      this.project.set(await this.api.getProject(this.id()));
      this.loadError.set(null);
      await this.refreshStatuses();
    } catch (error) {
      this.loadError.set(errorMessage(error));
    }
  }

  private async refreshStatuses(): Promise<void> {
    const repos = this.project()?.repos ?? [];
    await Promise.all(
      repos.map(async (repo) => {
        try {
          const status = await this.api.repoStatus(repo.id);
          this.statuses.update((all) => ({ ...all, [repo.id]: status }));
          this.statusErrors.update((all) => {
            const rest = { ...all };
            delete rest[repo.id];
            return rest;
          });
        } catch (error) {
          this.statusErrors.update((all) => ({ ...all, [repo.id]: errorMessage(error) }));
        }
      }),
    );
  }
}
