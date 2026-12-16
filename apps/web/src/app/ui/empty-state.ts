import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';

/** What an empty area shows: an icon, what belongs here and how to add it. */
@Component({
  selector: 'ui-empty-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="empty__icon" aria-hidden="true"><ng-content select="[icon]" /></div>
    <p class="empty__title">{{ title() }}</p>
    @if (description()) {
      <p class="empty__text">{{ description() }}</p>
    }
    <div class="empty__actions"><ng-content /></div>
  `,
  host: { '[class.compact]': 'compact()' },
  styles: `
    :host {
      display: grid;
      justify-items: center;
      gap: var(--space-2);
      padding: var(--space-10) var(--space-6);
      text-align: center;
    }
    .empty__icon {
      display: grid;
      place-items: center;
      width: 2.5rem;
      height: 2.5rem;
      margin-bottom: var(--space-2);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-lg);
      background: var(--bg-elevated);
      color: var(--text-muted);
    }
    .empty__icon:empty {
      display: none;
    }
    .empty__title {
      font-weight: 600;
      font-size: var(--text-md);
    }
    .empty__text {
      max-width: 48ch;
      text-wrap: pretty;
      font-size: var(--text-sm);
      color: var(--text-muted);
    }
    .empty__actions {
      display: flex;
      gap: var(--space-2);
      margin-top: var(--space-2);
    }
    .empty__actions:empty {
      display: none;
    }
    /* Compact: one quiet line in a panel body, for placeholders that should not take the viewport. */
    :host(.compact) {
      justify-items: start;
      gap: var(--space-1);
      padding: var(--space-4);
      text-align: left;
    }
    :host(.compact) .empty__icon {
      display: none;
    }
    :host(.compact) .empty__title {
      font-size: var(--text-sm);
    }
    :host(.compact) .empty__text {
      max-width: none;
    }
  `,
})
export class UiEmptyState {
  readonly title = input.required<string>();
  readonly description = input<string>('');
  readonly compact = input(false, { transform: booleanAttribute });
}
