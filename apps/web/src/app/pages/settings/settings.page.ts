import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ClaudeCliStatus } from '@factory/shared';
import { ApiService, errorMessage } from '../../core/api.service';
import { ConnectionService } from '../../core/connection.service';

@Component({
  selector: 'app-settings-page',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="page-header"><h2>Settings</h2></header>

    <section class="card">
      <h3>Allowed root folders</h3>
      <p class="hint">
        The app only opens repos inside these folders. Example:
        <code>C:\\Users\\you\\Documents\\projects</code>
      </p>
      <ul class="roots">
        @for (root of roots(); track root) {
          <li>
            <code>{{ root }}</code>
            <button type="button" class="link danger" (click)="removeRoot(root)">Remove</button>
          </li>
        } @empty {
          <li class="muted">None yet.</li>
        }
      </ul>
      <form class="row" (ngSubmit)="addRoot()">
        <label class="grow">
          Folder path
          <input name="root" [ngModel]="newRoot()" (ngModelChange)="newRoot.set($event)" />
        </label>
        <button type="submit" [disabled]="newRoot().trim().length === 0 || busy()">Add</button>
      </form>
      @if (rootsError(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      }
    </section>

    <section class="card">
      <h3>Claude Code CLI</h3>
      @if (claude(); as c) {
        @if (!c.installed) {
          <p class="error">
            <code>claude</code> was not found on the server's PATH. Install Claude Code and restart
            the server.
          </p>
        } @else {
          <dl>
            <dt>Version</dt>
            <dd>{{ c.version }}</dd>
            <dt>Signed in</dt>
            <dd>{{ c.loggedIn === null ? 'unknown' : c.loggedIn ? 'yes' : 'no' }}</dd>
            @if (c.authMethod) {
              <dt>Method</dt>
              <dd>{{ c.authMethod }}</dd>
            }
            @if (c.plan) {
              <dt>Plan</dt>
              <dd>{{ c.plan }}</dd>
            }
          </dl>
        }
      } @else {
        <p class="muted" role="status">Checking…</p>
      }
    </section>
  `,
  styles: `
    .card + .card {
      margin-top: 1rem;
    }
    .roots {
      list-style: none;
      padding: 0;
      display: grid;
      gap: 0.25rem;
    }
    .roots li {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
    }
    .row {
      display: flex;
      gap: 0.75rem;
      align-items: end;
    }
    .grow {
      flex: 1;
      display: grid;
      gap: 0.25rem;
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.25rem 1rem;
    }
    dd {
      margin: 0;
    }
  `,
})
export class SettingsPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly connection = inject(ConnectionService);

  protected readonly roots = signal<string[]>([]);
  protected readonly newRoot = signal('');
  protected readonly rootsError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly claude = signal<ClaudeCliStatus | null>(null);

  ngOnInit(): void {
    const state = this.connection.state();
    if (state.kind === 'connected') this.roots.set(state.me.settings.allowedRoots);
    void this.api.claudeStatus().then(
      (status) => this.claude.set(status),
      () =>
        this.claude.set({
          installed: false,
          version: null,
          loggedIn: null,
          authMethod: null,
          plan: null,
        }),
    );
  }

  protected async addRoot(): Promise<void> {
    await this.saveRoots([...this.roots(), this.newRoot().trim()]);
    if (this.rootsError() === null) this.newRoot.set('');
  }

  protected async removeRoot(root: string): Promise<void> {
    await this.saveRoots(this.roots().filter((r) => r !== root));
  }

  private async saveRoots(allowedRoots: string[]): Promise<void> {
    this.busy.set(true);
    this.rootsError.set(null);
    try {
      const settings = await this.api.updateSettings({ allowedRoots });
      this.roots.set(settings.allowedRoots);
      this.connection.updateSettings(settings);
    } catch (error) {
      this.rootsError.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
