import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';

export type ThemeMode = 'dark' | 'light' | 'system';

export const THEME_STORAGE_KEY = 'factory.theme';

/** Dark by default. The choice is kept in localStorage; index.html applies it before boot. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly media = this.document.defaultView?.matchMedia('(prefers-color-scheme: light)');
  private readonly modeSignal = signal<ThemeMode>(this.read());
  readonly mode = this.modeSignal.asReadonly();

  constructor() {
    this.media?.addEventListener('change', () => this.apply());
    this.apply();
  }

  set(mode: ThemeMode): void {
    this.modeSignal.set(mode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Storage can be unavailable; the choice then lasts for this tab only.
    }
    this.apply();
  }

  private apply(): void {
    const mode = this.modeSignal();
    const light = mode === 'light' || (mode === 'system' && this.media?.matches === true);
    const root = this.document.documentElement;
    if (light) root.setAttribute('data-theme', 'light');
    else root.removeAttribute('data-theme');
  }

  private read(): ThemeMode {
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'light' || stored === 'system' || stored === 'dark') return stored;
    } catch {
      // Ignore: fall back to the default.
    }
    return 'dark';
  }
}
