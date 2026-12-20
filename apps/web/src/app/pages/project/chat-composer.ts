import {
  ChangeDetectionStrategy,
  Component,
  booleanAttribute,
  input,
  model,
  output,
} from '@angular/core';
import { CHAT_MESSAGE_MAX_LENGTH } from '@factory/shared';
import { LucideSend } from '@lucide/angular';
import { UiButton } from '../../ui/button';

/** The box to write to the agent. Keeps the text until its owner clears it: a failed send loses nothing. */
@Component({
  selector: 'app-chat-composer',
  imports: [UiButton, LucideSend],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="composer" (submit)="submit($event)">
      <label class="cdk-visually-hidden" [for]="inputId()">Message to the agent</label>
      <textarea
        class="input composer__input"
        [id]="inputId()"
        rows="2"
        [placeholder]="placeholder()"
        [attr.maxlength]="maxLength"
        [attr.aria-describedby]="inputId() + '-hint'"
        [readOnly]="disabled()"
        [attr.aria-disabled]="disabled() || null"
        [value]="text()"
        (input)="text.set($any($event.target).value)"
        (keydown.enter)="onEnter($event)"
      ></textarea>
      <button
        ui-button
        type="submit"
        [disabled]="disabled() || text().trim() === ''"
        [loading]="sending()"
      >
        <svg lucideSend aria-hidden="true"></svg>Send
      </button>
      <span class="subtle composer__hint" [id]="inputId() + '-hint'">{{ hint() }}</span>
    </form>
  `,
  styles: `
    .composer {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: end;
      gap: var(--space-2) var(--space-3);
    }
    .composer__input {
      min-height: 3.75rem;
      max-height: 16rem;
      field-sizing: content;
    }
    .composer__hint {
      grid-column: 1 / -1;
      font-size: var(--text-xs);
    }
  `,
})
export class ChatComposer {
  readonly inputId = input.required<string>();
  readonly placeholder = input('');
  readonly hint = input('Enter sends, Shift+Enter adds a line.');
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly sending = input(false, { transform: booleanAttribute });
  readonly text = model('');
  readonly send = output<string>();

  protected readonly maxLength = CHAT_MESSAGE_MAX_LENGTH;

  protected onEnter(event: Event): void {
    const { shiftKey, isComposing } = event as KeyboardEvent;
    if (!shiftKey && !isComposing) this.submit(event);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const text = this.text().trim();
    if (text !== '' && !this.disabled() && !this.sending()) this.send.emit(text);
  }
}
