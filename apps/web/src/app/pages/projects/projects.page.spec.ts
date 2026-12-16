import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Project } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { ProjectsPage } from './projects.page';

const PROJECT: Project = {
  id: 7,
  name: 'Voice booking agent',
  keyPrefix: 'VBA',
  repoCount: 2,
  createdAt: '2026-12-16T00:00:00.000Z',
};

describe('ProjectsPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [ProjectsPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function render() {
    const fixture = TestBed.createComponent(ProjectsPage);
    fixture.detectChanges();
    return fixture;
  }

  function text(element: HTMLElement): string {
    return element.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  it('lists projects with their repo count', async () => {
    const fixture = await render();
    (await nextRequest(http, '/api/projects')).flush([PROJECT]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('Voice booking agent');
    expect(text(fixture.nativeElement)).toContain('2 repos');
  });

  it('suggests a key prefix, creates the project and opens it', async () => {
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = await render();
    (await nextRequest(http, '/api/projects')).flush([]);
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const name = element.querySelector<HTMLInputElement>('input[name="name"]');
    name!.value = 'Voice booking agent';
    name!.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(element.querySelector<HTMLInputElement>('input[name="keyPrefix"]')?.value).toBe('VBA');

    element.querySelector('form')!.dispatchEvent(new Event('submit'));
    const create = await nextRequest(
      http,
      (req) => req.url === '/api/projects' && req.method === 'POST',
    );
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual({ name: 'Voice booking agent', keyPrefix: 'VBA' });
    create.flush(PROJECT);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(['/projects', 7]));
  });

  it('shows the server error when the prefix is taken', async () => {
    const fixture = await render();
    (await nextRequest(http, '/api/projects')).flush([]);
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const name = element.querySelector<HTMLInputElement>('input[name="name"]')!;
    name.value = 'Voice agent';
    name.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    element.querySelector('form')!.dispatchEvent(new Event('submit'));
    (await nextRequest(http, '/api/projects')).flush(
      { error: 'conflict', message: 'Key prefix VA is already used' },
      { status: 409, statusText: 'Conflict' },
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(element)).toContain('Key prefix VA is already used');
    });
  });
});
