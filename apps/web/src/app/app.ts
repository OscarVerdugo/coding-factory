import { ChangeDetectionStrategy, Component, inject, type OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConnectionService } from './core/connection.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="shell">
      <h1>coding-factory</h1>
      @switch (connection.state().kind) {
        @case ('connecting') {
          <p class="status" role="status">Connecting to the local server…</p>
        }
        @case ('connected') {
          @if (connected(); as c) {
            <p class="status ok" role="status">
              Connected as <strong>{{ c.me.user.name }}</strong> · server {{ c.version }}
            </p>
          }
          <router-outlet />
        }
        @case ('unauthorized') {
          <p class="status warn" role="alert">
            Not signed in. Open the link the server printed in its terminal.
          </p>
        }
        @case ('offline') {
          <p class="status error" role="alert">
            Server not reachable. Start it with <code>npm run dev:server</code>.
          </p>
          <button type="button" (click)="retry()">Retry</button>
        }
      }
    </main>
  `,
  styles: `
    .shell {
      max-width: 48rem;
      margin: 4rem auto;
      padding: 0 1.5rem;
    }
    h1 {
      font-size: 1.5rem;
      margin: 0 0 1rem;
    }
    .status {
      padding: 0.75rem 1rem;
      border-radius: 0.5rem;
      background: var(--surface-2);
    }
    .ok {
      border-left: 4px solid var(--ok);
    }
    .warn {
      border-left: 4px solid var(--warn);
    }
    .error {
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
