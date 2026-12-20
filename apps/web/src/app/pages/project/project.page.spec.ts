import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type {
  FsListResponse,
  ProjectDetail,
  RepoStatus,
  ScanReposResponse,
  UpdateListItem,
} from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { LiveService } from '../../core/live.service';
import { ToastService } from '../../ui/toast';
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

const UPDATE: UpdateListItem = {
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
  linkedRepos: [],
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  costUsdEstimate: 0.27,
  mergedAt: null,
  activeRun: null,
};

const UPDATES: UpdateListItem[] = [UPDATE, { ...UPDATE, id: 6, key: 'VBA-2', state: 'discarded' }];

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** Stands in for the socket: keeps the listener of each topic. */
class FakeLive {
  readonly topics = new Map<string, () => void>();
  subscribe(topic: string, listener: { onMessage: () => void }): () => void {
    this.topics.set(topic, listener.onMessage);
    return () => this.topics.delete(topic);
  }
}

describe('ProjectPage', () => {
  let http: HttpTestingController;
  let live: FakeLive;

  beforeEach(() => {
    live = new FakeLive();
    TestBed.configureTestingModule({
      imports: [ProjectPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: LiveService, useValue: live },
      ],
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
      const card = text((fixture.nativeElement as HTMLElement).querySelector('app-repo-card'));
      expect(card).toContain('feature/x');
      expect(card).toContain('base main');
      expect(card).toContain('1 staged, 3 modified');
      expect(card).toContain('Changes');
      expect(card).not.toContain('origin/feature/x');
    });
    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.repo__toggle')!
      .click();
    fixture.detectChanges();
    const card = text((fixture.nativeElement as HTMLElement).querySelector('app-repo-card'));
    expect(card).toContain('origin/feature/x');
    expect(card).toContain('C:\\projects\\api');
    fixture.destroy();
  });

  describe('the updates', () => {
    async function open(updates: UpdateListItem[]) {
      const fixture = TestBed.createComponent(ProjectPage);
      const el = fixture.nativeElement as HTMLElement;
      fixture.componentRef.setInput('id', 3);
      fixture.detectChanges();
      (await nextRequest(http, '/api/projects/3')).flush(DETAIL);
      (await nextRequest(http, '/api/projects/3/updates')).flush(updates);
      const until = (check: () => void) =>
        vi.waitFor(() => {
          fixture.detectChanges();
          check();
        });
      await until(() => expect(el.querySelector('app-updates-overview')).not.toBeNull());
      const panel = (id: string) => el.querySelector(`section[aria-labelledby="${id}-title"]`);
      const button = (label: string) =>
        [...el.querySelectorAll('button')].find((b) => text(b).startsWith(label));
      return { fixture, el, panel, button, until };
    }
    const at = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00.000Z`;

    it('puts the open update that changed last in Now, with its next action', async () => {
      const { fixture, panel } = await open([
        { ...UPDATE, id: 1, key: 'VBA-1', title: 'Older', updatedAt: at(1) },
        { ...UPDATE, id: 2, key: 'VBA-2', title: 'Current', state: 'in_review', updatedAt: at(3) },
        { ...UPDATE, id: 3, key: 'VBA-3', title: 'An idea', state: 'idea', updatedAt: at(9) },
      ]);
      const now = panel('now')!;
      expect(text(now)).toContain('VBA-2');
      expect(text(now)).toContain('$0.27');
      expect(text(now.querySelector('[aria-current=step]'))).toBe('Review');
      const action = now.querySelector<HTMLAnchorElement>('.now__action')!;
      expect(text(action)).toBe('Review the diff');
      expect(action.getAttribute('href')).toBe('/updates/2');
      expect([...panel('next')!.querySelectorAll('.key')].map(text)).toEqual(['VBA-1', 'VBA-3']);
      expect(panel('done')).toBeNull();
      fixture.destroy();
    });

    it.each([
      ['spec_draft', null, 'Review the spec'],
      ['spec_draft', 'spec', 'Watch the draft'],
      ['spec_approved', null, 'Run the agent'],
      ['running', 'implement', 'Watch the run'],
      ['qa', null, 'Do the manual checks'],
      ['ready_to_merge', null, 'Merge'],
    ] as const)('in %s with run %s the action is "%s"', async (state, activeRun, action) => {
      const { fixture, panel } = await open([{ ...UPDATE, state, activeRun }]);
      expect(text(panel('now')!.querySelector('.now__action'))).toBe(action);
      fixture.destroy();
    });

    it('offers the first idea when nothing is in progress', async () => {
      const { fixture, panel } = await open([{ ...UPDATE, state: 'idea' }]);
      expect(text(panel('now'))).toMatch(/No update in progress\.\s*Start VBA-1/);
      fixture.destroy();
    });

    it('shows the last 5 merged updates, and says when a figure was not recorded', async () => {
      const merged = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
        ...UPDATE,
        id: n,
        key: `VBA-${n}`,
        state: 'merged' as const,
        mergedAt: at(n),
      }));
      merged[6] = { ...merged[6]!, costUsdEstimate: null as unknown as number };
      const { fixture, panel, button } = await open(merged);
      const keys = () => [...panel('done')!.querySelectorAll('.key')].map(text);
      expect(keys()).toEqual(['VBA-7', 'VBA-6', 'VBA-5', 'VBA-4', 'VBA-3']);
      expect(text(panel('done')!.querySelector('li'))).toContain('cost not recorded');
      button('Show all (7)')!.click();
      fixture.detectChanges();
      expect(keys()).toHaveLength(7);
      fixture.destroy();
    });

    it('keeps discarded updates behind a toggle', async () => {
      const { fixture, panel, button } = await open(UPDATES);
      expect(text(panel('done'))).not.toContain('VBA-2');
      button('Show discarded (1)')!.click();
      fixture.detectChanges();
      expect(text(panel('done'))).toContain('VBA-2');
      fixture.destroy();
    });

    it('loads the list again when a run starts or ends', async () => {
      const { fixture, panel, until } = await open([{ ...UPDATE, state: 'spec_approved' }]);
      live.topics.get('project:3')!();
      (await nextRequest(http, '/api/projects/3/updates')).flush([
        { ...UPDATE, state: 'running', activeRun: 'implement' },
      ]);
      await until(() => expect(text(panel('now'))).toContain('Watch the run'));
      fixture.destroy();
      expect(live.topics.size).toBe(0);
    });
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

    await until(() => expect(card()).not.toBeNull());
    card().querySelector<HTMLButtonElement>('.repo__toggle')!.click();
    await until(() => expect(card().textContent).toMatch(/Setup\s*none/));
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

  it('adds the repos inside a folder picked in the folder picker', async () => {
    const toast = TestBed.inject(ToastService);
    const success = vi.spyOn(toast, 'success');
    const fixture = TestBed.createComponent(ProjectPage);
    fixture.componentRef.setInput('id', 3);
    fixture.detectChanges();
    (await nextRequest(http, '/api/projects/3')).flush(DETAIL);
    (await nextRequest(http, '/api/projects/3/updates')).flush([]);
    (await nextRequest(http, '/api/repos/11/status')).flush(STATUS);

    await vi.waitFor(() => {
      fixture.detectChanges();
      const add = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Add repo'),
      );
      if (!add) throw new Error('No Add repo button');
      add.click();
    });
    (await nextRequest(http, (r) => r.url === '/api/fs/list' && !r.params.has('path'))).flush({
      path: 'C:\\projects\\acme-shop',
      parent: null,
      isGitRepo: false,
      truncated: false,
      entries: [
        { name: 'api', path: 'C:\\projects\\acme-shop\\api', isGitRepo: true },
        { name: 'web', path: 'C:\\projects\\acme-shop\\web', isGitRepo: true },
      ],
    } satisfies FsListResponse);
    await vi.waitFor(() => {
      fixture.detectChanges();
      const add = [...document.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Add 2 repos in this folder'),
      );
      if (!add) throw new Error('No folder button');
      add.click();
    });

    const scan = await nextRequest(http, '/api/projects/3/repos/scan');
    expect(scan.request.body).toEqual({ path: 'C:\\projects\\acme-shop' });
    const web = { ...DETAIL.repos[0]!, id: 12, name: 'web', path: 'C:\\projects\\acme-shop\\web' };
    scan.flush({
      added: [web],
      skipped: [{ path: 'C:\\projects\\acme-shop\\api', reason: 'already in the project' }],
    } satisfies ScanReposResponse);
    (await nextRequest(http, '/api/projects/3')).flush({
      ...DETAIL,
      repos: [...DETAIL.repos, web],
    });
    (await nextRequest(http, '/api/projects/3/updates')).flush([]);
    (await nextRequest(http, '/api/repos/11/status')).flush(STATUS);
    (await nextRequest(http, '/api/repos/12/status')).flush({ ...STATUS, repoId: 12 });
    await vi.waitFor(() => expect(success).toHaveBeenCalledWith('Repo added', 'web · 1 skipped'));
    fixture.destroy();
  });
});
