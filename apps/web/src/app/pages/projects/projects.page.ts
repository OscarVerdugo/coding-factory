import { DatePipe } from '@angular/common';
import type { ElementRef } from '@angular/core';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
  type OnInit,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { KEY_PREFIX_PATTERN } from '@factory/shared';
import { LucideCircleAlert, LucideFolderGit2, LucidePlus } from '@lucide/angular';
import { errorMessage, ApiService } from '../../core/api.service';
import { ProjectsStore } from '../../core/projects.store';
import { suggestKeyPrefix } from '../../shared/key-prefix';
import { UiButton } from '../../ui/button';
import { UiEmptyState } from '../../ui/empty-state';
import { UiField } from '../../ui/field';
import { ToastService } from '../../ui/toast';

@Component({
  selector: 'app-projects-page',
  imports: [
    DatePipe,
    FormsModule,
    RouterLink,
    UiButton,
    UiEmptyState,
    UiField,
    LucideCircleAlert,
    LucideFolderGit2,
    LucidePlus,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="page-bar">
      <h1 class="page-title">Projects</h1>
      @if (projects(); as list) {
        <span class="panel__count">{{ list.length }}</span>
      }
      <div class="page-bar__actions">
        @if (!showCreate()) {
          <button ui-button variant="primary" type="button" (click)="openCreate()">
            <svg lucidePlus aria-hidden="true"></svg>New project
          </button>
        }
      </div>
    </header>

    <div class="page-body">
      @if (showCreate()) {
        <form class="panel create" (ngSubmit)="create()" aria-labelledby="create-title">
          <div class="panel__header">
            <h2 class="panel__title" id="create-title">New project</h2>
          </div>
          <div class="panel__body create__fields">
            <ui-field label="Name" for="project-name" hint="Shown in the sidebar and page titles.">
              <input
                #nameInput
                class="input"
                id="project-name"
                name="name"
                required
                maxlength="80"
                autocomplete="off"
                aria-describedby="project-name-msg"
                [ngModel]="name()"
                (ngModelChange)="onNameChange($event)"
              />
            </ui-field>
            <ui-field label="Key prefix" for="project-key">
              <input
                class="input input--mono"
                id="project-key"
                name="keyPrefix"
                required
                maxlength="10"
                autocomplete="off"
                spellcheck="false"
                aria-describedby="project-key-msg"
                [attr.aria-invalid]="prefixInvalid() || null"
                [ngModel]="keyPrefix()"
                (ngModelChange)="onPrefixChange($event)"
              />
              <span hint>
                Updates are named <code>{{ keyPrefix() || 'KEY' }}-1</code>. 2 to 10 letters or
                digits, fixed after creation.
              </span>
            </ui-field>
          </div>
          @if (createError(); as message) {
            <div class="create__error">
              <p class="callout callout--danger" role="alert">
                <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
              </p>
            </div>
          }
          <div class="panel__footer">
            @if ((projects()?.length ?? 0) > 0) {
              <button ui-button variant="ghost" type="button" (click)="closeCreate()">
                Cancel
              </button>
            }
            <button
              ui-button
              variant="primary"
              type="submit"
              [loading]="busy()"
              [disabled]="!canCreate() || busy()"
            >
              Create project
            </button>
          </div>
        </form>
      }

      @if (store.error(); as message) {
        <p class="callout callout--danger" role="alert">
          <svg lucideCircleAlert aria-hidden="true"></svg>Could not load projects: {{ message }}
        </p>
      } @else if (projects() === null) {
        <div class="panel" aria-busy="true">
          @for (row of [1, 2, 3]; track row) {
            <div class="skeleton-row">
              <span class="skeleton" style="width: 2.5rem"></span>
              <span class="skeleton" style="width: 12rem"></span>
            </div>
          }
          <p class="cdk-visually-hidden" role="status">Loading projects…</p>
        </div>
      } @else if (projects()!.length === 0) {
        <div class="panel">
          <ui-empty-state
            title="No projects yet"
            description="A project groups the repos that ship together. Create one above, then add its repos."
          >
            <svg icon lucideFolderGit2 aria-hidden="true"></svg>
          </ui-empty-state>
        </div>
      } @else {
        <div class="panel">
          <table class="table">
            <thead>
              <tr>
                <th scope="col" class="col-key">Key</th>
                <th scope="col">Name</th>
                <th scope="col" class="num">Repos</th>
                <th scope="col" class="num">Created</th>
              </tr>
            </thead>
            <tbody>
              @for (project of projects(); track project.id) {
                <tr class="row-link" (click)="open(project.id)">
                  <td>
                    <span class="key">{{ project.keyPrefix }}</span>
                  </td>
                  <td>
                    <a class="row-link__name" [routerLink]="['/projects', project.id]">{{
                      project.name
                    }}</a>
                  </td>
                  <td class="num">{{ project.repoCount }}</td>
                  <td class="num subtle">{{ project.createdAt | date: 'MMM d, y' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </div>
  `,
  styles: `
    .create__fields {
      display: grid;
      grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
      gap: var(--space-4);
    }
    .create__error {
      padding: 0 var(--space-4) var(--space-4);
    }
    .create .panel__footer {
      justify-content: flex-end;
    }
    .col-key {
      width: 6rem;
    }
    .row-link {
      cursor: pointer;
    }
    .row-link__name {
      color: var(--text);
      font-weight: 500;
    }
    .skeleton-row {
      display: flex;
      gap: var(--space-6);
      align-items: center;
      height: 2.75rem;
      padding: 0 var(--space-4);
      border-bottom: 1px solid var(--border);
    }
    @media (max-width: 40rem) {
      .create__fields {
        grid-template-columns: 1fr;
      }
    }
  `,
})
export class ProjectsPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly store = inject(ProjectsStore);

  /** `?new=1` (from the sidebar) opens the create form. */
  readonly new = input<string | undefined>(undefined);

  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');
  protected readonly projects = this.store.projects;
  private readonly createRequested = signal(false);
  protected readonly showCreate = computed(
    () => this.createRequested() || this.projects()?.length === 0,
  );
  protected readonly name = signal('');
  protected readonly keyPrefix = signal('');
  protected readonly createError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly prefixInvalid = computed(
    () => this.keyPrefix().length > 0 && !KEY_PREFIX_PATTERN.test(this.keyPrefix()),
  );
  private prefixEdited = false;

  constructor() {
    effect(() => {
      if (this.new() !== undefined) this.openCreate();
    });
  }

  ngOnInit(): void {
    void this.store.refresh();
  }

  protected openCreate(): void {
    this.createRequested.set(true);
    setTimeout(() => this.nameInput()?.nativeElement.focus());
  }

  protected closeCreate(): void {
    this.createRequested.set(false);
    this.createError.set(null);
    void this.router.navigate([], { queryParams: {} });
  }

  protected onNameChange(value: string): void {
    this.name.set(value);
    if (!this.prefixEdited) this.keyPrefix.set(suggestKeyPrefix(value));
  }

  protected onPrefixChange(value: string): void {
    this.prefixEdited = true;
    this.keyPrefix.set(value.toUpperCase());
  }

  protected canCreate(): boolean {
    return this.name().trim().length > 0 && KEY_PREFIX_PATTERN.test(this.keyPrefix());
  }

  protected open(id: number): void {
    void this.router.navigate(['/projects', id]);
  }

  protected async create(): Promise<void> {
    if (!this.canCreate()) return;
    this.busy.set(true);
    this.createError.set(null);
    try {
      const project = await this.api.createProject({
        name: this.name().trim(),
        keyPrefix: this.keyPrefix(),
      });
      this.toast.success('Project created', `${project.keyPrefix} · ${project.name}`);
      void this.store.refresh();
      await this.router.navigate(['/projects', project.id]);
    } catch (error) {
      this.createError.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
