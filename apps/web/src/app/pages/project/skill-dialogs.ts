import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  SKILL_MAX_LENGTH,
  SKILL_NAME_PATTERN,
  type ProjectSkill,
  type SkillContent,
} from '@factory/shared';
import { LucideTriangleAlert } from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { UiButton } from '../../ui/button';
import { UiField } from '../../ui/field';

export interface SkillDialogData {
  projectId: number;
  content: SkillContent;
  /** Set when the skill can be added: its id in the search. */
  candidateId: string | null;
  canEdit: boolean;
}

/** Shows everything a skill brings before it is added. Closes with the new list, or `edit`. */
@Component({
  selector: 'app-skill-dialog',
  imports: [UiButton, LucideTriangleAlert],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dialog">
      <header class="dialog__header">
        <div>
          <h2 class="dialog__title" id="skill-title">{{ data.content.name }}</h2>
          <p class="subtle source">{{ data.content.source }}</p>
        </div>
      </header>
      <div class="dialog__body body">
        @if (data.candidateId !== null) {
          <p>
            A skill is instructions the agent follows on your machine. Read it, and add it only if
            you trust where it comes from.
          </p>
        }
        @if (data.content.warnings.length > 0) {
          <div class="callout callout--warn">
            <svg lucideTriangleAlert aria-hidden="true"></svg>
            <ul class="warnings">
              @for (warning of data.content.warnings; track warning) {
                <li>{{ warning }}</li>
              }
            </ul>
          </div>
        }
        <pre class="content" tabindex="0" aria-label="SKILL.md">{{ data.content.content }}</pre>
        @if (data.content.files.length > 0) {
          <details>
            <summary>
              {{
                data.content.files.length === 1
                  ? '1 more file'
                  : data.content.files.length + ' more files'
              }}
            </summary>
            <ul class="files">
              @for (file of data.content.files; track file) {
                <li>{{ file }}</li>
              }
            </ul>
          </details>
        }
        @if (error(); as message) {
          <p class="callout callout--danger" role="alert">{{ message }}</p>
        }
      </div>
      <footer class="dialog__footer">
        <button ui-button type="button" (click)="ref.close()">
          {{ data.candidateId === null ? 'Close' : 'Cancel' }}
        </button>
        @if (data.canEdit) {
          <button ui-button type="button" (click)="ref.close('edit')">Edit</button>
        }
        @if (data.candidateId !== null) {
          <button
            ui-button
            variant="primary"
            type="button"
            [loading]="saving()"
            (click)="add(data.candidateId)"
          >
            Add to project
          </button>
        }
      </footer>
    </div>
  `,
  styles: `
    .dialog {
      width: min(48rem, calc(100vw - 2rem));
    }
    .source {
      font-size: var(--text-xs);
    }
    .body {
      display: grid;
      gap: var(--space-3);
      font-size: var(--text-sm);
    }
    .warnings,
    .files {
      display: grid;
      gap: var(--space-1);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .files {
      margin-top: var(--space-2);
      font-family: var(--font-mono);
      font-size: var(--text-xs);
    }
    .content {
      max-height: 22rem;
      margin: 0;
      padding: var(--space-3);
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--bg-inset);
      color: var(--text);
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    summary {
      width: fit-content;
      cursor: pointer;
    }
  `,
})
export class SkillDialog {
  protected readonly ref = inject<DialogRef<ProjectSkill[] | 'edit'>>(DialogRef);
  protected readonly data = inject<SkillDialogData>(DIALOG_DATA);
  private readonly api = inject(ApiService);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async add(id: string): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const { hash } = this.data.content;
      this.ref.close(await this.api.addSkill(this.data.projectId, { id, hash }));
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}

export interface SkillFormData {
  projectId: number;
  /** The skill to change. Null for a new one. */
  content: SkillContent | null;
}

/** Writes a skill of the project's own. Closes with the new list. */
@Component({
  selector: 'app-skill-form',
  imports: [FormsModule, UiButton, UiField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog" (ngSubmit)="save()">
      <header class="dialog__header">
        <h2 class="dialog__title" id="skill-form-title">
          {{ data.content === null ? 'New skill' : 'Edit ' + name }}
        </h2>
      </header>
      <div class="dialog__body form">
        @if (data.content === null) {
          <ui-field
            label="Name"
            for="skill-name"
            hint="Lowercase letters, digits and dashes, such as db-migrations."
          >
            <input
              id="skill-name"
              class="input input--mono"
              name="name"
              maxlength="64"
              required
              autocomplete="off"
              spellcheck="false"
              aria-describedby="skill-name-msg"
              [(ngModel)]="name"
            />
          </ui-field>
        }
        <ui-field
          label="When to use it"
          for="skill-description"
          hint="One or two sentences. The agent sees this in every session and loads the rest only when it applies."
        >
          <textarea
            id="skill-description"
            class="input"
            name="description"
            rows="2"
            maxlength="1000"
            required
            aria-describedby="skill-description-msg"
            [(ngModel)]="description"
          ></textarea>
        </ui-field>
        <ui-field
          label="Instructions"
          for="skill-instructions"
          hint="Markdown: the steps, the rules and what to check."
          [error]="error()"
        >
          <textarea
            id="skill-instructions"
            class="input input--mono"
            name="instructions"
            rows="12"
            required
            [attr.maxlength]="maxLength"
            aria-describedby="skill-instructions-msg"
            [(ngModel)]="instructions"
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
          [disabled]="!valid()"
        >
          Save skill
        </button>
      </footer>
    </form>
  `,
  styles: `
    .dialog {
      width: min(42rem, calc(100vw - 2rem));
    }
    .form {
      display: grid;
      gap: var(--space-4);
    }
  `,
})
export class SkillForm {
  protected readonly ref = inject<DialogRef<ProjectSkill[]>>(DialogRef);
  protected readonly data = inject<SkillFormData>(DIALOG_DATA);
  private readonly api = inject(ApiService);
  protected readonly maxLength = SKILL_MAX_LENGTH;
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected name = this.data.content?.name ?? '';
  protected description = this.data.content?.description ?? '';
  protected instructions =
    this.data.content?.content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim() ?? '';

  protected valid(): boolean {
    return (
      SKILL_NAME_PATTERN.test(this.name) &&
      this.description.trim() !== '' &&
      this.instructions.trim() !== ''
    );
  }

  protected async save(): Promise<void> {
    if (this.saving() || !this.valid()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      this.ref.close(
        await this.api.writeSkill(this.data.projectId, this.name, {
          create: this.data.content === null,
          description: this.description,
          instructions: this.instructions,
        }),
      );
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
