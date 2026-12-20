import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { FsListResponse } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { FolderPicker } from './folder-picker';

const ROOTS: FsListResponse = {
  path: null,
  parent: null,
  isGitRepo: false,
  truncated: false,
  entries: [{ name: 'C:\\projects', path: 'C:\\projects', isGitRepo: false }],
};

const PROJECTS: FsListResponse = {
  path: 'C:\\projects',
  parent: null,
  isGitRepo: false,
  truncated: false,
  entries: [{ name: 'api', path: 'C:\\projects\\api', isGitRepo: true }],
};

const API: FsListResponse = {
  path: 'C:\\projects\\api',
  parent: 'C:\\projects',
  isGitRepo: true,
  truncated: false,
  entries: [],
};

describe('FolderPicker', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [FolderPicker],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function listRequest(path: string | null) {
    return nextRequest(
      http,
      (req) => req.url === '/api/fs/list' && req.params.get('path') === path,
    );
  }

  async function click(fixture: { detectChanges(): void; nativeElement: unknown }, label: string) {
    await vi.waitFor(() => {
      fixture.detectChanges();
      const button = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
        (b) => b.textContent?.includes(label),
      );
      if (!button) throw new Error(`No button "${label}"`);
      button.click();
    });
  }

  it('browses from the roots into a repo and emits its path', async () => {
    const fixture = TestBed.createComponent(FolderPicker);
    const picked = vi.fn();
    fixture.componentInstance.picked.subscribe(picked);
    fixture.detectChanges();

    (await listRequest(null)).flush(ROOTS);
    await click(fixture, 'C:\\projects');
    (await listRequest('C:\\projects')).flush(PROJECTS);
    await click(fixture, 'api');
    (await listRequest('C:\\projects\\api')).flush(API);
    await click(fixture, 'Add this repo');

    expect(picked).toHaveBeenCalledWith('C:\\projects\\api');
  });

  it('offers to add the repos directly inside a folder that is not a repo', async () => {
    const fixture = TestBed.createComponent(FolderPicker);
    const picked = vi.fn();
    const pickedFolder = vi.fn();
    fixture.componentInstance.picked.subscribe(picked);
    fixture.componentInstance.pickedFolder.subscribe(pickedFolder);
    fixture.detectChanges();

    (await listRequest(null)).flush(ROOTS);
    await click(fixture, 'C:\\projects');
    (await listRequest('C:\\projects')).flush({
      ...PROJECTS,
      entries: [
        { name: 'api', path: 'C:\\projects\\api', isGitRepo: true },
        { name: 'docs', path: 'C:\\projects\\docs', isGitRepo: false },
        { name: 'web', path: 'C:\\projects\\web', isGitRepo: true },
      ],
    });
    await click(fixture, 'Add 2 repos in this folder');

    expect(pickedFolder).toHaveBeenCalledWith('C:\\projects');
    expect(picked).not.toHaveBeenCalled();
  });

  it('keeps "Add this repo" on a repo folder', async () => {
    const fixture = TestBed.createComponent(FolderPicker);
    fixture.detectChanges();
    (await listRequest(null)).flush(ROOTS);
    await click(fixture, 'C:\\projects');
    (await listRequest('C:\\projects')).flush(PROJECTS);
    await click(fixture, 'api');
    (await listRequest('C:\\projects\\api')).flush({
      ...API,
      entries: [{ name: 'sub', path: 'C:\\projects\\api\\sub', isGitRepo: true }],
    });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Add this repo');
    });
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('in this folder');
  });

  it('points to Settings when there are no allowed roots', async () => {
    const fixture = TestBed.createComponent(FolderPicker);
    fixture.detectChanges();
    (await listRequest(null)).flush({ ...ROOTS, entries: [] });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('No allowed roots yet');
    });
  });
});
