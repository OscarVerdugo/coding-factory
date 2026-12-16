import { ChangeDetectionStrategy, Component, inject, type OnInit } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ConnectionService } from './core/connection.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="topbar">
      <a class="brand" routerLink="/">coding-factory</a>
      @if (connected(); as c) {
        <nav aria-label="Main">
          <a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">
            Projects
          </a>
          <a routerLink="/settings" routerLinkActive="active">Settings</a>
        </nav>
        <span class="who" role="status">
          Connected as <strong>{{ c.me.user.name }}</strong> · server {{ c.version }}
        </span>
      }
    </header>

    <main class="shell">
      @switch (connection.state().kind) {
        @case ('connecting') {
          <p class="status" role="status">Connecting to the local server…</p>
        }
        @case ('connected') {
          <router-outlet />
        }
        @case ('unauthorized') {
          <p class="status warn" role="alert">
            Not signed in. Open the link the server printed in its terminal.
          </p>
        }
        @case ('offline') {
          <p class="status error-box" role="alert">
            Server not reachable. Start it with <code>npm run dev:server</code>.
          </p>
          <button type="button" (click)="retry()">Retry</button>
        }
      }
    </main>
  `,
  styles: `
    .topbar {
      display: flex;
      align-items: center;
      gap: 1.5rem;
      padding: 0.75rem 1.5rem;
      border-bottom: 1px solid var(--border);
    }
    .brand {
      font-weight: 700;
      color: inherit;
      text-decoration: none;
    }
    nav {
      display: flex;
      gap: 1rem;
    }
    nav a {
      color: inherit;
      text-decoration: none;
      opacity: 0.75;
    }
    nav a.active {
      opacity: 1;
      font-weight: 600;
    }
    .who {
      margin-left: auto;
      font-size: 0.875rem;
      opacity: 0.8;
    }
    .shell {
      max-width: 72rem;
      margin: 1.5rem auto;
      padding: 0 1.5rem;
    }
    .status {
      padding: 0.75rem 1rem;
      border-radius: 0.5rem;
      background: var(--surface-2);
    }
    .warn {
      border-left: 4px solid var(--warn);
    }
    .error-box {
      border-left: 4px solid var(--error);
    }
  `,
})
export class App implements OnInit {
  protected readonly connection = inject(ConnectionService);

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
}
