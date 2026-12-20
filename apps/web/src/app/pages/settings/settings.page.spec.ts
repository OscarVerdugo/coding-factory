import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Settings } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { ConnectionService } from '../../core/connection.service';
import { ToastService } from '../../ui/toast';
import { SettingsPage } from './settings.page';

const SETTINGS: Settings = {
  allowedRoots: [],
  worktreesDir: null,
  defaultModel: null,
  autoPermissions: false,
};

describe('SettingsPage', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<SettingsPage>;
  let el: HTMLElement;
  const updateSettings = vi.fn();

  const option = (label: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('.segmented__item')].find(
      (b) => b.textContent?.trim() === label,
    )!;
  const pressed = (label: string) => option(label).getAttribute('aria-pressed');

  const open = (settings: Settings = SETTINGS) => {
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
              me: { user: { id: 1, name: 'tester' }, settings },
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
  };
  afterEach(() => fixture.destroy());

  it('saves automatic permissions', async () => {
    open();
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
    open();
    option('Automatic').click();
    (await nextRequest(http, '/api/settings')).flush('', { status: 500, statusText: 'Error' });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(option('Automatic').disabled).toBe(false);
    });
    expect(pressed('Ask me')).toBe('true');
  });

  describe('default model', () => {
    const LABELS = ['App default (Opus)', 'Opus', 'Sonnet', 'Haiku'];
    const select = () => el.querySelector<HTMLSelectElement>('#default-model')!;
    const labels = () => [...select().options].map((o) => o.text.trim());
    const shown = () => select().selectedOptions[0]?.text.trim();
    const waitShown = (label: string) =>
      vi.waitFor(() => {
        fixture.detectChanges();
        expect(shown()).toBe(label);
        expect(select().disabled).toBe(false);
      });
    const pick = (label: string) => {
      select().selectedIndex = labels().indexOf(label);
      select().dispatchEvent(new Event('change'));
    };

    it('offers the models in order, with a label and a hint about the cost', () => {
      open();
      expect(labels()).toEqual(LABELS);
      expect(select().labels[0]?.textContent?.trim()).toBe('Default model');
      const hint = el.querySelector(`#${select().getAttribute('aria-describedby')}`)?.textContent;
      expect(hint).toContain('Applies to the next run');
      expect(hint).toContain(
        'in the middle of an update loses the prompt cache, so that run costs more',
      );
    });

    it.each([
      [null, 'App default (Opus)'],
      ['sonnet', 'Sonnet'],
    ])('shows the saved value %s as %s', async (defaultModel, label) => {
      open({ ...SETTINGS, defaultModel });
      await waitShown(label);
      expect(labels()).toEqual(LABELS);
    });

    it.each([
      [null, 'Opus', 'opus'],
      [null, 'Sonnet', 'sonnet'],
      [null, 'Haiku', 'haiku'],
      ['sonnet', 'App default (Opus)', null],
    ])('from %s, picking %s saves %s', async (before, label, defaultModel) => {
      open({ ...SETTINGS, defaultModel: before });
      await fixture.whenStable();
      pick(label);
      const req = await nextRequest(http, '/api/settings');
      expect(req.request.method).toBe('PATCH');
      expect(req.request.body).toEqual({ defaultModel });
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(select().disabled).toBe(true);
      });
      const saved = { ...SETTINGS, defaultModel };
      req.flush(saved);
      await waitShown(label);
      expect(updateSettings).toHaveBeenCalledWith(saved);
    });

    it('shows a saved value that is not in the list until another one is saved', async () => {
      open({ ...SETTINGS, defaultModel: 'claude-custom-1' });
      await waitShown('claude-custom-1');
      expect(labels()).toEqual([...LABELS, 'claude-custom-1']);
      http.expectNone('/api/settings');

      pick('Haiku');
      (await nextRequest(http, '/api/settings')).flush({ ...SETTINGS, defaultModel: 'haiku' });
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(labels()).toEqual(LABELS);
      });
      await waitShown('Haiku');
    });

    it.each([
      ['sonnet', 'Sonnet'],
      ['claude-custom-1', 'claude-custom-1'],
    ])('goes back to %s and says so when the save fails', async (defaultModel, label) => {
      open({ ...SETTINGS, defaultModel });
      await waitShown(label);
      pick('Haiku');
      const req = await nextRequest(http, '/api/settings');
      fixture.detectChanges();
      expect(shown()).toBe('Haiku');
      req.flush('', { status: 500, statusText: 'Error' });
      await waitShown(label);
      expect(TestBed.inject(ToastService).toasts()).toMatchObject([
        { tone: 'error', title: 'Could not save the setting' },
      ]);
      expect(updateSettings).not.toHaveBeenCalled();
    });
  });
});
