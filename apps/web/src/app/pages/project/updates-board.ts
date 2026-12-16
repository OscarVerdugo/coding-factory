import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Update } from '@factory/shared';
import { LucideGitBranch } from '@lucide/angular';
import { LANES, RISK_LABEL, STATE_INFO, chipClass } from '../../shared/update-state';

/** One column per lifecycle stage; each card links to its update. */
@Component({
  selector: 'app-updates-board',
  imports: [RouterLink, LucideGitBranch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="board" role="list" aria-label="Updates by stage">
      @for (lane of lanes(); track lane.id) {
        <section
          class="lane"
          role="listitem"
          [class.lane--empty]="lane.items.length === 0"
          [attr.aria-labelledby]="'lane-' + lane.id"
        >
          <header class="lane__header">
            <h3 class="lane__title" [id]="'lane-' + lane.id">{{ lane.label }}</h3>
            <span class="lane__count">{{ lane.items.length }}</span>
          </header>
          <ul class="lane__items">
            @for (u of lane.items; track u.id) {
              <li>
                <a class="card" [routerLink]="['/updates', u.id]">
                  <span class="card__top">
                    <span class="key">{{ u.key }}</span>
                    @if (lane.states.length > 1) {
                      <span [class]="chip(u)">{{ stateLabel(u) }}</span>
                    }
                    @if (u.risk; as risk) {
                      <span class="card__risk" [class.card__risk--high]="risk === 'high'">
                        {{ riskLabel[risk] }} risk
                      </span>
                    }
                  </span>
                  <span class="card__title">{{ u.title }}</span>
                  <span class="card__meta">
                    <svg lucideGitBranch [size]="12" aria-hidden="true"></svg>
                    <span class="mono truncate">{{ u.repoName }}</span>
                  </span>
                </a>
              </li>
            }
          </ul>
        </section>
      }
    </div>
    @if (discarded().length > 0) {
      <div class="discarded">
        <button
          type="button"
          class="discarded__toggle"
          [attr.aria-expanded]="showDiscarded()"
          (click)="showDiscarded.set(!showDiscarded())"
        >
          {{ showDiscarded() ? 'Hide' : 'Show' }} discarded ({{ discarded().length }})
        </button>
        @if (showDiscarded()) {
          <ul class="discarded__list">
            @for (u of discarded(); track u.id) {
              <li>
                <a [routerLink]="['/updates', u.id]">
                  <span class="key">{{ u.key }}</span>
                  <span class="muted">{{ u.title }}</span>
                </a>
              </li>
            }
          </ul>
        }
      </div>
    }
  `,
  styles: `
    /* Lanes with cards share the width; empty lanes keep only their label. */
    .board {
      display: flex;
      overflow-x: auto;
    }
    .lane {
      display: grid;
      grid-template-rows: auto 1fr;
      flex: 1 1 12rem;
      min-width: 12rem;
      min-height: 12rem;
      border-right: 1px solid var(--border);
    }
    .lane--empty {
      flex: 0 0 auto;
      min-width: 6.5rem;
    }
    .lane:last-child {
      border-right: none;
    }
    .lane__header {
      display: flex;
      align-items: baseline;
      gap: var(--space-2);
      padding: var(--space-3) var(--space-3) var(--space-2);
    }
    .lane__title {
      font-family: var(--font-mono);
      font-size: var(--text-2xs);
      font-weight: 500;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--text-muted);
    }
    .lane__count {
      font-family: var(--font-mono);
      font-size: var(--text-2xs);
      color: var(--text-subtle);
      font-variant-numeric: tabular-nums;
    }
    .lane__items {
      display: grid;
      align-content: start;
      gap: var(--space-2);
      padding: 0 var(--space-2) var(--space-3);
      list-style: none;
    }
    .card {
      display: grid;
      gap: var(--space-1);
      padding: var(--space-2) var(--space-3) var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--bg-elevated);
      color: inherit;
      text-decoration: none;
      transition:
        border-color var(--dur-fast) ease,
        background var(--dur-fast) ease;
    }
    .card:hover {
      border-color: var(--border-strong);
      background: var(--bg-hover);
    }
    .card__top {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-height: 1.375rem;
    }
    .card__risk {
      margin-left: auto;
      font-size: var(--text-2xs);
      color: var(--text-subtle);
    }
    .card__risk--high {
      color: var(--danger);
    }
    .card__title {
      font-size: var(--text-sm);
      font-weight: 500;
      line-height: 1.4;
      text-wrap: pretty;
      overflow-wrap: anywhere;
    }
    .card__meta {
      display: flex;
      align-items: center;
      gap: var(--space-1);
      min-width: 0;
      font-size: var(--text-2xs);
      color: var(--text-subtle);
    }
    .discarded {
      padding: var(--space-2) var(--space-4) var(--space-3);
      border-top: 1px solid var(--border);
    }
    .discarded__toggle {
      padding: 0;
      border: none;
      background: none;
      color: var(--text-muted);
      font-size: var(--text-xs);
      cursor: pointer;
    }
    .discarded__toggle:hover {
      color: var(--text);
    }
    .discarded__list {
      display: grid;
      gap: var(--space-1);
      margin-top: var(--space-2);
      list-style: none;
    }
    .discarded__list a {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--text-sm);
      color: inherit;
      text-decoration: none;
    }
    .discarded__list a:hover .muted {
      color: var(--text);
    }
  `,
})
export class UpdatesBoard {
  readonly updates = input.required<Update[]>();
  protected readonly riskLabel = RISK_LABEL;
  protected readonly showDiscarded = signal(false);

  protected readonly lanes = computed(() =>
    LANES.map((lane) => ({
      ...lane,
      items: this.updates().filter((u) => lane.states.includes(u.state)),
    })),
  );
  protected readonly discarded = computed(() =>
    this.updates().filter((u) => u.state === 'discarded'),
  );

  protected chip(u: Update): string {
    return chipClass(STATE_INFO[u.state].tone);
  }

  protected stateLabel(u: Update): string {
    return STATE_INFO[u.state].label;
  }
}
