import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Repo } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { NewUpdateDialog, type NewUpdateData } from './new-update-dialog';

const repo = (id: number, name: string): Repo => ({
  id,
  projectId: 3,
  name,
  path: `C:\\projects\\acme-shop\\${name}`,
  baseBranch: 'main',
  setupCommand: null,
  createdAt: '2026-12-16T00:00:00.000Z',
});

describe('NewUpdateDialog', () => {
  let http: HttpTestingController;
  let close: ReturnType<typeof vi.fn>;

  function open(repos: Repo[]) {
    close = vi.fn();
    TestBed.configureTestingModule({
      imports: [NewUpdateDialog],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DialogRef, useValue: { close } },
        {
          provide: DIALOG_DATA,
          useValue: { projectId: 3, keyPrefix: 'ACME', repos } satisfies NewUpdateData,
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(NewUpdateDialog);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  async function typeTitle(
    fixture: ComponentFixture<NewUpdateDialog>,
    el: HTMLElement,
    title: string,
  ) {
    await fixture.whenStable();
    const input = el.querySelector<HTMLInputElement>('#update-title')!;
    input.value = title;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('hides "Also touches" for a project with one repo', () => {
    const { el } = open([repo(11, 'web')]);
    expect(el.textContent).not.toContain('Also touches');
  });

  it('lists the other repos and sends the checked ones as linked repos', async () => {
    const { fixture, el } = open([repo(11, 'web'), repo(12, 'api'), repo(13, 'admin')]);
    expect(el.textContent).toContain('Also touches');
    const options = () =>
      [...el.querySelectorAll<HTMLLabelElement>('.linked__option')].map((l) =>
        l.textContent?.trim(),
      );
    // The main repo is not offered.
    expect(options()).toEqual(['api', 'admin']);

    await typeTitle(fixture, el, 'Opening hours');
    const api = [...el.querySelectorAll<HTMLLabelElement>('.linked__option')]
      .find((l) => l.textContent?.includes('api'))!
      .querySelector('input')!;
    api.click();
    fixture.detectChanges();
    el.querySelector('form')!.dispatchEvent(new Event('submit'));

    const req = await nextRequest(http, '/api/projects/3/updates');
    expect(req.request.body).toEqual({ title: 'Opening hours', repoId: 11, linkedRepoIds: [12] });
  });
});
