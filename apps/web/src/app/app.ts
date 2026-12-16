import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LucideFactory, LucideLock, LucideServerOff } from '@lucide/angular';
import { ConnectionService } from './core/connection.service';
import { ProjectsStore } from './core/projects.store';
import { ThemeService } from './core/theme.service';
import { Sidebar } from './layout/sidebar';
import { UiButton } from './ui/button';
import { UiToastHost } from './ui/toast';

export const SIDEBAR_STORAGE_KEY = 'factory.sidebar-collapsed';

/** Below this width the sidebar always shows icons only. */
const NARROW_QUERY = '(max-width: 60rem)';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    Sidebar,
    UiButton,
    UiToastHost,
    LucideFactory,
    LucideLock,
    LucideServerOff,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (connection.state().kind) {
      @case ('connected') {
        @if (connected(); as c) {
          <div class="shell" [class.shell--collapsed]="sidebarCollapsed()">
            <app-sidebar
              [collapsed]="sidebarCollapsed()"
              [user]="c.me.user.name"
              [version]="c.version"
              (toggleCollapsed)="toggleSidebar()"
            />
            <main class="shell__main" id="main"><router-outlet /></main>
          </div>
        }
      }
      @default {
        <main class="gate">
          <div class="gate__card">
            <span class="gate__mark" aria-hidden="true"><svg lucideFactory></svg></span>
            @switch (connection.state().kind) {
              @case ('connecting') {
                <h1 class="gate__title">coding-factory</h1>
                <p class="gate__text" role="status">Connecting to the local server…</p>
                <span class="skeleton gate__bar" aria-hidden="true"></span>
              }
              @case ('unauthorized') {
                <h1 class="gate__title">
                  <svg lucideLock [size]="18" aria-hidden="true"></svg> Not signed in
                </h1>
                <p class="gate__text" role="alert">
                  Open the link the server printed in its terminal. It looks like
                  <code>http://127.0.0.1:4317/?token=…</code>
                </p>
              }
              @case ('offline') {
                <h1 class="gate__title">
                  <svg lucideServerOff [size]="18" aria-hidden="true"></svg> Server not reachable
                </h1>
                <p class="gate__text" role="alert">
                  Start it with <code>npm run dev:server</code>, then retry.
                </p>
                <button ui-button variant="primary" type="button" (click)="retry()">Retry</button>
              }
            }
          </div>
        </main>
      }
    }
    <ui-toast-host />
  `,
  styles: `
    .gate {
      display: grid;
      place-items: center;
      min-height: 100vh;
      padding: var(--space-6);
    }
    .gate__card {
      display: grid;
      justify-items: start;
      gap: var(--space-3);
      width: min(26rem, 100%);
      padding: var(--space-8);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      background: var(--bg-panel);
    }
    .gate__mark {
      display: grid;
      place-items: center;
      width: 2.25rem;
      height: 2.25rem;
      margin-bottom: var(--space-2);
      border-radius: var(--radius);
      background: var(--accent);
      color: var(--text-on-accent);
    }
    .gate__title {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--text-xl);
    }
    .gate__text {
      color: var(--text-muted);
      font-size: var(--text-sm);
    }
    .gate__bar {
      width: 100%;
      height: 0.375rem;
      margin-top: var(--space-2);
    }
  `,
})
export class App implements OnInit {
  protected readonly connection = inject(ConnectionService);
  private readonly store = inject(ProjectsStore);
  protected readonly collapsed = signal(readCollapsed());
  private readonly narrow = signal(false);
  protected readonly sidebarCollapsed = computed(() => this.collapsed() || this.narrow());

  constructor() {
    inject(ThemeService);
    const media = typeof matchMedia === 'function' ? matchMedia(NARROW_QUERY) : null;
    if (media) {
      this.narrow.set(media.matches);
      const onChange = (event: MediaQueryListEvent) => this.narrow.set(event.matches);
      media.addEventListener('change', onChange);
      inject(DestroyRef).onDestroy(() => media.removeEventListener('change', onChange));
    }
    // Load the sidebar's project list once the session is ready.
    effect(() => {
      if (this.connection.state().kind === 'connected') void this.store.refresh();
    });
  }

  protected connected() {
    const state = this.connection.state();
    return state.kind === 'connected' ? state : null;
  }

  ngOnInit(): void {
    void this.connection.connect();
  }

  protected retry(): void {
    void this.connection.connect();
  }

  protected toggleSidebar(): void {
    this.collapsed.set(!this.sidebarCollapsed());
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(this.collapsed()));
    } catch {
      // Not persisted; fine for this tab.
    }
  }
}

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}
