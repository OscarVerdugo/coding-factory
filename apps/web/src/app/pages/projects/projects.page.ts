import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { KEY_PREFIX_PATTERN, type Project } from '@factory/shared';
import { ApiService, errorMessage } from '../../core/api.service';
import { suggestKeyPrefix } from '../../shared/key-prefix';

@Component({
  selector: 'app-projects-page',
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="page-header">
      <h2>Projects</h2>
    </header>

    <form class="card create" (ngSubmit)="create()">
      <h3>New project</h3>
      <div class="row">
        <label>
          Name
          <input
            name="name"
            required
            maxlength="80"
            [ngModel]="name()"
            (ngModelChange)="onNameChange($event)"
          />
        </label>
        <label>
          Key prefix
          <input
            name="keyPrefix"
            required
            maxlength="10"
            [ngModel]="keyPrefix()"
            (ngModelChange)="onPrefixChange($event)"
            aria-describedby="prefix-help"
          />
        </label>
        <button type="submit" [disabled]="!canCreate() || busy()">Create</button>
      </div>
      <p id="prefix-help" class="hint">
        Updates will be named like <code>{{ keyPrefix() || 'KEY' }}-1</code>. It cannot change
        later.
      </p>
      @if (createError(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      }
    </form>

    @if (loadError(); as message) {
      <p class="error" role="alert">{{ message }}</p>
    } @else if (projects() === null) {
      <p role="status">Loading projects…</p>
    } @else if (projects()?.length === 0) {
      <p class="empty">No projects yet. Create one above, then add its repos.</p>
    } @else {
      <ul class="grid">
        @for (project of projects(); track project.id) {
          <li>
            <a class="card project" [routerLink]="['/projects', project.id]">
              <span class="key">{{ project.keyPrefix }}</span>
              <strong>{{ project.name }}</strong>
              <span class="muted">
                {{ project.repoCount }} {{ project.repoCount === 1 ? 'repo' : 'repos' }}
              </span>
            </a>
          </li>
        }
      </ul>
    }
  `,
  styles: `
    .create .row {
      display: flex;
      gap: 0.75rem;
      align-items: end;
      flex-wrap: wrap;
    }
    .create label {
      display: grid;
      gap: 0.25rem;
    }
    .grid {
      list-style: none;
      padding: 0;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0.75rem;
    }
    .project {
      display: grid;
      gap: 0.25rem;
      text-decoration: none;
      color: inherit;
    }
    .project:hover {
      border-color: var(--accent);
    }
  `,
})
export class ProjectsPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);

  protected readonly projects = signal<Project[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly name = signal('');
  protected readonly keyPrefix = signal('');
  protected readonly createError = signal<string | null>(null);
  protected readonly busy = signal(false);
  private prefixEdited = false;

  ngOnInit(): void {
    void this.load();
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

  protected async create(): Promise<void> {
    if (!this.canCreate()) return;
    this.busy.set(true);
    this.createError.set(null);
    try {
      const project = await this.api.createProject({
        name: this.name().trim(),
        keyPrefix: this.keyPrefix(),
      });
      await this.router.navigate(['/projects', project.id]);
    } catch (error) {
      this.createError.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async load(): Promise<void> {
    try {
      this.projects.set(await this.api.listProjects());
    } catch (error) {
      this.loadError.set(errorMessage(error));
    }
  }
}
