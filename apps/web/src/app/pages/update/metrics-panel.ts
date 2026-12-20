import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { MissingReason, RunTotals, Update, UpdateMetrics } from '@factory/shared';
import { LucideTriangleAlert } from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { LiveService } from '../../core/live.service';
import { UiButton } from '../../ui/button';
import { UiEmptyState } from '../../ui/empty-state';
import { RUN_KIND_LABEL, formatCost, formatLongDuration, isActive } from './run-view';

/** One line of the run table, as text. */
interface Row {
  label: string;
  runs: number;
  cost: string | null;
  turns: string | null;
  time: string | null;
  newTokens: string;
  limit: string;
  missing: string;
}

/**
 * The Metrics tab (design-v0.1 §9): what the factory's logs say about one update. A figure
 * the logs do not have shows the reason, never a 0.
 */
@Component({
  selector: 'app-metrics-panel',
  imports: [UiButton, UiEmptyState, LucideTriangleAlert],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel" aria-labelledby="metrics-title">
      <div class="panel__header">
        <h2 class="panel__title" id="metrics-title">Metrics</h2>
      </div>

      @if (error(); as message) {
        <div class="panel__body metrics__error">
          <p class="callout callout--danger" role="alert">
            <svg lucideTriangleAlert aria-hidden="true"></svg>
            <span>Could not load the metrics: {{ message }}</span>
          </p>
          <button ui-button size="sm" type="button" (click)="reload()">Retry</button>
        </div>
      } @else if (metrics(); as m) {
        @if (m.runs.active) {
          <p class="metrics__note muted" role="status">
            A run is in progress. These are the figures so far.
          </p>
        }
        <dl class="figures">
          @for (figure of figures(); track figure.label) {
            <div>
              <dt>{{ figure.label }}</dt>
              <dd [class.missing]="figure.value === null">{{ figure.value ?? figure.missing }}</dd>
              <dd class="figures__hint">{{ figure.hint }}</dd>
            </div>
          }
        </dl>

        @if (m.runs.total.incomplete > 0) {
          <p class="callout callout--warn metrics__incomplete">
            <svg lucideTriangleAlert aria-hidden="true"></svg>
            <span>{{ incompleteNote() }}</span>
          </p>
        }

        @if (m.runs.kinds.length === 0) {
          <ui-empty-state class="metrics__runs" compact title="No agent runs" />
        } @else {
          <div
            class="metrics__runs metrics__scroll"
            role="region"
            aria-label="Runs by kind"
            tabindex="0"
          >
            <table class="table">
              <thead>
                <tr>
                  <th scope="col">Run</th>
                  <th scope="col" class="num">Runs</th>
                  <th scope="col" class="num">Cost</th>
                  <th
                    scope="col"
                    class="num"
                    title="Tokens sent for the first time: input and cache writes"
                  >
                    New tokens
                  </th>
                  <th
                    scope="col"
                    class="num"
                    title="Points of the 5-hour plan limit that went by during the runs"
                  >
                    5 h limit
                  </th>
                  <th scope="col" class="num">Turns</th>
                  <th scope="col" class="num">Agent time</th>
                </tr>
              </thead>
              <tbody>
                @for (row of rows(); track row.label; let last = $last) {
                  <tr [class.total]="last">
                    <th scope="row">{{ row.label }}</th>
                    <td class="num">{{ row.runs }}</td>
                    <td class="num" [class.missing]="row.cost === null">
                      @if (row.cost !== null) {
                        <span
                          title="Estimate at list prices from the CLI; not a bill under a subscription"
                          >{{ row.cost }} est.</span
                        >
                      } @else {
                        {{ row.missing }}
                      }
                    </td>
                    <td class="num" [class.missing]="row.newTokens === notRecorded">
                      {{ row.newTokens }}
                    </td>
                    <td class="num" [class.missing]="row.limit === notRecorded">
                      {{ row.limit }}
                    </td>
                    <td class="num" [class.missing]="row.turns === null">
                      {{ row.turns ?? row.missing }}
                    </td>
                    <td class="num" [class.missing]="row.time === null">
                      {{ row.time ?? row.missing }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
        <p class="metrics__note metrics__note--end subtle">
          Costs are estimates at list prices, not a bill. The 5 h limit counts everything that used
          your plan during the runs, in whole points.
        </p>
      } @else {
        <div class="panel__body" aria-busy="true">
          <span class="skeleton"></span>
          <span class="skeleton"></span>
          <p class="cdk-visually-hidden" role="status">Loading metrics…</p>
        </div>
      }
    </section>
  `,
  styles: `
    .metrics__error {
      display: grid;
      justify-items: start;
      gap: var(--space-3);
    }
    .metrics__note {
      padding: var(--space-3) var(--space-4);
      border-bottom: 1px solid var(--border);
      font-size: var(--text-xs);
    }
    .metrics__note--end {
      border-top: 1px solid var(--border);
      border-bottom: none;
    }
    .metrics__incomplete {
      margin: 0 var(--space-4) var(--space-4);
    }
    .figures {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr));
      gap: var(--space-4) var(--space-6);
      padding: var(--space-4);
    }
    .figures > div {
      display: grid;
      align-content: start;
      gap: var(--space-1);
      min-width: 0;
    }
    .figures dt {
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .figures dd {
      font-family: var(--font-mono);
      font-size: var(--text-md);
    }
    .figures .figures__hint {
      font-family: var(--font-sans);
      font-size: var(--text-xs);
      color: var(--text-subtle);
    }
    .figures .missing,
    .table .missing {
      font-family: var(--font-sans);
      color: var(--text-subtle);
    }
    .metrics__runs {
      border-top: 1px solid var(--border);
    }
    .metrics__scroll {
      overflow-x: auto;
    }
    .metrics__scroll:focus-visible {
      /* The panel clips what is outside it, the focus ring included. */
      outline: none;
      box-shadow: inset 0 0 0 2px var(--accent-text);
    }
    .table .num {
      white-space: nowrap;
    }
    /* Row names are content, not column labels. */
    .table tbody th {
      height: 2.75rem;
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      font-weight: 400;
      letter-spacing: normal;
      text-transform: none;
      color: var(--text);
    }
    .table tbody tr:last-child th {
      border-bottom: 0;
    }
    .table tbody .total > * {
      font-weight: 600;
    }
  `,
})
export class MetricsPanel {
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveService);

  readonly update = input.required<Update>();

  protected readonly notRecorded = 'Not recorded';
  protected readonly metrics = signal<UpdateMetrics | null>(null);
  protected readonly error = signal<string | null>(null);

  protected readonly figures = computed(() => {
    const m = this.metrics();
    if (m === null) return [];
    const { totalTime, runs, qa } = m;
    return [
      {
        label: 'Total time',
        hint: 'From the start of the spec to the merge',
        value: totalTime.ms === null ? null : formatLongDuration(totalTime.ms),
        missing: this.missingText(totalTime.missing),
      },
      {
        label: 'Agent time',
        hint: 'Includes waiting for your answers',
        value: runs.total.agentMs === null ? null : formatLongDuration(runs.total.agentMs),
        missing: this.missingText(runs.total.missing),
      },
      {
        label: 'Fix runs',
        hint: 'Requested changes and QA failures',
        value: String(runs.fixes),
        missing: '',
      },
      {
        label: 'QA now',
        hint: 'Checks of the current checklist',
        value: this.qaNow(qa),
        missing: this.missingText(qa.nowMissing),
      },
      {
        label: 'Failed at least once',
        hint: 'QA checks, replaced checklists included',
        value: qa.failedOnce === null ? null : String(qa.failedOnce),
        missing: this.missingText(qa.failedOnceMissing),
      },
      {
        label: 'Skills used',
        hint: 'Loaded by the agent, and how many times',
        value: m.skills.map((s) => (s.uses > 1 ? `${s.name} ×${s.uses}` : s.name)).join(', '),
        missing: '',
      },
    ].map((figure) => (figure.value === '' ? { ...figure, value: 'None' } : figure));
  });

  protected readonly rows = computed((): Row[] => {
    const runs = this.metrics()?.runs;
    if (!runs) return [];
    return [
      ...runs.kinds.map((kind) => this.row(RUN_KIND_LABEL[kind.kind], kind)),
      this.row('Total', runs.total),
    ];
  });

  protected readonly incompleteNote = computed(() => {
    const n = this.metrics()?.runs.total.incomplete ?? 0;
    return n === 1
      ? '1 run was cut off or stopped. Its time, cost and turns may be missing from the totals.'
      : `${n} runs were cut off or stopped. Their time, cost and turns may be missing from the totals.`;
  });

  private loadSeq = 0;
  private unsubscribe: (() => void) | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.unsubscribe?.());

    // The router reuses the page when only the id changes; other changes keep the figures.
    const id = computed(() => this.update().id);
    effect(() => {
      const topic = `update:${id()}` as const;
      untracked(() => {
        this.metrics.set(null);
        this.unsubscribe?.();
        this.unsubscribe = this.live.subscribe(topic, {
          onMessage: (m) => {
            if (m.type === 'run.changed' && !isActive(m.run.status)) void this.reload();
          },
          onReconnect: () => void this.reload(),
        });
        void this.reload();
      });
    });
  }

  protected async reload(): Promise<void> {
    // Only the newest request counts: an older one may be for the previous update.
    const seq = ++this.loadSeq;
    this.error.set(null);
    try {
      const metrics = await this.api.getMetrics(this.update().id);
      if (seq === this.loadSeq) this.metrics.set(metrics);
    } catch (error) {
      if (seq === this.loadSeq) this.error.set(errorMessage(error));
    }
  }

  private row(label: string, totals: RunTotals): Row {
    return {
      label,
      runs: totals.runs,
      cost: totals.costUsdEstimate === null ? null : formatCost(totals.costUsdEstimate),
      turns: totals.numTurns === null ? null : String(totals.numTurns),
      time: totals.agentMs === null ? null : formatLongDuration(totals.agentMs),
      newTokens:
        totals.newTokens === null ? this.notRecorded : totals.newTokens.toLocaleString('en-US'),
      limit:
        totals.limitPoints === null
          ? this.notRecorded
          : `${totals.limitPoints} ${totals.limitPoints === 1 ? 'pt' : 'pts'}`,
      missing: this.missingText(totals.missing),
    };
  }

  private qaNow({ now, finishedWithoutChecks }: UpdateMetrics['qa']): string | null {
    if (now === null) return null;
    if (finishedWithoutChecks) return 'No checks';
    const pending = now.pending > 0 ? `, ${now.pending} pending` : '';
    return `${now.passed} passed, ${now.failed} failed${pending}`;
  }

  private missingText(reason: MissingReason | null): string {
    // "Yet" promises something that a finished update will not do.
    const state = this.update().state;
    const yet = state === 'discarded' || state === 'merged' ? '' : ' yet';
    switch (reason) {
      case 'not_merged':
        return `Not merged${yet}`;
      case 'not_reached':
        return `Not reached${yet}`;
      default:
        return 'Not recorded';
    }
  }
}
