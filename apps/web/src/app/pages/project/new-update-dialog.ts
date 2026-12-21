import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Repo, Update } from '@factory/shared';
import { LucideX } from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { UiButton } from '../../ui/button';
import { LinkedRepos } from '../../shared/linked-repos';
import { UiField } from '../../ui/field';

export interface NewUpdateData {
  projectId: number;
  keyPrefix: string;
  repos: Repo[];
}

/**
 * Captures an idea: a title, the repo it touches (plus, optionally, other repos of the project)
 * and free notes. Closes with the new update.
 */
@Component({
  selector: 'app-new-update-dialog',
  imports: [FormsModule, UiButton, UiField, LinkedRepos, LucideX],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog" (ngSubmit)="create()">
      <header class="dialog__header">
        <h2 class="dialog__title" id="new-update-title">New update</h2>
        <button
          ui-button
          variant="ghost"
          size="sm"
          icon
          type="button"
          class="dialog__close"
          aria-label="Close"
          (click)="ref.close()"
        >
          <svg lucideX aria-hidden="true"></svg>
        </button>
      </header>
      <div class="dialog__body form">
        <ui-field
          label="Title"
          for="update-title"
          [hint]="'Becomes ' + data.keyPrefix + '-n and the branch name.'"
        >
          <input
            id="update-title"
            class="input"
            name="title"
            maxlength="120"
            required
            autocomplete="off"
            aria-describedby="update-title-msg"
            [(ngModel)]="title"
          />
        </ui-field>
        <ui-field label="Repo" for="update-repo" hint="The spec and the branch live in this repo.">
          <select
            id="update-repo"
            class="input"
            name="repo"
            aria-describedby="update-repo-msg"
            [(ngModel)]="repoId"
            (ngModelChange)="mainChanged($event)"
          >
            @for (repo of data.repos; track repo.id) {
              <option [ngValue]="repo.id">{{ repo.name }} · {{ repo.baseBranch }}</option>
            }
          </select>
        </ui-field>
        <app-linked-repos
          [repos]="data.repos"
          [mainRepoId]="repoId"
          [selected]="linked()"
          (selectedChange)="linked.set($event)"
          hint="Optional. Each repo gets its own branch and worktree; one agent works on all."
          name="update-linked"
        />
        <ui-field
          label="Notes"
          for="update-notes"
          hint="Optional. What and why, in your words. It seeds the spec's goal."
          [error]="error()"
        >
          <textarea
            id="update-notes"
            class="input"
            name="notes"
            rows="5"
            maxlength="10000"
            aria-describedby="update-notes-msg"
            [(ngModel)]="notes"
          ></textarea>
        </ui-field>
      </div>
      <footer class="dialog__footer">
        <button ui-button type="button" (click)="ref.close()">Cancel</button>
        <button
          ui-button
          variant="primary"
          type="submit"
          [loading]="saving()"
          [disabled]="title.trim().length === 0"
        >
          Create update
        </button>
      </footer>
    </form>
  `,
  styles: `
    .dialog {
      width: 32rem;
    }
    .dialog__close {
      margin: -0.25rem -0.5rem 0 auto;
    }
    .form {
      display: grid;
      gap: var(--space-4);
    }
  `,
})
export class NewUpdateDialog {
  protected readonly ref = inject<DialogRef<Update>>(DialogRef);
  protected readonly data = inject<NewUpdateData>(DIALOG_DATA);
  private readonly api = inject(ApiService);

  protected title = '';
  protected notes = '';
  protected repoId = this.data.repos[0]?.id ?? 0;
  /** Other repos the update touches (ADR 0011). */
  protected readonly linked = signal<ReadonlySet<number>>(new Set());
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  /** The main repo cannot also be linked. */
  protected mainChanged(repoId: number): void {
    if (!this.linked().has(repoId)) return;
    const next = new Set(this.linked());
    next.delete(repoId);
    this.linked.set(next);
  }

  protected async create(): Promise<void> {
    const title = this.title.trim();
    if (title.length === 0 || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const update = await this.api.createUpdate(this.data.projectId, {
        title,
        repoId: this.repoId,
        ...(this.notes.trim().length > 0 ? { notes: this.notes } : {}),
        ...(this.linked().size > 0 ? { linkedRepoIds: [...this.linked()] } : {}),
      });
      this.ref.close(update);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
