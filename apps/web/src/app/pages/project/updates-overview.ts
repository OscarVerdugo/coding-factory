import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { UpdateListItem } from '@factory/shared';
import { LucideCheck, LucidePlus } from '@lucide/angular';
import { RISK_LABEL, STAGES, STATE_INFO, chipClass, nextStep } from '../../shared/update-state';
import { UiButton } from '../../ui/button';
import { formatCost } from '../update/run-view';

/** How many merged updates are shown before "Show all". */
export const DONE_VISIBLE = 5;

/** Newest change first. `updatedAt` has whole seconds, so the newer update wins a tie. */
const byChange = (a: UpdateListItem, b: UpdateListItem): number =>
  b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id;

/** The update in hand with its next action, what waits, and what is done. */
@Component({
  selector: 'app-updates-overview',
  imports: [DatePipe, RouterLink, UiButton, LucideCheck, LucidePlus],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel" aria-labelledby="now-title">
      <div class="panel__header"><h2 class="panel__title" id="now-title">Now</h2></div>
      @if (now(); as u) {
        <div class="now">
          <div class="now__main">
            <p class="now__meta">
              <span class="key">{{ u.key }}</span>
              <span [class]="chip(u)">{{ stateLabel(u) }}</span>
              @if (u.risk; as risk) {
                <span class="subtle" [class.high]="risk === 'high'"
                  >{{ riskLabel[risk] }} risk</span
                >
              }
              @if (manyRepos()) {
                <span class="mono subtle">{{ u.repoName }}</span>
              }
              @if (u.costUsdEstimate !== null) {
                <span class="mono subtle" title="Estimated cost so far">{{
                  cost(u.costUsdEstimate)
                }}</span>
              }
            </p>
            <h3 class="now__title">
              <a [routerLink]="['/updates', u.id]">{{ u.title }}</a>
            </h3>
            <ol class="steps" aria-label="Progress">
              @for (stage of stages; track stage; let i = $index) {
                <li
                  class="step"
                  [class.step--done]="i < step(u).stage"
                  [class.step--now]="i === step(u).stage"
                  [attr.aria-current]="i === step(u).stage ? 'step' : null"
                >
                  @if (i < step(u).stage) {
                    <svg lucideCheck [size]="12" aria-hidden="true"></svg>
                  }
                  {{ stage }}
                  @if (i < step(u).stage) {
                    <span class="cdk-visually-hidden">done</span>
                  }
                </li>
              }
            </ol>
          </div>
          <a ui-button variant="primary" class="now__action" [routerLink]="['/updates', u.id]">{{
            step(u).action
          }}</a>
        </div>
      } @else {
        <div class="now now--empty">
          <p class="muted">No update in progress.</p>
          @if (next()[0]; as first) {
            <a ui-button variant="primary" [routerLink]="['/updates', first.id]"
              >Start {{ first.key }}</a
            >
          } @else {
            <button
              ui-button
              variant="primary"
              type="button"
              [disabled]="!canCreate()"
              (click)="create.emit()"
            >
              New update
            </button>
          }
        </div>
      }
    </section>

    <section class="panel" aria-labelledby="next-title">
      <div class="panel__header">
        <h2 class="panel__title" id="next-title">Next</h2>
        <span class="panel__count">{{ next().length }}</span>
        <!-- With nothing open, the main button above does this. -->
        @if (now() || next().length > 0) {
          <div class="panel__actions">
            <button
              ui-button
              size="sm"
              type="button"
              [disabled]="!canCreate()"
              [title]="canCreate() ? '' : 'Add a repo first'"
              (click)="create.emit()"
            >
              <svg lucidePlus aria-hidden="true"></svg>New update
            </button>
          </div>
        }
      </div>
      @if (next().length === 0) {
        <p class="none muted">
          {{
            canCreate()
              ? 'No ideas waiting. Write one, or ask the agent in the Chat tab.'
              : 'Add a repo to start.'
          }}
        </p>
      } @else {
        <ul class="rows">
          @for (u of next(); track u.id) {
            <li>
              <a class="row" [routerLink]="['/updates', u.id]">
                <span class="key">{{ u.key }}</span>
                <span class="row__title truncate">{{ u.title }}</span>
                @if (manyRepos()) {
                  <span class="mono subtle row__extra">{{ u.repoName }}</span>
                }
                <span [class]="chip(u)">{{ stateLabel(u) }}</span>
              </a>
            </li>
          }
        </ul>
      }
    </section>

    @if (merged().length > 0 || discarded().length > 0) {
      <section class="panel" aria-labelledby="done-title">
        <div class="panel__header">
          <h2 class="panel__title" id="done-title">Done</h2>
          <span class="panel__count">{{ merged().length }}</span>
        </div>
        @if (merged().length > 0) {
          <ul class="rows" id="done-rows">
            @for (u of doneShown(); track u.id) {
              <li>
                <a class="row" [routerLink]="['/updates', u.id]">
                  <span class="key">{{ u.key }}</span>
                  <span class="row__title truncate">{{ u.title }}</span>
                  <span class="mono subtle" title="Estimated cost">{{
                    u.costUsdEstimate === null ? 'cost not recorded' : cost(u.costUsdEstimate)
                  }}</span>
                  <span class="mono subtle row__date">{{
                    u.mergedAt === null ? 'date not recorded' : (u.mergedAt | date: 'MMM d')
                  }}</span>
                </a>
              </li>
            }
          </ul>
        }
        @if (merged().length > visible || discarded().length > 0) {
          <div class="more">
            @if (merged().length > visible) {
              <button
                ui-button
                variant="ghost"
                size="sm"
                type="button"
                aria-controls="done-rows"
                [attr.aria-expanded]="showAll()"
                (click)="showAll.set(!showAll())"
              >
                {{ showAll() ? 'Show fewer' : 'Show all (' + merged().length + ')' }}
              </button>
            }
            @if (discarded().length > 0) {
              <button
                ui-button
                variant="ghost"
                size="sm"
                type="button"
                [attr.aria-expanded]="showDiscarded()"
                (click)="showDiscarded.set(!showDiscarded())"
              >
                {{ showDiscarded() ? 'Hide' : 'Show' }} discarded ({{ discarded().length }})
              </button>
            }
          </div>
        }
        @if (showDiscarded()) {
          <ul class="rows rows--after">
            @for (u of discarded(); track u.id) {
              <li>
                <a class="row" [routerLink]="['/updates', u.id]">
                  <span class="key">{{ u.key }}</span>
                  <span class="row__title truncate muted">{{ u.title }}</span>
                  <span class="chip">Discarded</span>
                </a>
              </li>
            }
          </ul>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-4);
    }
    .now {
      display: flex;
      align-items: center;
      gap: var(--space-6);
      padding: var(--space-5) var(--space-4);
    }
    .now--empty {
      justify-content: space-between;
      padding: var(--space-4);
    }
    .now__main {
      display: grid;
      gap: var(--space-2);
      flex: 1;
      min-width: 0;
    }
    .now__meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-3);
      font-size: var(--text-xs);
    }
    .now__title {
      font-size: var(--text-lg);
      overflow-wrap: anywhere;
    }
    .now__title a {
      color: inherit;
    }
    .now__action {
      flex: none;
    }
    .high {
      color: var(--warn);
    }
    .steps {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-1) var(--space-4);
      margin: var(--space-1) 0 0;
      padding: 0;
      list-style: none;
      font-size: var(--text-xs);
      color: var(--text-subtle);
    }
    .step {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      padding-bottom: var(--space-1);
      border-bottom: 2px solid transparent;
    }
    .step--done {
      color: var(--text-muted);
    }
    .step--done svg {
      color: var(--ok);
    }
    .step--now {
      border-bottom-color: var(--accent-text);
      color: var(--text);
      font-weight: 600;
    }
    .none {
      padding: var(--space-4);
      font-size: var(--text-sm);
    }
    .rows {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .rows li + li,
    .rows--after {
      border-top: 1px solid var(--border);
    }
    .row {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      min-height: 2.5rem;
      padding: var(--space-1) var(--space-4);
      color: var(--text);
      font-size: var(--text-sm);
      text-decoration: none;
    }
    .row:hover {
      background: var(--bg-hover);
      text-decoration: none;
    }
    .row__title {
      flex: 1;
      min-width: 0;
    }
    .row .mono {
      flex: none;
      font-size: var(--text-xs);
    }
    .row__date {
      min-width: 3.5rem;
      text-align: right;
    }
    .more {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
      padding: var(--space-1) var(--space-2);
      border-top: 1px solid var(--border);
    }
    .more:first-child {
      border-top: 0;
    }
    @media (max-width: 40rem) {
      .now {
        flex-direction: column;
        align-items: stretch;
        gap: var(--space-4);
      }
      .row__extra {
        display: none;
      }
    }
  `,
})
export class UpdatesOverview {
  readonly updates = input.required<readonly UpdateListItem[]>();
  /** The project has a repo. */
  readonly canCreate = input(true);
  readonly create = output<void>();

  protected readonly visible = DONE_VISIBLE;
  protected readonly stages = STAGES;
  protected readonly riskLabel = RISK_LABEL;
  protected readonly cost = formatCost;
  protected readonly showAll = signal(false);
  protected readonly showDiscarded = signal(false);

  /** Started and not finished, the last one changed first. */
  private readonly open = computed(() =>
    this.updates()
      .filter((u) => nextStep(u.state, u.activeRun) !== null)
      .sort(byChange),
  );
  protected readonly now = computed(() => this.open()[0] ?? null);
  /** The other open updates, then the ideas in the order they were written. */
  protected readonly next = computed(() => [
    ...this.open().slice(1),
    ...this.updates().filter((u) => u.state === 'idea'),
  ]);
  protected readonly merged = computed(() =>
    this.updates()
      .filter((u) => u.state === 'merged')
      .sort((a, b) => (b.mergedAt ?? '').localeCompare(a.mergedAt ?? '') || b.id - a.id),
  );
  protected readonly doneShown = computed(() =>
    this.showAll() ? this.merged() : this.merged().slice(0, DONE_VISIBLE),
  );
  protected readonly discarded = computed(() =>
    this.updates().filter((u) => u.state === 'discarded'),
  );
  protected readonly manyRepos = computed(
    () => new Set(this.updates().map((u) => u.repoId)).size > 1,
  );

  protected step(u: UpdateListItem): { stage: number; action: string } {
    return nextStep(u.state, u.activeRun)!;
  }

  protected stateLabel(u: UpdateListItem): string {
    return u.activeRun === 'spec' ? 'Drafting the spec' : STATE_INFO[u.state].label;
  }

  protected chip(u: UpdateListItem): string {
    return chipClass(u.activeRun === null ? STATE_INFO[u.state].tone : 'violet');
  }
}
