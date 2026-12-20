import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ClaudeCliStatus } from '@factory/shared';
import {
  LucideFolder,
  LucideFolderPlus,
  LucideMonitor,
  LucideMoon,
  LucideSun,
  LucideTrash2,
} from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { ConnectionService } from '../../core/connection.service';
import { ThemeService, type ThemeMode } from '../../core/theme.service';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { UiEmptyState } from '../../ui/empty-state';
import { UiField } from '../../ui/field';
import { ToastService } from '../../ui/toast';

const THEMES: { mode: ThemeMode; label: string }[] = [
  { mode: 'dark', label: 'Dark' },
  { mode: 'light', label: 'Light' },
  { mode: 'system', label: 'System' },
];

const PERMISSION_MODES = [
  { auto: false, label: 'Ask me' },
  { auto: true, label: 'Automatic' },
];

/** `null` follows `DEFAULT_MODEL` in `apps/server/src/runs/profile.ts`: keep its label in step. */
const MODELS: { value: string | null; label: string }[] = [
  { value: null, label: 'App default (Opus)' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

@Component({
  selector: 'app-settings-page',
  imports: [
    FormsModule,
    UiButton,
    UiEmptyState,
    UiField,
    LucideFolder,
    LucideFolderPlus,
    LucideMonitor,
    LucideMoon,
    LucideSun,
    LucideTrash2,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="page-bar"><h1 class="page-title">Settings</h1></header>

    <div class="page-body settings">
      <section class="panel" aria-labelledby="roots-title">
        <div class="panel__header">
          <h2 class="panel__title" id="roots-title">Allowed root folders</h2>
          <span class="panel__count">{{ roots().length }}</span>
        </div>
        <p class="panel__body muted intro">
          Repos can only be added from inside these folders, and git only runs inside them.
        </p>
        @if (roots().length === 0) {
          <ui-empty-state
            title="No allowed roots yet"
            description="Add the folder that holds your projects, for example C:\\Users\\you\\Documents\\projects."
          >
            <svg icon lucideFolder aria-hidden="true"></svg>
          </ui-empty-state>
        } @else {
          <ul class="roots">
            @for (root of roots(); track root) {
              <li class="roots__item">
                <svg lucideFolder class="subtle" aria-hidden="true"></svg>
                <code class="truncate-start" [title]="root"
                  ><bdi>{{ root }}</bdi></code
                >
                <button
                  ui-button
                  variant="ghost"
                  size="sm"
                  icon
                  type="button"
                  class="roots__remove"
                  [attr.aria-label]="'Remove ' + root"
                  title="Remove"
                  [disabled]="busy()"
                  (click)="removeRoot(root)"
                >
                  <svg lucideTrash2 aria-hidden="true"></svg>
                </button>
              </li>
            }
          </ul>
        }
        <form class="panel__footer roots__add" (ngSubmit)="addRoot()">
          <ui-field label="Add a folder" for="root-path" [error]="rootsError()" class="grow">
            <input
              class="input input--mono"
              id="root-path"
              name="root"
              autocomplete="off"
              spellcheck="false"
              placeholder="C:\\Users\\you\\Documents\\projects"
              aria-describedby="root-path-msg"
              [attr.aria-invalid]="rootsError() ? true : null"
              [ngModel]="newRoot()"
              (ngModelChange)="newRoot.set($event); rootsError.set(null)"
            />
          </ui-field>
          <button
            ui-button
            type="submit"
            [loading]="busy()"
            [disabled]="newRoot().trim().length === 0 || busy()"
          >
            <svg lucideFolderPlus aria-hidden="true"></svg>Add folder
          </button>
        </form>
      </section>

      <section class="panel" aria-labelledby="claude-title">
        <div class="panel__header">
          <h2 class="panel__title" id="claude-title">Claude Code CLI</h2>
          @if (claude(); as c) {
            <span class="panel__actions">
              @if (!c.installed) {
                <span class="chip chip--danger">Not found</span>
              } @else if (c.loggedIn) {
                <span class="chip chip--ok">Ready</span>
              } @else {
                <span class="chip chip--warn">Not signed in</span>
              }
            </span>
          }
        </div>
        <div class="panel__body">
          @if (claude(); as c) {
            @if (!c.installed) {
              <p class="muted">
                <code>claude</code> was not found on the server's PATH. Install Claude Code, open a
                new terminal and restart the server.
              </p>
            } @else {
              <dl class="kv cli">
                <dt>Version</dt>
                <dd>{{ c.version }}</dd>
                <dt>Signed in</dt>
                <dd>{{ c.loggedIn === null ? 'unknown' : c.loggedIn ? 'yes' : 'no' }}</dd>
                <dt>Method</dt>
                <dd>{{ c.authMethod ?? '–' }}</dd>
                <dt>Plan</dt>
                <dd>{{ c.plan ?? '–' }}</dd>
                <dt>Tested with</dt>
                <dd>{{ c.testedVersion }}</dd>
              </dl>
              @if (c.version && c.testedVersion && c.version.split(' ')[0] !== c.testedVersion) {
                <p class="callout callout--warn cli-version" role="status">
                  The engine was tested with claude {{ c.testedVersion }}. Runs may misbehave if
                  this version changed its output format.
                </p>
              }
            }
          } @else {
            <div class="cli-loading" aria-hidden="true">
              <span class="skeleton"></span><span class="skeleton" style="width: 60%"></span>
            </div>
            <p class="cdk-visually-hidden" role="status">Checking the Claude Code CLI…</p>
          }
        </div>
      </section>

      <section class="panel" aria-labelledby="model-title">
        <div class="panel__header">
          <h2 class="panel__title" id="model-title">Model</h2>
        </div>
        <div class="panel__body">
          <ui-field
            label="Default model"
            for="default-model"
            hint="Applies to the next run. Changing it in the middle of an update loses the prompt cache, so that run costs more."
          >
            <select
              id="default-model"
              class="input"
              name="defaultModel"
              aria-describedby="default-model-msg"
              [disabled]="savingModel()"
              [ngModel]="selectedModel()"
              (ngModelChange)="setDefaultModel($event)"
            >
              @for (m of models(); track m.value) {
                <option [ngValue]="m.value">{{ m.label }}</option>
              }
            </select>
          </ui-field>
        </div>
      </section>

      <section class="panel" aria-labelledby="permissions-title">
        <div class="panel__header">
          <h2 class="panel__title" id="permissions-title">Agent permissions</h2>
        </div>
        <div class="panel__body permissions">
          <div class="appearance">
            <span class="muted" id="permissions-label">When the agent needs approval</span>
            <div class="segmented" role="group" aria-labelledby="permissions-label">
              @for (p of permissionModes; track p.auto) {
                <button
                  type="button"
                  class="segmented__item"
                  [attr.aria-pressed]="autoPermissions() === p.auto"
                  [disabled]="savingPermissions()"
                  (click)="setAutoPermissions(p.auto)"
                >
                  {{ p.label }}
                </button>
              }
            </div>
          </div>
          <p class="muted" role="status">
            @if (autoPermissions()) {
              Claude Code's auto mode checks each action and blocks the ones it finds risky. It may
              still ask you now and then, and it can make mistakes: use it with repos you trust.
            } @else {
              The run waits for you when the agent wants a command outside the allowed list.
            }
          </p>
          <p class="subtle">
            Applies to the next run. Pushing and merging stay with you, whatever you choose here.
          </p>
        </div>
      </section>

      <section class="panel" aria-labelledby="appearance-title">
        <div class="panel__header">
          <h2 class="panel__title" id="appearance-title">Appearance</h2>
        </div>
        <div class="panel__body appearance">
          <span class="muted" id="theme-label">Theme</span>
          <div class="segmented" role="group" aria-labelledby="theme-label">
            @for (t of themes; track t.mode) {
              <button
                type="button"
                class="segmented__item"
                [attr.aria-pressed]="theme.mode() === t.mode"
                (click)="theme.set(t.mode)"
              >
                @switch (t.mode) {
                  @case ('dark') {
                    <svg lucideMoon [size]="14" aria-hidden="true"></svg>
                  }
                  @case ('light') {
                    <svg lucideSun [size]="14" aria-hidden="true"></svg>
                  }
                  @default {
                    <svg lucideMonitor [size]="14" aria-hidden="true"></svg>
                  }
                }
                {{ t.label }}
              </button>
            }
          </div>
        </div>
      </section>
    </div>
  `,
  styles: `
    .cli-version {
      margin-top: var(--space-3);
    }
    .settings {
      max-width: 52rem;
    }
    .intro {
      padding-bottom: 0;
      font-size: var(--text-sm);
    }
    .roots {
      padding: var(--space-3) var(--space-2);
    }
    .roots__item {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      height: 2.25rem;
      padding: 0 var(--space-2);
      border-radius: var(--radius);
    }
    .roots__item:hover {
      background: var(--bg-hover);
    }
    .roots__item code {
      flex: 1;
      font-size: var(--text-xs);
    }
    .roots__remove:hover,
    .roots__remove:focus-visible {
      color: var(--danger);
      background: var(--danger-soft);
    }
    .roots__add {
      align-items: flex-start;
    }
    .roots__add .btn {
      margin-top: 1.375rem;
    }
    .grow {
      flex: 1;
    }
    .cli {
      max-width: 24rem;
    }
    .cli-loading {
      display: grid;
      gap: var(--space-3);
      max-width: 24rem;
    }
    .permissions {
      display: grid;
      gap: var(--space-3);
      font-size: var(--text-sm);
    }
    .appearance {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-3);
      align-items: center;
      justify-content: space-between;
      font-size: var(--text-sm);
    }
  `,
})
export class SettingsPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly connection = inject(ConnectionService);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  protected readonly theme = inject(ThemeService);
  protected readonly themes = THEMES;
  protected readonly permissionModes = PERMISSION_MODES;

  protected readonly roots = signal<string[]>([]);
  protected readonly newRoot = signal('');
  protected readonly rootsError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly autoPermissions = signal(false);
  protected readonly savingPermissions = signal(false);
  private readonly savedModel = signal<string | null>(null);
  /** What the select shows: the new choice while it is being saved, then the saved one. */
  protected readonly selectedModel = signal<string | null>(null);
  protected readonly savingModel = signal(false);
  /** A saved model outside the list (set through the API) is shown as it is. */
  protected readonly models = computed(() => {
    const saved = this.savedModel();
    return MODELS.some((m) => m.value === saved)
      ? MODELS
      : [...MODELS, { value: saved, label: saved }];
  });
  protected readonly claude = signal<ClaudeCliStatus | null>(null);

  ngOnInit(): void {
    const state = this.connection.state();
    if (state.kind === 'connected') {
      this.roots.set(state.me.settings.allowedRoots);
      this.autoPermissions.set(state.me.settings.autoPermissions);
      this.savedModel.set(state.me.settings.defaultModel);
      this.selectedModel.set(state.me.settings.defaultModel);
    }
    void this.api.claudeStatus().then(
      (status) => this.claude.set(status),
      () =>
        this.claude.set({
          installed: false,
          version: null,
          loggedIn: null,
          authMethod: null,
          plan: null,
          testedVersion: '',
        }),
    );
  }

  protected async addRoot(): Promise<void> {
    const root = this.newRoot().trim();
    if (await this.saveRoots([...this.roots(), root])) {
      this.newRoot.set('');
      this.toast.success('Folder allowed', root);
    }
  }

  protected async removeRoot(root: string): Promise<void> {
    const ok = await this.confirmer.confirm({
      title: 'Remove this allowed folder?',
      message:
        'Repos inside it stay registered, but the app stops reading their git status until the folder is allowed again.',
      target: root,
      confirmLabel: 'Remove folder',
      tone: 'danger',
    });
    if (!ok) return;
    if (await this.saveRoots(this.roots().filter((r) => r !== root))) {
      this.toast.success('Folder removed', root);
    } else {
      this.toast.error('Could not remove the folder', this.rootsError() ?? undefined);
      this.rootsError.set(null);
    }
  }

  protected async setAutoPermissions(autoPermissions: boolean): Promise<void> {
    if (autoPermissions === this.autoPermissions()) return;
    this.savingPermissions.set(true);
    try {
      const settings = await this.api.updateSettings({ autoPermissions });
      this.autoPermissions.set(settings.autoPermissions);
      this.connection.updateSettings(settings);
    } catch (error) {
      this.toast.error('Could not save the setting', errorMessage(error));
    } finally {
      this.savingPermissions.set(false);
    }
  }

  protected async setDefaultModel(defaultModel: string | null): Promise<void> {
    this.selectedModel.set(defaultModel);
    this.savingModel.set(true);
    try {
      const settings = await this.api.updateSettings({ defaultModel });
      this.savedModel.set(settings.defaultModel);
      this.connection.updateSettings(settings);
    } catch (error) {
      this.toast.error('Could not save the setting', errorMessage(error));
    } finally {
      this.selectedModel.set(this.savedModel());
      this.savingModel.set(false);
    }
  }

  private async saveRoots(allowedRoots: string[]): Promise<boolean> {
    this.busy.set(true);
    this.rootsError.set(null);
    try {
      const settings = await this.api.updateSettings({ allowedRoots });
      this.roots.set(settings.allowedRoots);
      this.connection.updateSettings(settings);
      return true;
    } catch (error) {
      this.rootsError.set(errorMessage(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
