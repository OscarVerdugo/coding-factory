import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { QaChecklist, QaItem, QaState, Update } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { ConfirmService } from '../../ui/confirm';
import { QaPanel } from './qa-panel';

const UPDATE: Update = {
  id: 5,
  projectId: 3,
  repoId: 11,
  repoName: 'shop',
  key: 'BAK-2',
  title: 'Weekend hours',
  notes: '',
  state: 'qa',
  risk: null,
  branch: 'factory/BAK-2-weekend-hours',
  baseBranch: 'main',
  worktreePath: 'C:\\data\\worktrees\\11\\BAK-2',
  specPath: 'specs/BAK-2.md',
  linkedRepos: [],
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
};

const ITEM: QaItem = {
  id: 1,
  title: 'Saturday shows on the home page',
  steps: ['Open index.html', 'Read the hours list'],
  expected: 'Sat 9-14 is listed',
  source: 'criterion',
  risk: 'low',
  status: 'pending',
  note: '',
};
const OTHER: QaItem = { ...ITEM, id: 2, title: 'Print layout', source: 'diff', risk: 'high' };

const CHECKLIST: QaChecklist = {
  items: [ITEM, OTHER],
  generating: false,
  current: true,
  problem: null,
};

function text(el: HTMLElement): string {
  return el.textContent?.replace(/\s+/g, ' ') ?? '';
}
function button(root: Element, label: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim().includes(label) || b.getAttribute('aria-label') === label,
  );
}
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event('input'));
}

describe('QaPanel', () => {
  let http: HttpTestingController;
  let confirm: ReturnType<typeof vi.fn>;
  let fixture: ComponentFixture<QaPanel>;
  let el: HTMLElement;
  let changed: ReturnType<typeof vi.fn<() => void>>;
  let opened: string[];

  beforeEach(() => {
    confirm = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      imports: [QaPanel],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfirmService, useValue: { confirm } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(QaPanel);
    el = fixture.nativeElement as HTMLElement;
    changed = vi.fn<() => void>();
    opened = [];
    fixture.componentInstance.stateChanged.subscribe(() => changed());
    fixture.componentInstance.openTab.subscribe((tab) => opened.push(tab));
  });

  afterEach(() => fixture.destroy());

  async function until(check: () => void): Promise<void> {
    await vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  }

  async function open(update: Update, checklist: QaChecklist): Promise<void> {
    fixture.componentRef.setInput('update', update);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/qa')).flush(checklist);
    await until(() => expect(el.querySelector('.skeleton')).toBeNull());
  }

  const items = () => [...el.querySelectorAll<HTMLElement>('.qa-item')];

  it('lists the checks with their steps, source and risk', async () => {
    await open(UPDATE, CHECKLIST);
    expect(items()).toHaveLength(2);
    expect(text(items()[0]!)).toContain('Saturday shows on the home page');
    expect(items()[0]!.querySelectorAll('.qa-item__steps li')).toHaveLength(2);
    expect(text(items()[0]!)).toContain('Expect Sat 9-14 is listed');
    expect(text(items()[1]!)).toContain('High risk');
    expect(items()[1]!.querySelector('.qa-item__risk--high')).not.toBeNull();
    expect(text(el)).toContain('0/2 passed');
  });

  describe('inline code', () => {
    const codes = (root: Element | null) =>
      [...root!.querySelectorAll('code')].map((c) => c.textContent);
    const withItem = (patch: Partial<QaItem>): QaChecklist => ({
      ...CHECKLIST,
      items: [{ ...ITEM, ...patch }],
    });

    it('shows backtick pairs as code in the title, the steps and the expected result', async () => {
      await open(
        UPDATE,
        withItem({
          title: 'Run `npm test` in the repo',
          steps: ['Open `apps/web/src/main.ts` and `README.md`', 'Read it'],
          expected: 'It prints `ok` twice',
        }),
      );
      const title = el.querySelector('.qa-item__title')!;
      expect(codes(title)).toEqual(['npm test']);
      // Exact text: no backticks and no extra spaces around the code.
      expect(title.textContent).toBe('Run npm test in the repo');
      const steps = el.querySelectorAll('.qa-item__steps li');
      expect(codes(steps[0]!)).toEqual(['apps/web/src/main.ts', 'README.md']);
      expect(steps[0]!.textContent).toBe('Open apps/web/src/main.ts and README.md');
      expect(codes(steps[1]!)).toEqual([]);
      const expected = el.querySelector<HTMLElement>('.qa-item__expected')!;
      expect(codes(expected)).toEqual(['ok']);
      expect(text(expected).trim()).toBe('Expect It prints ok twice');
    });

    it('keeps an unpaired backtick as written', async () => {
      await open(UPDATE, withItem({ title: 'Use the ` key', steps: ['Press ` then `x`'] }));
      const title = el.querySelector('.qa-item__title')!;
      expect(codes(title)).toEqual([]);
      expect(title.textContent).toBe('Use the ` key');
      const step = el.querySelector('.qa-item__steps li')!;
      expect(codes(step)).toEqual([' then ']);
      expect(step.textContent).toBe('Press  then x`');
    });

    it('never renders HTML or other markdown', async () => {
      const raw = '`<b>bold</b>` and <i>x</i> **y**';
      await open(UPDATE, withItem({ title: raw, steps: [raw], expected: raw }));
      expect(el.querySelector('b, i, strong, em')).toBeNull();
      expect(codes(el)).toEqual(['<b>bold</b>', '<b>bold</b>', '<b>bold</b>']);
      for (const selector of ['.qa-item__title', '.qa-item__steps li', '.qa-item__expected']) {
        expect(el.querySelector(selector)!.textContent).toContain('<b>bold</b> and <i>x</i> **y**');
      }
    });

    it('keeps the raw text in the edit form and in the button labels', async () => {
      const title = 'Run `npm test`';
      await open(
        UPDATE,
        withItem({ title, steps: ['Open `a.ts`', 'Read `b.ts`'], expected: 'Prints `ok`' }),
      );
      expect(button(el, `Delete ${title}`)).toBeDefined();
      button(el, `Edit ${title}`)!.click();
      fixture.detectChanges();
      const value = (id: string) =>
        el.querySelector<HTMLInputElement | HTMLTextAreaElement>(id)!.value;
      expect(value('#qa-title-input')).toBe(title);
      expect(value('#qa-steps-input')).toBe('Open `a.ts`\nRead `b.ts`');
      expect(value('#qa-expected-input')).toBe('Prints `ok`');
    });
  });

  it('passes a check; the last pass reports the new state', async () => {
    await open(UPDATE, CHECKLIST);
    button(items()[0]!, 'Pass')!.click();
    const req = await nextRequest(http, '/api/updates/5/qa/items/1/result');
    expect(req.request.body).toEqual({ status: 'passed', note: '' });
    const passed: QaState = {
      checklist: { ...CHECKLIST, items: [{ ...ITEM, status: 'passed' }, OTHER] },
      update: UPDATE,
    };
    req.flush(passed);
    await until(() => expect(text(el)).toContain('1/2 passed'));
    expect(changed).not.toHaveBeenCalled();

    button(items()[1]!, 'Pass')!.click();
    (await nextRequest(http, '/api/updates/5/qa/items/2/result')).flush({
      checklist: {
        ...CHECKLIST,
        items: [
          { ...ITEM, status: 'passed' },
          { ...OTHER, status: 'passed' },
        ],
      },
      update: { ...UPDATE, state: 'ready_to_merge' },
    } satisfies QaState);
    await until(() => expect(changed).toHaveBeenCalledTimes(1));
  });

  it('fails a check only with a note, then sends the failures to the agent', async () => {
    await open(UPDATE, CHECKLIST);
    button(items()[0]!, 'Fail')!.click();
    fixture.detectChanges();
    const mark = button(items()[0]!, 'Mark failed')!;
    expect(mark.disabled).toBe(true);
    type(items()[0]!.querySelector('textarea')!, 'Sat shows 9-13');
    fixture.detectChanges();
    expect(mark.disabled).toBe(false);
    mark.click();
    const req = await nextRequest(http, '/api/updates/5/qa/items/1/result');
    expect(req.request.body).toEqual({ status: 'failed', note: 'Sat shows 9-13' });
    const failed = { ...ITEM, status: 'failed' as const, note: 'Sat shows 9-13' };
    req.flush({ checklist: { ...CHECKLIST, items: [failed, OTHER] }, update: UPDATE });
    await until(() => expect(button(el, 'Send 1 failure to the agent')).toBeDefined());
    expect(text(items()[0]!)).toContain('Sat shows 9-13');

    button(el, 'Send 1 failure to the agent')!.click();
    const send = await nextRequest(http, '/api/updates/5/qa/send-failures');
    expect(confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ details: [`${ITEM.title}: Sat shows 9-13`] }),
    );
    send.flush({ run: {}, update: { ...UPDATE, state: 'running' } });
    await until(() => expect(changed).toHaveBeenCalled());
    expect(opened).toEqual(['run']);
    (await nextRequest(http, '/api/updates/5/qa')).flush(CHECKLIST);
  });

  it('adds a check with one step per line', async () => {
    await open(UPDATE, CHECKLIST);
    button(el, 'Add check')!.click();
    fixture.detectChanges();
    type(el.querySelector<HTMLInputElement>('#qa-title-input')!, 'Print the page');
    type(el.querySelector<HTMLTextAreaElement>('#qa-steps-input')!, 'Open index.html\n\n Print \n');
    fixture.detectChanges();
    el.querySelector<HTMLFormElement>('.qa__form')!.dispatchEvent(new Event('submit'));
    const req = await nextRequest(http, '/api/updates/5/qa/items');
    expect(req.request.body).toEqual({
      title: 'Print the page',
      steps: ['Open index.html', 'Print'],
      expected: '',
      risk: 'low',
    });
    req.flush({
      checklist: { ...CHECKLIST, items: [ITEM, OTHER, { ...ITEM, id: 3, source: 'user' }] },
      update: UPDATE,
    } satisfies QaState);
    await until(() => expect(items()).toHaveLength(3));
    expect(el.querySelector('.qa__form')).toBeNull();
  });

  it('opens the edit form with the check and moves the focus to it', async () => {
    document.body.append(el);
    await open(UPDATE, CHECKLIST);
    button(items()[1]!, 'Edit Print layout')!.click();
    await until(() => expect(document.activeElement?.id).toBe('qa-title-input'));
    expect(el.querySelector<HTMLInputElement>('#qa-title-input')!.value).toBe('Print layout');
  });

  it('shows the writing state while the agent writes the checklist', async () => {
    await open(UPDATE, { items: [], generating: true, current: true, problem: null });
    expect(text(el)).toContain('Writing the checklist');
    expect(button(el, 'Add check')).toBeUndefined();
    button(el, 'Open Run tab')!.click();
    expect(opened).toEqual(['run']);
  });

  it('says why the checklist was not written', async () => {
    const problem = "Claude's usage limit was reached before the agent finished.";
    await open(UPDATE, { items: [], generating: false, current: true, problem });
    expect(text(el)).toContain('The checklist was not written');
    expect(text(el)).toContain(problem);
    expect(text(el)).not.toContain('No manual checks');
  });

  it('finishes QA with no checks only after a confirmation that names the risk', async () => {
    await open(
      { ...UPDATE, risk: 'high' },
      { items: [], generating: false, current: true, problem: null },
    );
    confirm.mockResolvedValueOnce(false);
    button(el, 'Finish QA')!.click();
    await new Promise((r) => setTimeout(r, 20));
    http.expectNone('/api/updates/5/qa/complete');
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('its risk is high') }),
    );
  });

  it('finishes QA with no checks', async () => {
    await open(UPDATE, { items: [], generating: false, current: true, problem: null });
    expect(text(el)).toContain('No manual checks');
    button(el, 'Finish QA')!.click();
    (await nextRequest(http, '/api/updates/5/qa/complete')).flush({
      checklist: { items: [], generating: false, current: true, problem: null },
      update: { ...UPDATE, state: 'ready_to_merge' },
    } satisfies QaState);
    await until(() => expect(changed).toHaveBeenCalled());
  });

  it('warns when the code changed since the checks, and blocks results', async () => {
    await open(UPDATE, { ...CHECKLIST, current: false });
    expect(text(el)).toContain('The code changed since these checks were made');
    expect(button(items()[0]!, 'Pass')!.disabled).toBe(true);
  });

  it('opens the edit form with the risk of the check', async () => {
    await open(UPDATE, CHECKLIST);
    button(el, 'Edit Print layout')!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLSelectElement>('#qa-risk-input')!.value).toBe('high');
  });

  it('regenerates only after a confirmation', async () => {
    await open(UPDATE, CHECKLIST);
    confirm.mockResolvedValueOnce(false);
    button(el, 'Regenerate')!.click();
    await new Promise((r) => setTimeout(r, 20));
    http.expectNone('/api/updates/5/qa/generate');

    button(el, 'Regenerate')!.click();
    const req = await nextRequest(http, '/api/updates/5/qa/generate');
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ tone: 'danger' }));
    req.flush({ run: {}, update: UPDATE });
    (await nextRequest(http, '/api/updates/5/qa')).flush({
      items: [],
      generating: true,
      current: true,
      problem: null,
    });
    await until(() => expect(text(el)).toContain('Writing the checklist'));
  });
});
