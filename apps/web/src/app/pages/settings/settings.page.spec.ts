import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Settings } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { ConnectionService } from '../../core/connection.service';
import { SettingsPage } from './settings.page';

const SETTINGS: Settings = {
  allowedRoots: [],
  worktreesDir: null,
  defaultModel: null,
  autoPermissions: false,
};

describe('SettingsPage agent permissions', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<SettingsPage>;
  let el: HTMLElement;
  const updateSettings = vi.fn();

  const option = (label: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('.segmented__item')].find(
      (b) => b.textContent?.trim() === label,
    )!;
  const pressed = (label: string) => option(label).getAttribute('aria-pressed');

  beforeEach(() => {
    updateSettings.mockClear();
    TestBed.configureTestingModule({
      imports: [SettingsPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ConnectionService,
          useValue: {
            state: signal({
              kind: 'connected',
              me: { user: { id: 1, name: 'tester' }, settings: SETTINGS },
            }),
            updateSettings,
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SettingsPage);
    el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  });
  afterEach(() => fixture.destroy());

  it('saves automatic permissions', async () => {
    expect(pressed('Ask me')).toBe('true');
    option('Automatic').click();
    const req = await nextRequest(http, '/api/settings');
    expect(req.request.body).toEqual({ autoPermissions: true });
    const saved = { ...SETTINGS, autoPermissions: true };
    req.flush(saved);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(pressed('Automatic')).toBe('true');
    });
    expect(updateSettings).toHaveBeenCalledWith(saved);
  });

  it('keeps the old choice when it cannot be saved', async () => {
    option('Automatic').click();
    (await nextRequest(http, '/api/settings')).flush('', { status: 500, statusText: 'Error' });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(option('Automatic').disabled).toBe(false);
    });
    expect(pressed('Ask me')).toBe('true');
  });
});
