import { Dialog } from '@angular/cdk/dialog';
import type { ElementRef } from '@angular/core';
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
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { ProjectDetail, Repo, RepoStatus, Update } from '@factory/shared';
import {
  LucideCircleAlert,
  LucideFolderGit2,
  LucideFolderPlus,
  LucidePencil,
  LucidePlus,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { ProjectsStore } from '../../core/projects.store';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { DIALOG_DEFAULTS } from '../../ui/dialog';
import { UiEmptyState } from '../../ui/empty-state';
import { ToastService } from '../../ui/toast';
import { FolderPicker } from './folder-picker';
import { NewUpdateDialog, type NewUpdateData } from './new-update-dialog';
import { UpdatesBoard } from './updates-board';
import { RepoCard } from './repo-card';

/** How often git status is refreshed while the page is open and visible. */
export const STATUS_POLL_MS = 5000;

@Component({
  selector: 'app-project-page',
  imports: [
    RouterLink,
    RepoCard,
    UpdatesBoard,
    UiButton,
    UiEmptyState,
    LucideCircleAlert,
    LucideFolderGit2,
    LucideFolderPlus,
    LucidePencil,
    LucidePlus,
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
                  (updated)="replaceRepo($event)"
                  (remove)="removeRepo(repo.id, repo.name, repo.path)"
                />
              }
            </div>
          }
        </section>

        <section class="panel" aria-labelledby="updates-title">
          <div class="panel__header">
            <h2 class="panel__title" id="updates-title">Updates</h2>
            @if (updates()) {
              <span class="panel__count">{{ openCount() }}</span>
            }
            <div class="panel__actions">
              <button
                ui-button
                size="sm"
                type="button"
                [disabled]="p.repos.length === 0"
                [title]="p.repos.length === 0 ? 'Add a repo first' : ''"
                (click)="newUpdate()"
              >
                <svg lucidePlus aria-hidden="true"></svg>New update
              </button>
            </div>
          </div>
          @if (updatesError(); as message) {
            <p class="callout callout--danger updates-error" role="alert">
              <svg lucideCircleAlert aria-hidden="true"></svg>Could not load the updates:
              {{ message }}
            </p>
          } @else if (updates(); as list) {
            @if (list.length === 0) {
              <ui-empty-state
                compact
                title="No updates yet"
                [description]="
                  p.repos.length === 0
                    ? 'Add a repo, then capture your first idea. Each update gets a key like ' +
                      p.keyPrefix +
                      '-1, a spec, a branch and its own worktree.'
                    : 'Capture an idea with New update. Each one gets a key like ' +
                      p.keyPrefix +
                      '-1, a spec, a branch and its own worktree.'
                "
              />
            } @else {
              <app-updates-board [updates]="list" />
            }
          } @else {
            <div class="updates-loading" aria-busy="true">
              <span class="skeleton"></span><span class="skeleton"></span>
            </div>
          }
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
    .updates-error {
      margin: var(--space-4);
    }
    .updates-loading {
      display: grid;
      gap: var(--space-3);
      padding: var(--space-4);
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
export class ProjectPage {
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
  protected readonly updates = signal<Update[] | null>(null);
  protected readonly updatesError = signal<string | null>(null);
  protected readonly openCount = computed(
    () => (this.updates() ?? []).filter((u) => u.state !== 'discarded').length,
  );

  constructor() {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.refreshStatuses();
    }, STATUS_POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));

    // The router reuses this page when only `:id` changes (sidebar links): reload on every id.
    effect(() => {
      this.id();
      untracked(() => {
        this.project.set(null);
        this.loadError.set(null);
        this.statuses.set({});
        this.statusErrors.set({});
        this.updates.set(null);
        this.updatesError.set(null);
        this.renaming.set(false);
        void this.load();
      });
    });
  }

  protected openPicker(): void {
    type Picked = { kind: 'repo' | 'folder'; path: string };
    const ref = this.dialog.open<Picked, unknown, FolderPicker>(FolderPicker, {
      ...DIALOG_DEFAULTS,
      ariaLabelledBy: 'picker-title',
    });
    const picker = ref.componentInstance;
    picker?.picked.subscribe((path) => ref.close({ kind: 'repo', path }));
    picker?.pickedFolder.subscribe((path) => ref.close({ kind: 'folder', path }));
    picker?.cancelled.subscribe(() => ref.close());
    ref.closed.subscribe((picked) => {
      if (picked?.kind === 'repo') void this.addRepo(picked.path);
      if (picked?.kind === 'folder') void this.scanRepos(picked.path);
    });
  }

  protected newUpdate(): void {
    const p = this.project();
    if (!p || p.repos.length === 0) return;
    const ref = this.dialog.open<Update, NewUpdateData>(NewUpdateDialog, {
      ...DIALOG_DEFAULTS,
      ariaLabelledBy: 'new-update-title',
      data: { projectId: p.id, keyPrefix: p.keyPrefix, repos: p.repos },
    });
    ref.closed.subscribe((update) => {
      if (!update) return;
      this.toast.success('Update created', `${update.key} · ${update.title}`);
      void this.router.navigate(['/updates', update.id]);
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

  /** Adds every git repo directly inside the folder. */
  private async scanRepos(path: string): Promise<void> {
    try {
      const { added, skipped } = await this.api.scanRepos(this.id(), { path });
      const names = added.map((repo) => repo.name).join(', ');
      const already = skipped.length > 0 ? `${skipped.length} skipped` : '';
      if (added.length === 0) {
        this.toast.info('No repos added', `${already}: already in the project or not readable`);
      } else {
        this.toast.success(
          added.length === 1 ? 'Repo added' : `${added.length} repos added`,
          already === '' ? names : `${names} · ${already}`,
        );
      }
      await this.load();
      void this.store.refresh();
    } catch (error) {
      this.toast.error('Could not add the repos', errorMessage(error));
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

  /** A repo card saved a change. */
  protected replaceRepo(repo: Repo): void {
    this.project.update(
      (p) => p && { ...p, repos: p.repos.map((r) => (r.id === repo.id ? repo : r)) },
    );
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
      await Promise.all([this.refreshStatuses(), this.loadUpdates()]);
    } catch (error) {
      this.loadError.set(errorMessage(error));
    }
  }

  private async loadUpdates(): Promise<void> {
    try {
      this.updates.set(await this.api.listUpdates(this.id()));
      this.updatesError.set(null);
    } catch (error) {
      this.updatesError.set(errorMessage(error));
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
