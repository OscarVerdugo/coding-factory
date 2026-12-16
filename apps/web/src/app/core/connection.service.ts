import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import type { HealthResponse, MeResponse, SessionRequest, Settings } from '@factory/shared';
import { firstValueFrom } from 'rxjs';

export type ConnectionState =
  | { kind: 'connecting' }
  | { kind: 'connected'; version: string; me: MeResponse }
  | { kind: 'unauthorized' }
  | { kind: 'offline' };

/**
 * Connects the UI to the local server.
 * On first visit the URL carries `?token=...` (printed by the server). It is exchanged for an
 * HttpOnly cookie and removed from the address bar, so it does not stay in history.
 */
@Injectable({ providedIn: 'root' })
export class ConnectionService {
  private readonly http = inject(HttpClient);
  private readonly stateSignal = signal<ConnectionState>({ kind: 'connecting' });
  readonly state = this.stateSignal.asReadonly();

  /** Keeps the cached settings in sync after the Settings page saves them. */
  updateSettings(settings: Settings): void {
    this.stateSignal.update((state) =>
      state.kind === 'connected' ? { ...state, me: { ...state.me, settings } } : state,
    );
  }

  async connect(
    location: Location = window.location,
    history: History = window.history,
  ): Promise<void> {
    this.stateSignal.set({ kind: 'connecting' });
    try {
      const url = new URL(location.href);
      const token = url.searchParams.get('token');
      if (token !== null) {
        url.searchParams.delete('token');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
        const body: SessionRequest = { token };
        await firstValueFrom(this.http.post('/api/session', body));
      }
      const health = await firstValueFrom(this.http.get<HealthResponse>('/api/health'));
      const me = await firstValueFrom(this.http.get<MeResponse>('/api/me'));
      this.stateSignal.set({ kind: 'connected', version: health.version, me });
    } catch (error) {
      const unauthorized = error instanceof HttpErrorResponse && error.status === 401;
      this.stateSignal.set(unauthorized ? { kind: 'unauthorized' } : { kind: 'offline' });
    }
  }
}
