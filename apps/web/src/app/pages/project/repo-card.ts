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
  LucideChevronDown,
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

/** One repo in one line: its branch and what changed. Opens to its path, remote and setup command. */
@Component({
  selector: 'app-repo-card',
  imports: [
    UiButton,
    UiField,
    LucideArrowDown,
    LucideArrowUp,
    LucideChevronDown,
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
      <h3 class="repo__name truncate" [title]="repo().path">{{ repo().name }}</h3>
      @if (status(); as s) {
        <span class="repo__branch">
          <svg lucideGitBranch [size]="14" aria-hidden="true"></svg>
          <span class="mono truncate">{{ s.branch ?? 'detached HEAD' }}</span>
          @if (s.branch !== repo().baseBranch) {
            <span class="subtle repo__base">base {{ repo().baseBranch }}</span>
          }
        </span>
        @if (changes(); as text) {
          <span class="subtle repo__changes">{{ text }}</span>
        }
        @if (s.ahead > 0 || s.behind > 0) {
          <span class="repo__ab" [title]="s.ahead + ' ahead, ' + s.behind + ' behind'">
            <svg lucideArrowUp [size]="12" aria-hidden="true"></svg>{{ s.ahead }}
            <svg lucideArrowDown [size]="12" aria-hidden="true"></svg>{{ s.behind }}
            <span class="cdk-visually-hidden">ahead, behind</span>
          </span>
        }
      } @else if (statusError() === null) {
        <span class="skeleton repo__wait" aria-hidden="true"></span>
        <span class="cdk-visually-hidden" role="status">Reading git status…</span>
      }
      <span class="repo__space"></span>
      @if (state(); as s) {
        <span class="chip" [class]="'chip chip--' + s.tone">{{ s.label }}</span>
      }
      <button
        ui-button
        variant="ghost"
        size="sm"
        icon
        type="button"
        class="repo__toggle"
        [attr.aria-expanded]="open()"
        [attr.aria-label]="'Details of ' + repo().name"
        title="Details and setup command"
        (click)="open.set(!open())"
      >
        <svg lucideChevronDown [class.flip]="open()" aria-hidden="true"></svg>
      </button>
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
    @if (statusError(); as message) {
      <p class="callout callout--danger" role="alert">
        <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
      </p>
    }
    @if (open()) {
      <div class="repo__details">
        <dl class="kv">
          <dt>Path</dt>
          <dd [title]="repo().path">{{ repo().path }}</dd>
          <dt>Base branch</dt>
          <dd>{{ repo().baseBranch }}</dd>
          <dt>Remote</dt>
          <dd>{{ status()?.upstream ?? 'no upstream' }}</dd>
        </dl>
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
      </div>
    }
  `,
  host: { class: 'repo' },
  styles: `
    :host {
      display: grid;
      gap: var(--space-2);
      padding: var(--space-2) var(--space-4);
    }
    :host + :host {
      border-top: 1px solid var(--border);
    }
    .repo__head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-1) var(--space-3);
      min-width: 0;
      min-height: 1.75rem;
    }
    .repo__icon {
      flex: none;
      color: var(--text-muted);
    }
    .repo__name {
      max-width: 16rem;
      font-size: var(--text-sm);
    }
    .repo__space {
      flex: 1;
    }
    .repo__wait {
      width: 8rem;
    }
    .repo__remove:hover,
    .repo__remove:focus-visible {
      color: var(--danger);
      background: var(--danger-soft);
    }
    .repo__branch {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      min-width: 0;
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .repo__branch .mono {
      max-width: 22rem;
      color: var(--text);
    }
    .repo__base {
      flex: none;
    }
    .repo__changes {
      font-size: var(--text-xs);
    }
    .repo__ab {
      display: inline-flex;
      align-items: center;
      gap: 0.125rem;
      flex: none;
      font-family: var(--font-mono);
      font-size: var(--text-xs);
    }
    .repo__toggle svg {
      transition: transform var(--dur-fast) ease;
    }
    .flip {
      transform: rotate(180deg);
    }
    .repo__details {
      display: grid;
      gap: var(--space-2);
      max-width: 44rem;
      padding: var(--space-1) 0 var(--space-3);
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

  protected readonly open = signal(false);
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

  /** What is not zero: `1 staged, 3 modified`. Empty for a clean repo. */
  protected readonly changes = computed(() => {
    const s = this.status();
    if (!s) return '';
    return [
      [s.staged, 'staged'],
      [s.unstaged, 'modified'],
      [s.untracked, 'untracked'],
      [s.conflicted, 'in conflict'],
    ]
      .filter(([count]) => count !== 0)
      .map(([count, label]) => `${count} ${label}`)
      .join(', ');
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
