import { Component, input } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { DiffFileContent, GitSummary, Update, UpdateDiff } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { DiffView } from '../../editor/diff-view';
import { ConfirmService } from '../../ui/confirm';
import { DiffPanel } from './diff-panel';

/** CodeMirror needs real layout; the panel's tests only check what it is given. */
@Component({
  selector: 'app-diff-view',
  template: '{{ path() }}|{{ oldContent() }}|{{ newContent() }}',
})
class FakeDiffView {
  readonly path = input.required<string>();
  readonly oldContent = input.required<string>();
  readonly newContent = input.required<string>();
  readonly mode = input<string>('unified');
}

const UPDATE: Update = {
  id: 5,
  projectId: 3,
  repoId: 11,
  repoName: 'shop',
  key: 'BAK-2',
  title: 'Weekend hours',
  notes: '',
  state: 'in_review',
  risk: null,
  branch: 'factory/BAK-2-weekend-hours',
  baseBranch: 'main',
  worktreePath: 'C:\\data\\worktrees\\11\\BAK-2',
  specPath: 'specs/BAK-2.md',
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
};

const DIFF: UpdateDiff = {
  baseBranch: 'main',
  branch: UPDATE.branch!,
  mergeBase: 'a'.repeat(40),
  head: 'b'.repeat(40),
  behindBase: 0,
  commits: [{ sha: 'c'.repeat(40), subject: 'Add Saturday hours' }],
  files: [
    {
      path: 'hours.js',
      oldPath: null,
      status: 'modified',
      uncommitted: false,
      binary: false,
      additions: 1,
      deletions: 1,
    },
    {
      path: 'src/notice.js',
      oldPath: null,
      status: 'added',
      uncommitted: true,
      binary: false,
      additions: 2,
      deletions: 0,
    },
  ],
};

const GIT: GitSummary = {
  branch: UPDATE.branch!,
  baseBranch: 'main',
  remote: 'origin',
  remoteUrl: 'https://example.com/bakery/shop.git',
  branchOnRemote: false,
  unpushed: DIFF.commits,
  baseUnpushed: [],
  commits: DIFF.commits,
  baseCheckout: { path: 'C:\\code\\shop', dirty: false },
  uncommitted: 1,
  changedSinceApproval: false,
};

const HOURS: DiffFileContent = {
  path: 'hours.js',
  oldContent: 'old',
  newContent: 'new',
  binary: false,
  tooLarge: false,
};

function text(el: HTMLElement): string {
  return el.textContent?.replace(/\s+/g, ' ') ?? '';
}
function button(el: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
}

describe('DiffPanel', () => {
  let http: HttpTestingController;
  let confirm: ReturnType<typeof vi.fn>;
  let fixture: ComponentFixture<DiffPanel>;
  let el: HTMLElement;
  let changed: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    confirm = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      imports: [DiffPanel],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfirmService, useValue: { confirm } },
      ],
    });
    TestBed.overrideComponent(DiffPanel, {
      remove: { imports: [DiffView] },
      add: { imports: [FakeDiffView] },
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DiffPanel);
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

  async function open(update: Update, diff: UpdateDiff | null, git: GitSummary): Promise<void> {
    fixture.componentRef.setInput('update', update);
    fixture.detectChanges();
    if (diff) (await nextRequest(http, '/api/updates/5/diff')).flush(diff);
    (await nextRequest(http, '/api/updates/5/git')).flush(git);
    if (diff && diff.files.length > 0) {
      const req = await nextRequest(http, (r) => r.url === '/api/updates/5/diff/file');
      expect(req.request.params.get('path')).toBe(diff.files[0]!.path);
      req.flush(HOURS);
    }
  }

  it('lists the changed files and shows the first one in the viewer', async () => {
    await open(UPDATE, DIFF, GIT);
    await until(() => {
      expect(text(el)).toContain('2 files');
      expect(text(el)).toContain('+3');
      expect(text(el)).toContain('1 commit');
      expect(el.querySelector('app-diff-view')?.textContent).toBe('hours.js|old|new');
    });
    expect(el.querySelector('[aria-label="uncommitted"]')).not.toBeNull();

    button(el, 'src/notice.js')!.click();
    const req = await nextRequest(http, (r) => r.url === '/api/updates/5/diff/file');
    expect(req.request.params.get('path')).toBe('src/notice.js');
    req.flush({ ...HOURS, path: 'src/notice.js', oldContent: null, newContent: 'one\ntwo\n' });
    await until(() =>
      expect(el.querySelector('app-diff-view')?.textContent).toBe('src/notice.js||one\ntwo\n'),
    );
  });

  it('commits the uncommitted files; approval waits until then', async () => {
    await open(UPDATE, DIFF, GIT);
    await until(() => expect(button(el, 'Commit 1 file')).toBeDefined());
    expect(button(el, 'Approve code')!.disabled).toBe(true);

    const input = el.querySelector<HTMLInputElement>('#commit-message')!;
    input.value = 'Add the Sunday notice';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(el, 'Commit 1 file')!.click();
    const commit = await nextRequest(http, '/api/updates/5/commit');
    expect(commit.request.body).toEqual({ message: 'Add the Sunday notice' });
    commit.flush(UPDATE);
    await until(() => expect(changed).toHaveBeenCalled());
  });

  it('requests changes with the review comment', async () => {
    const clean = { ...DIFF, files: DIFF.files.map((f) => ({ ...f, uncommitted: false })) };
    await open(UPDATE, clean, { ...GIT, uncommitted: 0 });
    const textarea = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = el.querySelector<HTMLTextAreaElement>('#review-comment');
      if (!found) throw new Error('no review box');
      return found;
    });
    expect(button(el, 'Approve code')!.disabled).toBe(false);
    textarea.value = 'Saturday closes at 13.';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(el, 'Request changes')!.click();
    const req = await nextRequest(http, '/api/updates/5/review/request-changes');
    expect(req.request.body).toEqual({ comment: 'Saturday closes at 13.' });
    req.flush({});
    await until(() => expect(changed).toHaveBeenCalled());
  });

  it('pushes the branch and merges after a confirmation that lists the commits', async () => {
    const clean = { ...DIFF, files: DIFF.files.map((f) => ({ ...f, uncommitted: false })) };
    await open({ ...UPDATE, state: 'ready_to_merge' }, clean, { ...GIT, uncommitted: 0 });
    await until(() => expect(button(el, 'Merge into main')).toBeDefined());
    expect(text(el)).toContain('checked out in C:\\code\\shop');

    button(el, 'Push branch')!.click();
    const push = await nextRequest(http, '/api/updates/5/push');
    expect(push.request.body).toEqual({ target: 'branch' });
    expect(confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: `origin (https://example.com/bakery/shop.git) ← ${UPDATE.branch}`,
        details: [`ccccccc Add Saturday hours`],
      }),
    );
    push.flush({ ...GIT, branchOnRemote: true, unpushed: [], uncommitted: 0 });

    await until(() => expect(button(el, 'Merge into main')!.disabled).toBe(false));
    button(el, 'Merge into main')!.click();
    const merge = await nextRequest(http, '/api/updates/5/merge');
    expect(confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Merge BAK-2 into main?',
        message: expect.stringContaining('git merge --no-ff in C:\\code\\shop'),
      }),
    );
    merge.flush({ ...UPDATE, state: 'merged' });
    await until(() => expect(changed).toHaveBeenCalled());
  });

  it('asks to approve again, instead of merging, when the code changed after approval', async () => {
    const clean = { ...DIFF, files: DIFF.files.map((f) => ({ ...f, uncommitted: false })) };
    const changed = { ...GIT, uncommitted: 0, changedSinceApproval: true };
    await open({ ...UPDATE, state: 'ready_to_merge' }, clean, changed);
    const labels = [...el.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '');
    expect(el.textContent).toContain('The code changed since you approved it');
    expect(labels.some((l) => l.includes('Approve code'))).toBe(true);
    expect(labels.some((l) => l.includes('Merge into'))).toBe(false);
  });

  it('does nothing when a confirmation is cancelled', async () => {
    confirm.mockResolvedValue(false);
    const clean = { ...DIFF, files: DIFF.files.map((f) => ({ ...f, uncommitted: false })) };
    await open({ ...UPDATE, state: 'ready_to_merge' }, clean, { ...GIT, uncommitted: 0 });
    await until(() => expect(button(el, 'Merge into main')).toBeDefined());
    button(el, 'Merge into main')!.click();
    await new Promise((r) => setTimeout(r, 20));
    http.expectNone('/api/updates/5/merge');
  });

  it('after the merge, offers to push the base branch', async () => {
    await open({ ...UPDATE, state: 'merged', worktreePath: null }, null, {
      ...GIT,
      commits: [],
      baseUnpushed: DIFF.commits,
      uncommitted: 0,
    });
    await until(() => expect(button(el, 'Push main')).toBeDefined());
    expect(text(el)).toContain('Merged into main');
    button(el, 'Push main')!.click();
    const push = await nextRequest(http, '/api/updates/5/push');
    expect(push.request.body).toEqual({ target: 'base' });
    push.flush({ ...GIT, baseUnpushed: [] });
    await until(() => expect(text(el)).toContain('main is up to date on origin'));
  });
});
