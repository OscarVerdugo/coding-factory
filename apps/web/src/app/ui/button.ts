import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';
import { LucideLoaderCircle } from '@lucide/angular';

export type ButtonVariant = 'secondary' | 'primary' | 'ghost' | 'danger';

/**
 * The one button of the app: `<button ui-button variant="primary">`.
 * Destructive actions use `variant="danger"`: outlined at rest, filled only on hover or focus.
 * Icon-only buttons set `icon` and must carry an `aria-label`.
 */
@Component({
  selector: 'button[ui-button], a[ui-button]',
  imports: [LucideLoaderCircle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (loading()) {
      <svg lucideLoaderCircle class="spin" aria-hidden="true"></svg>
    }
    <ng-content />
  `,
  host: {
    class: 'btn',
    '[class.btn--primary]': "variant() === 'primary'",
    '[class.btn--ghost]': "variant() === 'ghost'",
    '[class.btn--danger]': "variant() === 'danger'",
    '[class.btn--sm]': "size() === 'sm'",
    '[class.btn--icon]': 'icon()',
    '[class.btn--loading]': 'loading()',
    '[attr.aria-busy]': 'loading() || null',
  },
})
export class UiButton {
  readonly variant = input<ButtonVariant>('secondary');
  readonly size = input<'md' | 'sm'>('md');
  readonly icon = input(false, { transform: booleanAttribute });
  readonly loading = input(false, { transform: booleanAttribute });
}
