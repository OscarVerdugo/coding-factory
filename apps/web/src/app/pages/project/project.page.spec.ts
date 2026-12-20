import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ProjectDetail, RepoStatus, Update } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { ProjectPage } from './project.page';

const DETAIL: ProjectDetail = {
  id: 3,
  name: 'Voice booking agent',
  keyPrefix: 'VBA',
  repoCount: 1,
  createdAt: '2026-12-16T00:00:00.000Z',
  repos: [
    {
      id: 11,
      projectId: 3,
      name: 'api',
      path: 'C:\\projects\\api',
      baseBranch: 'main',
      setupCommand: null,
      createdAt: '2026-12-16T00:00:00.000Z',
    },
  ],
};

const STATUS: RepoStatus = {
  repoId: 11,
  branch: 'feature/x',
  headSha: 'abc',
  upstream: 'origin/feature/x',
  ahead: 2,
  behind: 0,
  staged: 1,
  unstaged: 3,
  untracked: 0,
  conflicted: 0,
  clean: false,
  checkedAt: '2026-12-16T00:00:00.000Z',
};

const UPDATE: Update = {
  id: 5,
  projectId: 3,
  repoId: 11,
  repoName: 'api',
  key: 'VBA-1',
  title: 'Book by phone',
  notes: '',
  state: 'spec_draft',
  risk: 'high',
  branch: 'factory/VBA-1-book-by-phone',
  baseBranch: 'main',
  worktreePath: 'C:\\wt\\11\\VBA-1',
  specPath: 'specs/VBA-1.md',
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
};

const UPDATES: Update[] = [UPDATE, { ...UPDATE, id: 6, key: 'VBA-2', state: 'discarded' }];

describe('ProjectPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [ProjectPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
  });

  it('shows each repo with its git status', async () => {
    const fixture = TestBed.createComponent(ProjectPage);
    fixture.componentRef.setInput('id', 3);
    fixture.detectChanges();

    (await nextRequest(http, '/api/projects/3')).flush(DETAIL);
    (await nextRequest(http, '/api/repos/11/status')).flush(STATUS);
    (await nextRequest(http, '/api/projects/3/updates')).flush(UPDATES);

    await vi.waitFor(() => {
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
      expect(text).toContain('feature/x');
      expect(text).toContain('base main');
      expect(text).toMatch(/Staged\s*1/);
      expect(text).toMatch(/Modified\s*3/);
      expect(text).toContain('origin/feature/x');
      expect(text).toContain('Changes');
      expect(text).toMatch(/Spec\s*1\s*VBA-1\s*High risk\s*Book by phone/);
      expect(text).toContain('Show discarded (1)');
    });
    fixture.destroy();
  });

  it('edits and clears the setup command, showing a refusal next to the field', async () => {
    const fixture = TestBed.createComponent(ProjectPage);
    const el = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('id', 3);
    fixture.detectChanges();
    (await nextRequest(http, '/api/projects/3')).flush(DETAIL);
    (await nextRequest(http, '/api/projects/3/updates')).flush([]);
    (await nextRequest(http, '/api/repos/11/status')).flush(STATUS);

    const card = () => el.querySelector<HTMLElement>('app-repo-card')!;
    const input = () => card().querySelector<HTMLInputElement>('#setup-11');
    const until = (check: () => void) =>
      vi.waitFor(() => {
        fixture.detectChanges();
        check();
      });
    const edit = async () => {
      card().querySelector<HTMLButtonElement>('.setup__edit')!.click();
      await until(() => expect(input()).not.toBeNull());
    };
    const save = async (value: string) => {
      input()!.value = value;
      input()!.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      card().querySelector<HTMLButtonElement>('button[type=submit]')!.click();
      const request = await nextRequest(http, '/api/repos/11');
      expect(request.request.method).toBe('PATCH');
      return request;
    };
    const repo = DETAIL.repos[0]!;

    await until(() => expect(card()?.textContent).toMatch(/Setup\s*none/));
    await edit();
    expect(card().textContent).toContain("npm ci also runs the repo's install scripts");
    (await save('npm ci && x')).flush(
      { error: 'bad_request', message: 'Shell operators are not allowed: &&' },
      { status: 400, statusText: 'Bad Request' },
    );
    await until(() =>
      expect(card().querySelector('#setup-11-msg')?.textContent).toContain(
        'Shell operators are not allowed: &&',
      ),
    );
    expect(input()!.value).toBe('npm ci && x');

    const saved = await save('npm ci');
    expect(saved.request.body).toEqual({ setupCommand: 'npm ci' });
    saved.flush({ ...repo, setupCommand: 'npm ci' });
    await until(() => {
      expect(input()).toBeNull();
      expect(card().querySelector('.setup__command')?.textContent).toBe('npm ci');
    });

    await edit();
    expect(input()!.value).toBe('npm ci');
    const cleared = await save('  ');
    expect(cleared.request.body).toEqual({ setupCommand: null });
    cleared.flush(repo);
    await until(() => expect(card().textContent).toMatch(/Setup\s*none/));
    // The card took the saved value; the project was not loaded again.
    http.expectNone('/api/projects/3');
    fixture.destroy();
  });

  it('loads the new project when the route id changes (sidebar navigation)', async () => {
    const fixture = TestBed.createComponent(ProjectPage);
    fixture.componentRef.setInput('id', 3);
    fixture.detectChanges();
    (await nextRequest(http, '/api/projects/3')).flush(DETAIL);
    (await nextRequest(http, '/api/projects/3/updates')).flush([]);
    (await nextRequest(http, '/api/repos/11/status')).flush(STATUS);

    fixture.componentRef.setInput('id', 4);
    fixture.detectChanges();
    (await nextRequest(http, '/api/projects/4')).flush({
      ...DETAIL,
      id: 4,
      name: 'Other project',
      keyPrefix: 'OP',
      repoCount: 0,
      repos: [],
    });
    (await nextRequest(http, '/api/projects/4/updates')).flush([]);

    await vi.waitFor(() => {
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toContain('Other project');
      expect(text).not.toContain('Voice booking agent');
    });
    fixture.destroy();
  });
});
