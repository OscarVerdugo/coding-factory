import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideCircleAlert } from '@lucide/angular';

/**
 * A labelled form control. Project the control (`<input class="input" [id]="...">`) and give
 * it `aria-describedby="<for>-msg"` so the hint or error is read with it.
 * A richer hint can be projected with `<span hint>`.
 */
@Component({
  selector: 'ui-field',
  imports: [LucideCircleAlert],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="field__label" [attr.for]="for()">{{ label() }}</label>
    <ng-content />
    @if (error(); as message) {
      <p class="field__error" role="alert" [id]="for() + '-msg'">
        <svg lucideCircleAlert [size]="14" aria-hidden="true"></svg>{{ message }}
      </p>
    } @else {
      <p class="field__hint" [id]="for() + '-msg'">{{ hint() }}<ng-content select="[hint]" /></p>
    }
  `,
  host: { class: 'field' },
})
export class UiField {
  readonly label = input.required<string>();
  readonly for = input.required<string>();
  readonly hint = input<string>('');
  readonly error = input<string | null>(null);
}
