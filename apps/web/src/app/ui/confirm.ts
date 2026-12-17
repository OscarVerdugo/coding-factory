import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, Injectable, inject } from '@angular/core';
import { LucideTriangleAlert } from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { UiButton } from './button';
import { DIALOG_DEFAULTS } from './dialog';

export interface ConfirmOptions {
  title: string;
  message: string;
  /** The exact thing affected, shown in mono (a path, a name). */
  target?: string;
  /** Lines listed under the target, in mono: commits, files (ADR 0004: show exactly what happens). */
  details?: readonly string[];
  /** Shown above `details`, e.g. "3 commits". */
  detailsLabel?: string;
  confirmLabel: string;
  tone?: 'danger' | 'default';
}

@Component({
  selector: 'ui-confirm-dialog',
  imports: [UiButton, LucideTriangleAlert],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dialog">
      <header class="dialog__header">
        @if (danger) {
          <span class="confirm__icon" aria-hidden="true">
            <svg lucideTriangleAlert [size]="18"></svg>
          </span>
        }
        <h2 class="dialog__title" id="ui-confirm-title">{{ data.title }}</h2>
      </header>
      <div class="dialog__body">
        <p>{{ data.message }}</p>
        @if (data.target) {
          <p class="confirm__target">{{ data.target }}</p>
        }
        @if (data.details?.length) {
          @if (data.detailsLabel) {
            <p class="confirm__label">{{ data.detailsLabel }}</p>
          }
          <ul class="confirm__details">
            @for (line of data.details; track $index) {
              <li class="truncate" [title]="line">{{ line }}</li>
            }
          </ul>
        }
      </div>
      <footer class="dialog__footer">
        <button ui-button type="button" (click)="ref.close(false)">Cancel</button>
        <button
          ui-button
          type="button"
          [variant]="danger ? 'danger' : 'primary'"
          (click)="ref.close(true)"
        >
          {{ data.confirmLabel }}
        </button>
      </footer>
    </div>
  `,
  styles: `
    .dialog {
      width: 28rem;
    }
    .confirm__icon {
      display: grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      flex: none;
      margin-top: -0.25rem;
      border-radius: var(--radius);
      background: var(--danger-soft);
      color: var(--danger);
    }
    .dialog__header:has(.confirm__icon) .dialog__title {
      padding-top: 0.0625rem;
    }
    .confirm__label {
      margin-top: var(--space-3);
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .confirm__details {
      margin: var(--space-2) 0 0;
      padding: var(--space-2) var(--space-3);
      max-height: 10rem;
      overflow-y: auto;
      list-style: none;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      color: var(--text-muted);
    }
    .confirm__target {
      margin-top: var(--space-3);
      padding: var(--space-2) var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--bg-inset);
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      color: var(--text);
      word-break: break-all;
    }
  `,
})
export class ConfirmDialog {
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  protected readonly data = inject<ConfirmOptions>(DIALOG_DATA);
  protected readonly danger = this.data.tone === 'danger';
}

/**
 * Asks the user to confirm an action. Focus starts on Cancel, so Enter never fires a
 * destructive action by accident.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly dialog = inject(Dialog);

  async confirm(options: ConfirmOptions): Promise<boolean> {
    const ref = this.dialog.open<boolean, ConfirmOptions>(ConfirmDialog, {
      ...DIALOG_DEFAULTS,
      data: options,
      role: 'alertdialog',
      ariaLabelledBy: 'ui-confirm-title',
    });
    return (await firstValueFrom(ref.closed)) === true;
  }
}
