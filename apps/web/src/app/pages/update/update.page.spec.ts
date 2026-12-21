import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Run, Spec, Update } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { LIVE_SOCKET_FACTORY, type LiveSocket } from '../../core/live.service';
import { ToastService } from '../../ui/toast';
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
  linkedRepos: [],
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

const SPEC: Spec = {
  content: '# VBA-2: Book by phone\n',
  hash: 'a'.repeat(64),
  approved: false,
  agentDraft: null,
};

const RUN: Run = {
  id: 1,
  updateId: 5,
  kind: 'implement',
  status: 'done',
  sessionId: null,
  model: null,
  claudeVersion: null,
  costUsdEstimate: 0,
  numTurns: 1,
  durationMs: 1000,
  endMessage: null,
  startedAt: '2026-12-17T00:00:00.000Z',
  endedAt: '2026-12-17T00:00:01.000Z',
};

function text(el: HTMLElement): string {
  return el.textContent?.replace(/\s+/g, ' ') ?? '';
}

describe('UpdatePage', () => {
  let http: HttpTestingController;
  let socket: LiveSocket;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [UpdatePage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: LIVE_SOCKET_FACTORY,
          useValue: () =>
            (socket = {
              readyState: 0,
              onopen: null,
              onclose: null,
              onmessage: null,
              send: () => undefined,
              close: () => undefined,
            }),
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  it('starts the spec of an idea', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(BASE);
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);

    const el = fixture.nativeElement as HTMLElement;
    const button = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = [...el.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Write it myself'),
      );
      if (!found) throw new Error('no Write it myself button');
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
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);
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
      agentDraft: null,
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
    const risk = () => el.querySelector<HTMLSelectElement>('#update-risk')!;
    expect(risk().selectedOptions[0]?.textContent?.trim()).toBe('Not set');
    approve.flush({ ...DRAFT, state: 'spec_approved', risk: 'medium' });

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(el)).toContain('Spec approved');
      expect(approveButton()).toBeUndefined();
      expect(risk().value).toBe('medium');
      expect(risk().selectedOptions[0]?.textContent?.trim()).toBe('Medium');
    });
    fixture.destroy();
  });

  it('drafts the spec of an idea with the agent and follows the run', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(BASE);
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);

    const el = fixture.nativeElement as HTMLElement;
    const draft = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = [...el.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Draft with agent'),
      );
      if (!found) throw new Error('no Draft with agent button');
      return found;
    });
    draft.click();
    const req = await nextRequest(http, '/api/updates/5/spec/draft');
    expect(req.request.method).toBe('POST');
    const run: Run = {
      id: 1,
      updateId: 5,
      kind: 'spec',
      status: 'running',
      sessionId: null,
      model: null,
      claudeVersion: null,
      costUsdEstimate: 0,
      numTurns: 0,
      durationMs: null,
      endMessage: null,
      startedAt: '2026-12-17T00:00:00.000Z',
      endedAt: null,
    };
    req.flush({ run, update: DRAFT });
    (await nextRequest(http, '/api/updates/5/spec')).flush(SPEC);

    // The Run tab opens; the spec stays read-only while the agent drafts it.
    (await nextRequest(http, '/api/updates/5/runs')).flush([run]);
    (await nextRequest(http, '/api/updates/5/runs/1')).flush({ run, events: [] });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('#tab-run')?.getAttribute('aria-selected')).toBe('true');
    });
    el.querySelector<HTMLButtonElement>('#tab-spec')!.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(el)).toContain('The agent is drafting this spec');
      expect(el.querySelector<HTMLTextAreaElement>('#spec-editor')?.readOnly).toBe(true);
    });
    fixture.destroy();
  });

  it('shows the questions of the draft and sends the answer', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(DRAFT);
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);
    (await nextRequest(http, '/api/updates/5/spec')).flush({
      ...SPEC,
      agentDraft: { questions: '1. Sundays too?' },
    });

    const el = fixture.nativeElement as HTMLElement;
    const reply = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = el.querySelector<HTMLTextAreaElement>('#spec-reply');
      if (!found) throw new Error('no answer field');
      return found;
    });
    expect(text(el)).toContain('The agent has questions');
    const send = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Send answer'),
    )!;
    expect(send.disabled).toBe(true);
    reply.value = ' Only Saturdays. ';
    reply.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(send.disabled).toBe(false);
    send.click();
    const req = await nextRequest(http, '/api/updates/5/spec/draft');
    expect(req.request.body).toEqual({ reply: 'Only Saturdays.' });
    fixture.destroy();
  });

  it('shows the saved risk, saves a change at once and undoes it when saving fails', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush({ ...BASE, risk: 'medium' });
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);

    const el = fixture.nativeElement as HTMLElement;
    const select = () => el.querySelector<HTMLSelectElement>('#update-risk')!;
    const choose = (value: string) => {
      select().value = value;
      select().dispatchEvent(new Event('change'));
    };
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(select().value).toBe('medium');
    });

    choose('high');
    const patch = await nextRequest(http, '/api/updates/5');
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ risk: 'high' });
    patch.flush({ ...BASE, risk: 'high' });
    const toasts = TestBed.inject(ToastService);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(toasts.toasts().at(-1)?.title).toBe('Risk saved');
    });
    expect(select().value).toBe('high');

    choose('low');
    (await nextRequest(http, '/api/updates/5')).flush(null, { status: 500, statusText: 'Error' });
    await vi.waitFor(() => expect(select().value).toBe('high'));
    fixture.destroy();
  });

  it('opens a merged update in the Merge tab and reads nothing from its worktree', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    // The worktree path is still set while the folder is being deleted.
    (await nextRequest(http, '/api/updates/5')).flush({ ...DRAFT, state: 'merged' });
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);

    const el = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('#tab-merge')?.getAttribute('aria-selected')).toBe('true');
    });
    const tabs = [...el.querySelectorAll('[role=tab]')].map((t) => t.textContent?.trim());
    expect(tabs).toEqual(['Spec', 'Run', 'QA', 'Merge', 'Metrics']);
    http.expectNone('/api/updates/5/spec');
    http.expectNone('/api/updates/5/diff');
    el.querySelector<HTMLButtonElement>('#tab-spec')!.click();
    fixture.detectChanges();
    expect(text(el)).toContain('Read it in main: specs/VBA-2.md');
    fixture.destroy();
  });

  it('moves from QA to the merge step when the last check passes', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush({ ...DRAFT, state: 'qa' });
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);
    const el = fixture.nativeElement as HTMLElement;
    const selected = () => el.querySelector('[role=tab][aria-selected=true]')?.id;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(selected()).toBe('tab-qa');
    });

    const page = fixture.componentInstance as unknown as { refresh(): Promise<void> };
    void page.refresh();
    (await nextRequest(http, '/api/updates/5')).flush({ ...DRAFT, state: 'ready_to_merge' });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(selected()).toBe('tab-merge');
    });
    fixture.destroy();
  });

  it('previews the spec as markdown', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(DRAFT);
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);
    (await nextRequest(http, '/api/updates/5/spec')).flush({
      ...SPEC,
      content: '# VBA-2: Book by phone\n\n## Goal\nCallers book a slot.\n',
    });

    const el = fixture.nativeElement as HTMLElement;
    const preview = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = [...el.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Preview',
      );
      if (!found) throw new Error('no Preview toggle');
      return found;
    });
    preview.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('.md h2')?.textContent).toBe('Goal');
      expect(el.querySelector('#spec-editor')).toBeNull();
    });
    fixture.destroy();
  });

  describe('Metrics tab', () => {
    async function open(update: Update) {
      const fixture = TestBed.createComponent(UpdatePage);
      fixture.componentRef.setInput('id', 5);
      fixture.detectChanges();
      (await nextRequest(http, '/api/updates/5')).flush(update);
      (await nextRequest(http, '/api/updates/5/runs')).flush([]);
      // Let the page choose its first tab.
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      return { fixture, el, tabs: () => [...el.querySelectorAll<HTMLElement>('[role=tab]')] };
    }
    const selected = (el: HTMLElement) => el.querySelector('[role=tab][aria-selected=true]')?.id;

    it('does not exist for an idea', async () => {
      const { fixture, el } = await open(BASE);
      expect(text(el)).toContain('Write it myself');
      expect(el.querySelector('#tab-metrics')).toBeNull();
      fixture.destroy();
    });

    it.each([
      'spec_draft',
      'spec_approved',
      'running',
      'agent_done',
      'in_review',
      'qa',
      'ready_to_merge',
      'merged',
      'discarded',
    ] as const)('is the last tab in %s, and is not opened by the page', async (state) => {
      const { fixture, el, tabs } = await open({ ...DRAFT, state });
      expect(tabs().at(-1)?.id).toBe('tab-metrics');
      expect(selected(el)).toBeDefined();
      expect(selected(el)).not.toBe('tab-metrics');
      fixture.destroy();
    });

    it('is reached with the arrow keys, in both directions', async () => {
      const { fixture, el, tabs } = await open({ ...DRAFT, state: 'ready_to_merge' });
      document.body.append(el);
      expect(tabs().map((t) => t.id)).toEqual([
        'tab-spec',
        'tab-run',
        'tab-diff',
        'tab-qa',
        'tab-merge',
        'tab-metrics',
      ]);
      const press = (key: string) => {
        el.querySelector(`#${selected(el)}`)!.dispatchEvent(new KeyboardEvent('keydown', { key }));
        fixture.detectChanges();
      };
      press('ArrowRight');
      expect(selected(el)).toBe('tab-metrics');
      expect(document.activeElement?.id).toBe('tab-metrics');
      expect(el.querySelector('#tabpanel-metrics app-metrics-panel')).not.toBeNull();
      press('ArrowRight');
      expect(selected(el)).toBe('tab-spec');
      press('ArrowLeft');
      expect(selected(el)).toBe('tab-metrics');
      fixture.destroy();
    });
  });

  describe('total cost', () => {
    const details = (el: HTMLElement) =>
      el.querySelector<HTMLElement>('section[aria-labelledby="details-title"]')!;
    const costValue = (el: HTMLElement) =>
      [...details(el).querySelectorAll('dl > div')]
        .find((d) => d.querySelector('dt')?.textContent?.trim() === 'Cost')
        ?.querySelector<HTMLElement>('dd');

    /** Opens update 5 on the Spec tab; returns once the page has used the list of runs. */
    async function open(runs: Run[]) {
      const fixture = TestBed.createComponent(UpdatePage);
      fixture.componentRef.setInput('id', 5);
      fixture.detectChanges();
      (await nextRequest(http, '/api/updates/5')).flush(DRAFT);
      (await nextRequest(http, '/api/updates/5/runs')).flush(runs);
      // The spec is requested after the runs are handled.
      (await nextRequest(http, '/api/updates/5/spec')).flush(SPEC);
      fixture.detectChanges();
      return { fixture, el: fixture.nativeElement as HTMLElement };
    }

    const runEnded = (run: Run) =>
      socket.onmessage?.(
        new MessageEvent('message', {
          data: JSON.stringify({ type: 'run.changed', topic: 'update:5', run }),
        }),
      );

    it('adds up the runs of every kind and says it is an estimate', async () => {
      const { fixture, el } = await open([
        { ...RUN, id: 1, kind: 'spec', costUsdEstimate: 0.1 },
        { ...RUN, id: 2, kind: 'implement', costUsdEstimate: 1.2 },
        { ...RUN, id: 3, kind: 'fix', costUsdEstimate: 0.3 },
        { ...RUN, id: 4, kind: 'qa_gen', costUsdEstimate: 0.05 },
      ]);
      expect(costValue(el)?.textContent?.trim()).toBe('$1.65 est.');
      expect(costValue(el)?.querySelector('[title]')?.getAttribute('title')).toBe(
        'Estimate at list prices from the CLI; not a bill under a subscription',
      );
      fixture.destroy();
    });

    it('counts runs that failed or were stopped', async () => {
      const { fixture, el } = await open([
        { ...RUN, id: 1, status: 'error', costUsdEstimate: 0.2 },
        { ...RUN, id: 2, status: 'stopped', costUsdEstimate: 0.4 },
        { ...RUN, id: 3, status: 'done', costUsdEstimate: 1 },
      ]);
      expect(costValue(el)?.textContent?.trim()).toBe('$1.60 est.');
      fixture.destroy();
    });

    it('shows no cost without runs, and $0.00 when the runs add up to 0', async () => {
      const none = await open([]);
      expect(text(details(none.el))).toContain('Risk');
      expect(costValue(none.el)).toBeUndefined();
      expect(text(details(none.el))).not.toContain('$0.00');
      none.fixture.destroy();

      const free = await open([RUN]);
      expect(costValue(free.el)?.textContent?.trim()).toBe('$0.00 est.');
      free.fixture.destroy();
    });

    it('updates the total when a run ends', async () => {
      const first: Run = { ...RUN, kind: 'spec', costUsdEstimate: 0.1 };
      const { fixture, el } = await open([first]);
      expect(costValue(el)?.textContent?.trim()).toBe('$0.10 est.');

      const second: Run = { ...RUN, id: 2, costUsdEstimate: 0.25 };
      runEnded(second);
      (await nextRequest(http, '/api/updates/5')).flush(DRAFT);
      (await nextRequest(http, '/api/updates/5/runs')).flush([first, second]);
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(costValue(el)?.textContent?.trim()).toBe('$0.35 est.');
      });
      fixture.destroy();
    });

    it('keeps the last total when the runs cannot be loaded', async () => {
      const run: Run = { ...RUN, costUsdEstimate: 0.1 };
      const { fixture, el } = await open([run]);

      runEnded(run);
      (await nextRequest(http, '/api/updates/5')).flush(DRAFT);
      (await nextRequest(http, '/api/updates/5/runs')).flush(null, {
        status: 500,
        statusText: 'Error',
      });
      // Sent after the failure is handled.
      (await nextRequest(http, '/api/updates/5/spec')).flush(SPEC);
      fixture.detectChanges();
      expect(costValue(el)?.textContent?.trim()).toBe('$0.10 est.');
      fixture.destroy();
    });

    it('does not carry the total, or a late answer, over to another update', async () => {
      const run: Run = { ...RUN, costUsdEstimate: 0.1 };
      const { fixture, el } = await open([run]);
      expect(costValue(el)?.textContent?.trim()).toBe('$0.10 est.');

      runEnded(run);
      (await nextRequest(http, '/api/updates/5')).flush(DRAFT);
      const late = await nextRequest(http, '/api/updates/5/runs');

      fixture.componentRef.setInput('id', 6);
      fixture.detectChanges();
      (await nextRequest(http, '/api/updates/6')).flush({ ...DRAFT, id: 6, key: 'VBA-3' });
      const runs = await nextRequest(http, '/api/updates/6/runs');
      fixture.detectChanges();
      expect(text(el)).toContain('VBA-3');
      expect(costValue(el)).toBeUndefined();

      runs.flush([]);
      (await nextRequest(http, '/api/updates/6/spec')).flush(SPEC);
      late.flush([run]);
      // Let the late answer go through its promise chain.
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      expect(costValue(el)).toBeUndefined();
      fixture.destroy();
    });
  });

  it('shows each linked repo as a chip', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush({
      ...BASE,
      linkedRepos: [
        { repoId: 12, name: 'web', baseBranch: 'main', branch: null, worktreePath: null },
        { repoId: 13, name: 'admin', baseBranch: 'main', branch: null, worktreePath: null },
      ],
    } satisfies Update);
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);

    const el = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      const chips = [...el.querySelectorAll('.facts__linked .chip')].map((c) =>
        c.textContent?.trim(),
      );
      expect(chips).toEqual(['web', 'admin']);
    });
    expect(text(el)).toContain('Also touches');
    fixture.destroy();
  });

  it('changes the linked repos of an idea at once, without its main repo', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(BASE);
    const repo = (id: number, name: string) => ({
      id,
      projectId: 3,
      name,
      path: `C:\\projects\\${name}`,
      baseBranch: 'main',
      setupCommand: null,
      createdAt: BASE.createdAt,
    });
    (await nextRequest(http, '/api/projects/3')).flush({
      id: 3,
      name: 'Bakery',
      keyPrefix: 'VBA',
      createdAt: BASE.createdAt,
      repos: [repo(11, 'api'), repo(12, 'web'), repo(13, 'admin')],
    });
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);

    const el = fixture.nativeElement as HTMLElement;
    const options = () => [...el.querySelectorAll<HTMLLabelElement>('.start .linked__option')];
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(options().map((o) => o.textContent?.trim())).toEqual(['web', 'admin']);
    });
    options()[0]!.querySelector('input')!.click();

    const patch = await nextRequest(http, '/api/updates/5');
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ linkedRepoIds: [12] });
    patch.flush({
      ...BASE,
      linkedRepos: [
        { repoId: 12, name: 'web', baseBranch: 'main', branch: null, worktreePath: null },
      ],
    } satisfies Update);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        [...el.querySelectorAll('.facts__linked .chip')].map((c) => c.textContent?.trim()),
      ).toEqual(['web']);
    });
    expect(options()[0]!.querySelector('input')!.checked).toBe(true);
    fixture.destroy();
  });

  it('unchecks the repo again when saving it fails', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(BASE);
    const repo = (id: number, name: string) => ({
      id,
      projectId: 3,
      name,
      path: `C:\\projects\\${name}`,
      baseBranch: 'main',
      setupCommand: null,
      createdAt: BASE.createdAt,
    });
    (await nextRequest(http, '/api/projects/3')).flush({
      id: 3,
      name: 'Bakery',
      keyPrefix: 'VBA',
      createdAt: BASE.createdAt,
      repos: [repo(11, 'api'), repo(12, 'web')],
    });
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);

    const el = fixture.nativeElement as HTMLElement;
    const box = () => el.querySelector<HTMLInputElement>('.start .linked__option input')!;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(box()).not.toBeNull();
    });
    box().click();
    const patch = await nextRequest(http, '/api/updates/5');
    patch.flush(
      { code: 'conflict', message: 'Only while the update is an idea' },
      { status: 409, statusText: 'Conflict' },
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(box().disabled).toBe(false);
    });
    expect(box().checked).toBe(false);
    fixture.destroy();
  });

  it("says when the project's repos cannot be loaded, and tries again", async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(BASE);
    (await nextRequest(http, '/api/projects/3')).flush(null, {
      status: 500,
      statusText: 'Server Error',
    });
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);
    const el = fixture.nativeElement as HTMLElement;
    const retry = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = [...el.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Try again'),
      );
      if (!found) throw new Error('no Try again button');
      return found;
    });
    expect(text(el)).toContain("Could not load the project's repos");
    retry.click();
    (await nextRequest(http, '/api/projects/3')).flush({
      id: 3,
      name: 'Bakery',
      keyPrefix: 'VBA',
      createdAt: BASE.createdAt,
      repos: [],
    });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(el)).not.toContain("Could not load the project's repos");
    });
    fixture.destroy();
  });

  it('shows no linked repos for a single-repo update', async () => {
    const fixture = TestBed.createComponent(UpdatePage);
    fixture.componentRef.setInput('id', 5);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5')).flush(BASE);
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);
    const el = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(el)).toContain('Callers book a slot.');
    });
    expect(text(el)).not.toContain('Also touches');
    fixture.destroy();
  });
});
