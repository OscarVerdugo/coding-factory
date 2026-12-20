import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { GitSummary, Update } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { ConfirmService } from '../../ui/confirm';
import { ToastService } from '../../ui/toast';
import { MergePanel } from './merge-panel';

const READY: Update = {
  id: 5,
  projectId: 3,
  repoId: 11,
  repoName: 'shop',
  key: 'BAK-2',
  title: 'Weekend hours',
  notes: '',
  state: 'ready_to_merge',
  risk: null,
  branch: 'factory/BAK-2-weekend-hours',
  baseBranch: 'main',
  worktreePath: 'C:\\data\\worktrees\\11\\BAK-2',
  specPath: 'specs/BAK-2.md',
  linkedRepos: [],
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
};

const COMMITS = [{ sha: 'c'.repeat(40), subject: 'Add Saturday hours' }];

const GIT: GitSummary = {
  repoId: READY.repoId,
  repoName: 'shop',
  branch: READY.branch!,
  baseBranch: 'main',
  remote: 'origin',
  remoteUrl: 'https://example.com/bakery/shop.git',
  branchOnRemote: false,
  unpushed: COMMITS,
  baseUnpushed: [],
  commits: COMMITS,
  baseCheckout: { path: 'C:\\code\\shop', dirty: false },
  uncommitted: 0,
  otherUncommitted: [],
  changedSinceApproval: false,
};

function text(el: HTMLElement): string {
  return el.textContent?.replace(/\s+/g, ' ') ?? '';
}
function button(el: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
}

describe('MergePanel', () => {
  let http: HttpTestingController;
  let confirm: ReturnType<typeof vi.fn>;
  let fixture: ComponentFixture<MergePanel>;
  let el: HTMLElement;
  let changed: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    confirm = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      imports: [MergePanel],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfirmService, useValue: { confirm } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(MergePanel);
    el = fixture.nativeElement as HTMLElement;
    changed = vi.fn<() => void>();
    fixture.componentInstance.stateChanged.subscribe(() => changed());
  });

  afterEach(() => fixture.destroy());

  async function until(check: () => void): Promise<void> {
    await vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  }

  async function open(update: Update, git: GitSummary): Promise<void> {
    fixture.componentRef.setInput('update', update);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/git')).flush(git);
  }

  it('pushes the branch and merges after a confirmation that lists the commits', async () => {
    await open(READY, GIT);
    await until(() => expect(button(el, 'Merge into main')?.disabled).toBe(false));
    expect(text(el)).toContain('checked out in C:\\code\\shop');
    expect(text(el)).toContain('This is the last step');

    button(el, 'Push branch')!.click();
    const push = await nextRequest(http, '/api/updates/5/push');
    expect(push.request.body).toEqual({ target: 'branch' });
    expect(confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: `origin (https://example.com/bakery/shop.git) ← ${READY.branch}`,
        details: [`ccccccc Add Saturday hours`],
      }),
    );
    push.flush({ ...GIT, branchOnRemote: true, unpushed: [] });

    await until(() => expect(button(el, 'Merge into main')!.disabled).toBe(false));
    button(el, 'Merge into main')!.click();
    const merge = await nextRequest(http, '/api/updates/5/merge');
    expect(confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Merge BAK-2 into main?',
        message: expect.stringContaining('git merge --no-ff in C:\\code\\shop'),
      }),
    );
    merge.flush({ ...READY, state: 'merged' });
    await until(() => expect(changed).toHaveBeenCalled());
  });

  it('does nothing when a confirmation is cancelled', async () => {
    confirm.mockResolvedValue(false);
    await open(READY, GIT);
    await until(() => expect(button(el, 'Merge into main')?.disabled).toBe(false));
    button(el, 'Merge into main')!.click();
    await new Promise((r) => setTimeout(r, 20));
    http.expectNone('/api/updates/5/merge');
  });

  it.each<[string, Update['state'], Partial<GitSummary>, string]>([
    ['the code waits for approval', 'in_review', {}, 'Approve the code in the Diff tab'],
    ['QA is not done', 'qa', {}, 'Pass every check in the QA tab'],
    ['the agent works', 'running', {}, 'The agent is working'],
    [
      'the code changed after QA',
      'ready_to_merge',
      { changedSinceApproval: true },
      'Approve it again in the Diff tab',
    ],
    ['there is work to commit', 'ready_to_merge', { uncommitted: 2 }, 'uncommitted changes'],
    [
      'a linked repo has work to commit',
      'ready_to_merge',
      { otherUncommitted: [{ repoId: 12, repoName: 'api', files: 1 }] },
      'api has uncommitted changes',
    ],
    [
      'the base checkout has changes',
      'ready_to_merge',
      { baseCheckout: { path: 'C:\\code\\shop', dirty: true } },
      'C:\\code\\shop has uncommitted changes',
    ],
  ])('does not merge, and says why, when %s', async (_name, state, git, reason) => {
    await open({ ...READY, state }, { ...GIT, ...git });
    await until(() => expect(text(el)).toContain(reason));
    expect(button(el, 'Merge into main')!.disabled).toBe(true);
  });

  it('finds out what happened when the server restarts during the merge', async () => {
    const away = { status: 502, statusText: 'Bad Gateway' };
    await open(READY, GIT);
    await until(() => expect(button(el, 'Merge into main')?.disabled).toBe(false));
    button(el, 'Merge into main')!.click();
    (await nextRequest(http, '/api/updates/5/merge')).flush('', away);
    const first = await nextRequest(http, '/api/updates/5');
    await until(() => expect(text(el)).toContain('The server restarted'));
    first.flush('', away);
    (await nextRequest(http, '/api/updates/5')).flush({ ...READY, state: 'merged' });
    await until(() => expect(changed).toHaveBeenCalledTimes(1));
  });

  it('asks to try again when the restarted server has no merge', async () => {
    const error = vi.spyOn(TestBed.inject(ToastService), 'error');
    await open(READY, GIT);
    await until(() => expect(button(el, 'Merge into main')?.disabled).toBe(false));
    button(el, 'Merge into main')!.click();
    (await nextRequest(http, '/api/updates/5/merge')).flush('', {
      status: 502,
      statusText: 'Bad Gateway',
    });
    (await nextRequest(http, '/api/updates/5')).flush(READY);
    (await nextRequest(http, '/api/updates/5/git')).flush(GIT);
    expect(error).toHaveBeenCalledWith('Could not merge', expect.stringContaining('Try again'));
    await until(() => expect(button(el, 'Merge into main')!.disabled).toBe(false));
    expect(changed).not.toHaveBeenCalled();
  });

  it('reads the state again when the merge fails', async () => {
    await open(READY, GIT);
    await until(() => expect(button(el, 'Merge into main')?.disabled).toBe(false));
    button(el, 'Merge into main')!.click();
    (await nextRequest(http, '/api/updates/5/merge')).flush(
      { error: 'conflict', message: 'uncommitted changes on main' },
      { status: 409, statusText: 'Conflict' },
    );
    (await nextRequest(http, '/api/updates/5/git')).flush({
      ...GIT,
      baseCheckout: { path: 'C:\\code\\shop', dirty: true },
    });
    await until(() => expect(text(el)).toContain('Commit or stash them'));
    expect(changed).not.toHaveBeenCalled();
  });

  it('after the merge, offers to push the base branch', async () => {
    await open(
      { ...READY, state: 'merged', worktreePath: null },
      { ...GIT, commits: [], baseUnpushed: COMMITS },
    );
    await until(() => expect(button(el, 'Push main')).toBeDefined());
    expect(text(el)).toContain('Merged into main');
    expect(text(el)).toContain('The worktree was removed.');
    button(el, 'Push main')!.click();
    const push = await nextRequest(http, '/api/updates/5/push');
    expect(push.request.body).toEqual({ target: 'base' });
    push.flush({ ...GIT, baseUnpushed: [] });
    await until(() => expect(text(el)).toContain('main is up to date on origin'));
  });

  it('says when the worktree folder is still there after the merge', async () => {
    await open({ ...READY, state: 'merged' }, { ...GIT, commits: [] });
    await until(() => expect(text(el)).toContain('still being deleted'));
  });

  it('shows each repo of a multi-repo update, pushes the chosen one and merges all', async () => {
    const MULTI: Update = {
      ...READY,
      linkedRepos: [
        {
          repoId: 12,
          name: 'api',
          baseBranch: 'main',
          branch: READY.branch,
          worktreePath: 'C:\\data\\worktrees\\12\\BAK-2',
        },
      ],
    };
    await open(MULTI, GIT);
    const select = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = el.querySelector<HTMLSelectElement>('#merge-repo');
      if (!found) throw new Error('No repo select');
      return found;
    });
    select.value = '12';
    select.dispatchEvent(new Event('change'));
    const git = await nextRequest(http, (r) => r.url === '/api/updates/5/git');
    expect(git.request.params.get('repoId')).toBe('12');
    git.flush({ ...GIT, repoId: 12, repoName: 'api', baseCheckout: { path: null, dirty: false } });
    await until(() => expect(text(el)).toContain('not checked out'));

    button(el, 'Push branch')!.click();
    const push = await nextRequest(http, '/api/updates/5/push');
    expect(push.request.body).toEqual({ target: 'branch', repoId: 12 });
    push.flush({ ...GIT, repoId: 12, repoName: 'api', branchOnRemote: true, unpushed: [] });

    await until(() => expect(button(el, 'Merge into main')!.disabled).toBe(false));
    button(el, 'Merge into main')!.click();
    // The confirmation describes the main repo.
    const main = await nextRequest(http, (r) => r.url === '/api/updates/5/git');
    expect(main.request.params.has('repoId')).toBe(false);
    main.flush(GIT);
    await nextRequest(http, '/api/updates/5/merge');
    expect(confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Every repo of the update is merged: shop, api.'),
      }),
    );
  });
});
