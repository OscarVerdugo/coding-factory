import { ChangeDetectionStrategy, Component, Injectable, inject, signal } from '@angular/core';
import { LucideCircleCheck, LucideCircleX, LucideInfo, LucideX } from '@lucide/angular';

export type ToastTone = 'success' | 'error' | 'info';

export interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  detail?: string;
}

/** How long a toast stays, in ms. Errors stay longer; hovering pauses the timer. */
export const TOAST_MS: Record<ToastTone, number> = { success: 4000, info: 5000, error: 9000 };

/** Short feedback after an action. Use inline messages for form validation instead. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly items = signal<Toast[]>([]);
  readonly toasts = this.items.asReadonly();
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private nextId = 1;

  success(title: string, detail?: string): void {
    this.show('success', title, detail);
  }

  error(title: string, detail?: string): void {
    this.show('error', title, detail);
  }

  info(title: string, detail?: string): void {
    this.show('info', title, detail);
  }

  dismiss(id: number): void {
    this.pause(id);
    this.items.update((all) => all.filter((t) => t.id !== id));
  }

  pause(id: number): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }

  resume(toast: Toast): void {
    this.pause(toast.id);
    this.timers.set(
      toast.id,
      setTimeout(() => this.dismiss(toast.id), TOAST_MS[toast.tone]),
    );
  }

  private show(tone: ToastTone, title: string, detail?: string): void {
    const toast: Toast = { id: this.nextId++, tone, title, ...(detail ? { detail } : {}) };
    // Keep the stack short: the oldest goes first.
    this.items.update((all) => [...all.slice(-3), toast]);
    this.resume(toast);
  }
}

@Component({
  selector: 'ui-toast-host',
  imports: [LucideCircleCheck, LucideCircleX, LucideInfo, LucideX],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="stack" aria-live="polite" aria-label="Notifications">
      @for (t of toast.toasts(); track t.id) {
        <li
          class="toast"
          [class]="'toast toast--' + t.tone"
          [attr.role]="t.tone === 'error' ? 'alert' : 'status'"
          (mouseenter)="toast.pause(t.id)"
          (mouseleave)="toast.resume(t)"
          (focusin)="toast.pause(t.id)"
          (focusout)="toast.resume(t)"
        >
          <span class="toast__icon" aria-hidden="true">
            @switch (t.tone) {
              @case ('success') {
                <svg lucideCircleCheck></svg>
              }
              @case ('error') {
                <svg lucideCircleX></svg>
              }
              @default {
                <svg lucideInfo></svg>
              }
            }
          </span>
          <div class="toast__text">
            <p class="toast__title">{{ t.title }}</p>
            @if (t.detail) {
              <p class="toast__detail">{{ t.detail }}</p>
            }
          </div>
          <button
            type="button"
            class="toast__close"
            aria-label="Dismiss notification"
            (click)="toast.dismiss(t.id)"
          >
            <svg lucideX [size]="14"></svg>
          </button>
        </li>
      }
    </ol>
  `,
  styles: `
    .stack {
      position: fixed;
      right: var(--space-5);
      bottom: var(--space-5);
      z-index: 1100;
      display: grid;
      gap: var(--space-2);
      width: min(22rem, calc(100vw - 2.5rem));
    }
    .toast {
      display: flex;
      align-items: flex-start;
      gap: var(--space-3);
      padding: var(--space-3) var(--space-3) var(--space-3) var(--space-4);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-lg);
      background: var(--bg-elevated);
      box-shadow: var(--shadow-overlay);
      animation: toast-in var(--dur) var(--ease-out);
    }
    .toast__icon {
      display: flex;
      padding-top: 0.0625rem;
    }
    .toast--success .toast__icon {
      color: var(--ok);
    }
    .toast--error .toast__icon {
      color: var(--danger);
    }
    .toast--info .toast__icon {
      color: var(--accent-text);
    }
    .toast__text {
      flex: 1;
      min-width: 0;
    }
    .toast__title {
      font-size: var(--text-sm);
      font-weight: 500;
    }
    .toast__detail {
      margin-top: 0.125rem;
      font-family: var(--font-mono);
      font-size: var(--text-xs);
      color: var(--text-muted);
      overflow-wrap: anywhere;
    }
    .toast__close {
      display: grid;
      place-items: center;
      width: 1.5rem;
      height: 1.5rem;
      flex: none;
      border: 0;
      border-radius: var(--radius-sm);
      background: none;
      color: var(--text-subtle);
      cursor: pointer;
    }
    .toast__close:hover {
      background: var(--bg-hover);
      color: var(--text);
    }
    @keyframes toast-in {
      from {
        opacity: 0;
        transform: translateY(8px);
      }
    }
  `,
})
export class UiToastHost {
  protected readonly toast = inject(ToastService);
}
