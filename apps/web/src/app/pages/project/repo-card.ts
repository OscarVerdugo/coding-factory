import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { Repo, RepoStatus } from '@factory/shared';
import {
  LucideArrowDown,
  LucideArrowUp,
  LucideCircleAlert,
  LucideFolderGit2,
  LucideGitBranch,
  LucidePencil,
  LucideTrash2,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { UiButton } from '../../ui/button';
import { UiField } from '../../ui/field';
import { ToastService } from '../../ui/toast';

type RepoState = { label: string; tone: 'ok' | 'warn' | 'danger' };

/** One repo tile: where it lives, which branch it is on, what changed and its setup command. */
@Component({
  selector: 'app-repo-card',
  imports: [
    UiButton,
    UiField,
    LucideArrowDown,
    LucideArrowUp,
    LucideCircleAlert,
    LucideFolderGit2,
    LucideGitBranch,
    LucidePencil,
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

    @if (editing()) {
      <form class="setup" (submit)="saveSetup($event)">
        <ui-field
          label="Setup command"
          [for]="setupId()"
          hint="Runs in each new worktree before the agent, for example npm ci. Only use it with repos you trust: npm ci also runs the repo's install scripts. Leave it empty for none."
          [error]="setupError()"
        >
          <input
            #setupInput
            class="input mono"
            [id]="setupId()"
            [attr.aria-describedby]="setupId() + '-msg'"
            [attr.aria-invalid]="setupError() !== null || null"
            autocomplete="off"
            spellcheck="false"
            [value]="repo().setupCommand ?? ''"
            (input)="setupError.set(null)"
            (keydown.escape)="closeSetup()"
          />
        </ui-field>
        <div class="setup__actions">
          <button
            ui-button
            variant="ghost"
            size="sm"
            type="button"
            [disabled]="saving()"
            (click)="closeSetup()"
          >
            Cancel
          </button>
          <button ui-button size="sm" type="submit" [loading]="saving()">Save</button>
        </div>
      </form>
    } @else {
      <div class="setup setup--view">
        <span class="setup__label">Setup</span>
        @if (repo().setupCommand; as command) {
          <span class="mono setup__command">{{ command }}</span>
        } @else {
          <span class="subtle setup__command">none</span>
        }
        <button
          ui-button
          variant="ghost"
          size="sm"
          icon
          type="button"
          class="setup__edit"
          [attr.aria-label]="'Edit the setup command of ' + repo().name"
          title="Edit setup command"
          (click)="editSetup()"
        >
          <svg lucidePencil [size]="14" aria-hidden="true"></svg>
        </button>
      </div>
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
    .setup {
      display: grid;
      gap: var(--space-2);
      min-width: 0;
      margin-top: var(--space-1);
      padding-top: var(--space-2);
      border-top: 1px solid var(--border);
      font-size: var(--text-sm);
    }
    .setup--view {
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: center;
    }
    .setup__label {
      color: var(--text-muted);
    }
    .setup__command {
      text-align: right;
      font-size: var(--text-xs);
      overflow-wrap: anywhere;
    }
    .setup__edit {
      margin-right: calc(var(--space-2) * -1);
    }
    .setup__actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-2);
    }
  `,
})
export class RepoCard {
  readonly repo = input.required<Repo>();
  readonly status = input<RepoStatus | null>(null);
  readonly statusError = input<string | null>(null);
  readonly remove = output<void>();
  /** The repo as the server saved it. */
  readonly updated = output<Repo>();

  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly setupInput = viewChild<ElementRef<HTMLInputElement>>('setupInput');

  protected readonly editing = signal(false);
  protected readonly saving = signal(false);
  protected readonly setupError = signal<string | null>(null);
  protected readonly setupId = computed(() => `setup-${this.repo().id}`);

  protected readonly state = computed<RepoState | null>(() => {
    const s = this.status();
    if (!s) return null;
    if (s.conflicted > 0) return { label: 'Conflicts', tone: 'danger' };
    if (s.clean) return { label: 'Clean', tone: 'ok' };
    return { label: 'Changes', tone: 'warn' };
  });

  protected editSetup(): void {
    this.setupError.set(null);
    this.editing.set(true);
    setTimeout(() => this.setupInput()?.nativeElement.select());
  }

  protected closeSetup(): void {
    if (this.saving()) return;
    this.editing.set(false);
    // Keep the keyboard where it was: the form that had the focus is gone.
    setTimeout(() =>
      this.host.nativeElement.querySelector<HTMLButtonElement>('.setup__edit')?.focus(),
    );
  }

  protected async saveSetup(event: Event): Promise<void> {
    event.preventDefault();
    const input = this.setupInput()?.nativeElement;
    if (!input || this.saving()) return;
    this.saving.set(true);
    this.setupError.set(null);
    try {
      const repo = await this.api.updateRepo(this.repo().id, {
        setupCommand: input.value.trim() === '' ? null : input.value,
      });
      this.updated.emit(repo);
      this.saving.set(false);
      this.closeSetup();
      this.toast.success(
        repo.setupCommand !== null ? 'Setup command saved' : 'Setup command cleared',
        repo.setupCommand !== null ? `${repo.name} · ${repo.setupCommand}` : repo.name,
      );
    } catch (error) {
      this.setupError.set(errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
