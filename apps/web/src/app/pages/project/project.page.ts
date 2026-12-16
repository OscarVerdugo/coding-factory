import { Dialog } from '@angular/cdk/dialog';
import type { ElementRef } from '@angular/core';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  numberAttribute,
  signal,
  viewChild,
  type OnInit,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { ProjectDetail, RepoStatus } from '@factory/shared';
import {
  LucideCircleAlert,
  LucideFolderGit2,
  LucideFolderPlus,
  LucidePencil,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { ProjectsStore } from '../../core/projects.store';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { DIALOG_DEFAULTS } from '../../ui/dialog';
import { UiEmptyState } from '../../ui/empty-state';
import { ToastService } from '../../ui/toast';
import { FolderPicker } from './folder-picker';
import { RepoCard } from './repo-card';

/** How often git status is refreshed while the page is open and visible. */
export const STATUS_POLL_MS = 5000;

@Component({
  selector: 'app-project-page',
  imports: [
    RouterLink,
    RepoCard,
    UiButton,
    UiEmptyState,
    LucideCircleAlert,
    LucideFolderGit2,
    LucideFolderPlus,
    LucidePencil,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="page-bar">
      <nav class="page-bar__crumbs" aria-label="Breadcrumb">
        <a routerLink="/">Projects</a>
        <span class="page-bar__sep" aria-hidden="true">/</span>
        @if (project(); as p) {
          <span class="key">{{ p.keyPrefix }}</span>
          @if (renaming()) {
            <form class="rename" (submit)="saveName($event)">
              <input
                #renameInput
                class="input rename__input"
                name="name"
                aria-label="Project name"
                maxlength="80"
                required
                [value]="p.name"
                (keydown.escape)="renaming.set(false)"
                (blur)="renaming.set(false)"
              />
            </form>
          } @else {
            <h1 class="page-title" aria-current="page">{{ p.name }}</h1>
            <button
              ui-button
              variant="ghost"
              size="sm"
              icon
              type="button"
              aria-label="Rename project"
              title="Rename"
              (click)="startRename()"
            >
              <svg lucidePencil [size]="14" aria-hidden="true"></svg>
            </button>
          }
        }
      </nav>
      <div class="page-bar__actions">
        @if (project()) {
          <button ui-button variant="primary" type="button" (click)="openPicker()">
            <svg lucideFolderPlus aria-hidden="true"></svg><span class="hide-narrow">Add repo</span>
          </button>
        }
      </div>
    </header>

    <div class="page-body">
      @if (project(); as p) {
        <section class="panel" aria-labelledby="repos-title">
          <div class="panel__header">
            <h2 class="panel__title" id="repos-title">Repos</h2>
            <span class="panel__count">{{ p.repos.length }}</span>
            @if (p.repos.length > 0) {
              <span class="panel__actions subtle poll-note">Git status refreshes every 5 s</span>
            }
          </div>
          @if (p.repos.length === 0) {
            <ui-empty-state
              title="No repos yet"
              description="Add the git repos that belong to this project. Only folders inside your allowed roots can be added."
            >
              <svg icon lucideFolderGit2 aria-hidden="true"></svg>
              <button ui-button type="button" (click)="openPicker()">
                <svg lucideFolderPlus aria-hidden="true"></svg>Add repo
              </button>
            </ui-empty-state>
          } @else {
            <div class="repo-grid">
              @for (repo of p.repos; track repo.id) {
                <app-repo-card
                  [repo]="repo"
                  [status]="statuses()[repo.id] ?? null"
                  [statusError]="statusErrors()[repo.id] ?? null"
                  (remove)="removeRepo(repo.id, repo.name, repo.path)"
                />
              }
            </div>
          }
        </section>

        <section class="panel" aria-labelledby="updates-title">
          <div class="panel__header">
            <h2 class="panel__title" id="updates-title">Updates</h2>
          </div>
          <ui-empty-state
            compact
            title="The updates board arrives in M3"
            description="Ideas become specs, specs become agent runs, and runs become reviewed, tested and merged updates."
          >
          </ui-empty-state>
        </section>

        <section class="panel danger-zone" aria-labelledby="danger-title">
          <div class="panel__header">
            <h2 class="panel__title" id="danger-title">Danger zone</h2>
          </div>
          <div class="danger-zone__row">
            <div>
              <p class="danger-zone__label">Delete this project</p>
              <p class="subtle danger-zone__text">
                Unregisters the project and its repos. Files on disk are not touched.
              </p>
            </div>
            <button ui-button variant="danger" type="button" (click)="deleteProject()">
              Delete project
            </button>
          </div>
        </section>
      } @else if (loadError(); as message) {
        <p class="callout callout--danger" role="alert">
          <svg lucideCircleAlert aria-hidden="true"></svg>Could not load the project:
          {{ message }}
        </p>
      } @else {
        <div class="panel" aria-busy="true">
          <div class="panel__header"><span class="skeleton" style="width: 4rem"></span></div>
          <div class="repo-grid repo-grid--loading">
            <span class="skeleton"></span><span class="skeleton"></span>
          </div>
          <p class="cdk-visually-hidden" role="status">Loading project…</p>
        </div>
      }
    </div>
  `,
  styles: `
    .rename__input {
      width: 18rem;
      height: var(--control-h-sm);
      font-weight: 600;
    }
    .poll-note {
      font-size: var(--text-xs);
    }
    .repo-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(19rem, 100%), 1fr));
      margin: 0 -1px -1px 0;
    }
    .repo-grid > * {
      border-right: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
    }
    .repo-grid--loading {
      gap: var(--space-6);
      padding: var(--space-6);
      margin: 0;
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
export class ProjectPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly dialog = inject(Dialog);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly store = inject(ProjectsStore);

  /** Route parameter, bound by the router (`withComponentInputBinding`). */
  readonly id = input.required({ transform: numberAttribute });

  private readonly renameInput = viewChild<ElementRef<HTMLInputElement>>('renameInput');
  protected readonly project = signal<ProjectDetail | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly statuses = signal<Record<number, RepoStatus>>({});
  protected readonly statusErrors = signal<Record<number, string>>({});
  protected readonly renaming = signal(false);

  constructor() {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.refreshStatuses();
    }, STATUS_POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  ngOnInit(): void {
    void this.load();
  }

  protected openPicker(): void {
    const ref = this.dialog.open<string, unknown, FolderPicker>(FolderPicker, {
      ...DIALOG_DEFAULTS,
      ariaLabelledBy: 'picker-title',
    });
    const picker = ref.componentInstance;
    picker?.picked.subscribe((path) => ref.close(path));
    picker?.cancelled.subscribe(() => ref.close());
    ref.closed.subscribe((path) => {
      if (path) void this.addRepo(path);
    });
  }

  protected startRename(): void {
    this.renaming.set(true);
    setTimeout(() => this.renameInput()?.nativeElement.select());
  }

  protected async saveName(event: Event): Promise<void> {
    event.preventDefault();
    const name = this.renameInput()?.nativeElement.value.trim() ?? '';
    const p = this.project();
    this.renaming.set(false);
    if (!p || name.length === 0 || name === p.name) return;
    try {
      await this.api.renameProject(p.id, name);
      this.toast.success('Project renamed', name);
      await this.load();
      void this.store.refresh();
    } catch (error) {
      this.toast.error('Could not rename the project', errorMessage(error));
    }
  }

  private async addRepo(path: string): Promise<void> {
    try {
      const repo = await this.api.addRepo(this.id(), { path });
      this.toast.success('Repo added', `${repo.name} · base ${repo.baseBranch}`);
      await this.load();
      void this.store.refresh();
    } catch (error) {
      this.toast.error('Could not add the repo', errorMessage(error));
    }
  }

  protected async removeRepo(repoId: number, name: string, path: string): Promise<void> {
    const ok = await this.confirmer.confirm({
      title: `Remove ${name}?`,
      message: 'The repo leaves this project. Files on disk are not touched.',
      target: path,
      confirmLabel: 'Remove repo',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await this.api.removeRepo(repoId);
      this.toast.success('Repo removed', name);
      await this.load();
      void this.store.refresh();
    } catch (error) {
      this.toast.error('Could not remove the repo', errorMessage(error));
    }
  }

  protected async deleteProject(): Promise<void> {
    const p = this.project();
    if (!p) return;
    const ok = await this.confirmer.confirm({
      title: `Delete ${p.name}?`,
      message: `The project and its ${p.repos.length} registered repos are removed from the app. Files on disk are not touched.`,
      target: `${p.keyPrefix} · ${p.name}`,
      confirmLabel: 'Delete project',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await this.api.deleteProject(p.id);
      this.toast.success('Project deleted', p.name);
      void this.store.refresh();
      await this.router.navigate(['/']);
    } catch (error) {
      this.toast.error('Could not delete the project', errorMessage(error));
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
