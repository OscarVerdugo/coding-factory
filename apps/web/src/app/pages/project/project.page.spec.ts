import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ProjectDetail, RepoStatus } from '@factory/shared';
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

    await vi.waitFor(() => {
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
      expect(text).toContain('feature/x');
      expect(text).toContain('base main');
      expect(text).toMatch(/Staged\s*1/);
      expect(text).toMatch(/Modified\s*3/);
      expect(text).toContain('origin/feature/x');
      expect(text).toContain('Changes');
    });
    fixture.destroy();
  });
});
