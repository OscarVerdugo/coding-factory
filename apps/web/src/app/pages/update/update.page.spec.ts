import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Spec, Update } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { UpdatePage } from './update.page';

const BASE: Update = {
  id: 5,
  projectId: 3,
  repoId: 11,
  repoName: 'api',
  key: 'VBA-2',
  title: 'Book by phone',
  notes: 'Callers book a slot.',
  state: 'idea',
  risk: null,
  branch: null,
  baseBranch: 'main',
  worktreePath: null,
  specPath: null,
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
};

const DRAFT: Update = {
  ...BASE,
  state: 'spec_draft',
  branch: 'factory/VBA-2-book-by-phone',
  worktreePath: 'C:\\data\\worktrees\\11\\VBA-2',
  specPath: 'specs/VBA-2.md',
};

const SPEC: Spec = { content: '# VBA-2: Book by phone\n', hash: 'a'.repeat(64), approved: false };

function text(el: HTMLElement): string {
  return el.textContent?.replace(/\s+/g, ' ') ?? '';
}

describe('UpdatePage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [UpdatePage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
  });

  it('starts the spec of an idea', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(BASE);

    const el = fixture.nativeElement as HTMLElement;
    const button = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = [...el.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Start spec'),
      );
      if (!found) throw new Error('no Start spec button');
      return found;
    });
    expect(text(el)).toContain('Callers book a slot.');
    button.click();

    const start = await nextRequest(http, '/api/updates/5/spec/start');
    expect(start.request.method).toBe('POST');
    start.flush(DRAFT);
    (await nextRequest(http, '/api/updates/5/spec')).flush(SPEC);

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector<HTMLTextAreaElement>('#spec-editor')?.value).toBe(SPEC.content);
      expect(text(el)).toContain('factory/VBA-2-book-by-phone');
    });
    fixture.destroy();
  });

  it('saves edits, then approves the saved hash', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(DRAFT);
    (await nextRequest(http, '/api/updates/5/spec')).flush(SPEC);

    const el = fixture.nativeElement as HTMLElement;
    const editor = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = el.querySelector<HTMLTextAreaElement>('#spec-editor');
      if (!found) throw new Error('no editor');
      return found;
    });
    const approveButton = () =>
      [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Approve spec'));

    editor.value = '# VBA-2\n\n- [ ] books a slot\n';
    editor.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(text(el)).toContain('Unsaved');
    expect(approveButton()?.disabled).toBe(true);
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
    const put = await nextRequest(http, '/api/updates/5/spec');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({ content: '# VBA-2\n\n- [ ] books a slot\n' });
    const saved: Spec = {
      content: '# VBA-2\n\n- [ ] books a slot\n',
      hash: 'b'.repeat(64),
      approved: false,
    };
    put.flush(saved);
    (await nextRequest(http, '/api/updates/5')).flush(DRAFT);

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(approveButton()?.disabled).toBe(false);
    });
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
    approveButton()?.click();

    const approve = await nextRequest(http, '/api/updates/5/spec/approve');
    expect(approve.request.body).toEqual({ hash: 'b'.repeat(64) });
    approve.flush({ ...DRAFT, state: 'spec_approved' });

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(el)).toContain('Spec approved');
      expect(approveButton()).toBeUndefined();
    });
    fixture.destroy();
  });
});
