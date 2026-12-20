import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Run, RunTotals, Update, UpdateMetrics, WsTopicMessage } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { LiveService } from '../../core/live.service';
import { MetricsPanel } from './metrics-panel';

const UPDATE: Update = {
  id: 5,
  projectId: 3,
  repoId: 11,
  repoName: 'shop',
  key: 'BAK-2',
  title: 'Weekend hours',
  notes: '',
  state: 'merged',
  risk: null,
  branch: 'factory/BAK-2-weekend-hours',
  baseBranch: 'main',
  worktreePath: null,
  specPath: 'specs/BAK-2.md',
  linkedRepos: [],
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
};

const TOTALS: RunTotals = {
  runs: 1,
  costUsdEstimate: 1.2,
  numTurns: 14,
  agentMs: 192_000,
  newTokens: 57_246,
  limitPoints: 1,
  missing: null,
  incomplete: 0,
};
const NO_RUNS: UpdateMetrics['runs'] = {
  kinds: [],
  total: {
    runs: 0,
    costUsdEstimate: 0,
    numTurns: 0,
    agentMs: null,
    newTokens: null,
    limitPoints: null,
    missing: 'not_reached',
    incomplete: 0,
  },
  fixes: 0,
  active: false,
};

const METRICS: UpdateMetrics = {
  skills: [
    { name: 'db-migrations', uses: 2 },
    { name: 'ui-rules', uses: 1 },
  ],
  totalTime: { ms: 7_500_000, missing: null },
  runs: {
    kinds: [
      { kind: 'implement', ...TOTALS },
      {
        kind: 'fix',
        ...TOTALS,
        runs: 2,
        costUsdEstimate: 0.3,
        numTurns: 6,
        agentMs: 45_000,
        newTokens: 3000,
        limitPoints: 2,
      },
    ],
    total: {
      ...TOTALS,
      runs: 3,
      costUsdEstimate: 1.5,
      numTurns: 20,
      agentMs: 237_000,
      newTokens: 60_246,
      limitPoints: 3,
    },
    fixes: 2,
    active: false,
  },
  qa: {
    now: { passed: 4, failed: 0, pending: 0 },
    nowMissing: null,
    finishedWithoutChecks: false,
    failedOnce: 1,
    failedOnceMissing: null,
  },
};

/** An open update with a spec and nothing else. */
const EARLY: UpdateMetrics = {
  skills: [],
  totalTime: { ms: null, missing: 'not_merged' },
  runs: NO_RUNS,
  qa: {
    now: null,
    nowMissing: 'not_reached',
    finishedWithoutChecks: false,
    failedOnce: null,
    failedOnceMissing: 'not_reached',
  },
};

const RUN: Run = {
  id: 9,
  updateId: 5,
  kind: 'fix',
  status: 'done',
  sessionId: 's1',
  model: null,
  claudeVersion: null,
  costUsdEstimate: 0,
  numTurns: 1,
  durationMs: 1000,
  endMessage: null,
  startedAt: '2026-12-17T00:00:00.000Z',
  endedAt: '2026-12-17T00:00:01.000Z',
};

interface Listener {
  onMessage: (m: WsTopicMessage) => void;
  onReconnect?: () => void;
}
class FakeLive {
  readonly listeners = new Map<string, Listener>();
  subscribe(topic: string, listener: Listener): () => void {
    this.listeners.set(topic, listener);
    return () => this.listeners.delete(topic);
  }
}

const clean = (node: Element | null | undefined) =>
  node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('MetricsPanel', () => {
  let http: HttpTestingController;
  let live: FakeLive;
  let fixture: ComponentFixture<MetricsPanel>;
  let el: HTMLElement;

  beforeEach(() => {
    live = new FakeLive();
    TestBed.configureTestingModule({
      imports: [MetricsPanel],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: LiveService, useValue: live },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(MetricsPanel);
    el = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => fixture.destroy());

  const until = (check: () => void) =>
    vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  const show = (update: Update) => {
    fixture.componentRef.setInput('update', update);
    fixture.detectChanges();
  };
  async function open(metrics: UpdateMetrics, update: Update = UPDATE): Promise<void> {
    show(update);
    (await nextRequest(http, '/api/updates/5/metrics')).flush(metrics);
    await until(() => expect(el.querySelector('.figures')).not.toBeNull());
  }
  const figure = (label: string) =>
    clean(
      [...el.querySelectorAll('.figures > div')]
        .find((d) => clean(d.querySelector('dt')) === label)
        ?.querySelector('dd'),
    );
  const rows = () =>
    [...el.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => clean(c)));

  it('shows every figure, and one row per kind plus the total', async () => {
    await open(METRICS);
    expect(figure('Total time')).toBe('2h 5m');
    expect(figure('Agent time')).toBe('3m 57s');
    expect(figure('Fix runs')).toBe('2');
    expect(figure('QA now')).toBe('4 passed, 0 failed');
    expect(figure('Failed at least once')).toBe('1');
    expect(figure('Skills used')).toBe('db-migrations ×2, ui-rules');
    expect(rows()).toEqual([
      ['Implementation', '1', '$1.20 est.', '57,246', '1 pt', '14', '3m 12s'],
      ['Fix', '2', '$0.30 est.', '3,000', '2 pts', '6', '45s'],
      ['Total', '3', '$1.50 est.', '60,246', '3 pts', '20', '3m 57s'],
    ]);
    expect(clean(el)).not.toContain('so far');
    expect(el.querySelector('.callout')).toBeNull();
  });

  it('labels costs as estimates', async () => {
    await open(METRICS);
    const costs = [...el.querySelectorAll('tbody [title]')];
    expect(costs).toHaveLength(3);
    for (const cost of costs) {
      expect(clean(cost)).toMatch(/^\$\d+\.\d\d est\.$/);
      expect(cost.getAttribute('title')).toBe(
        'Estimate at list prices from the CLI; not a bill under a subscription',
      );
    }
    expect(clean(el)).toContain('Costs are estimates at list prices, not a bill.');
  });

  it('says what an old merged update did not record', async () => {
    const lost: RunTotals = {
      ...TOTALS,
      costUsdEstimate: null,
      numTurns: null,
      agentMs: null,
      newTokens: null,
      limitPoints: null,
      missing: 'not_recorded',
      incomplete: 1,
    };
    await open({
      skills: [],
      totalTime: { ms: null, missing: 'not_recorded' },
      runs: { kinds: [{ kind: 'implement', ...lost }], total: lost, fixes: 0, active: false },
      qa: {
        now: null,
        nowMissing: 'not_recorded',
        finishedWithoutChecks: false,
        failedOnce: null,
        failedOnceMissing: 'not_recorded',
      },
    });
    for (const label of ['Total time', 'Agent time', 'QA now', 'Failed at least once']) {
      expect(figure(label), label).toBe('Not recorded');
    }
    const missing = Array<string>(5).fill('Not recorded');
    expect(rows()).toEqual([
      ['Implementation', '1', ...missing],
      ['Total', '1', ...missing],
    ]);
    expect(clean(el)).not.toContain('$0.00');
  });

  it('says what an open update has not reached yet, and has no table without runs', async () => {
    await open(EARLY, { ...UPDATE, state: 'spec_draft' });
    expect(figure('Total time')).toBe('Not merged yet');
    expect(figure('Agent time')).toBe('Not reached yet');
    expect(figure('QA now')).toBe('Not reached yet');
    expect(figure('Failed at least once')).toBe('Not reached yet');
    expect(figure('Skills used')).toBe('None');
    expect(el.querySelector('table')).toBeNull();
    expect(clean(el)).toContain('No agent runs');
    expect(clean(el)).not.toContain('$0.00');
  });

  it('does not say "yet" for a discarded update', async () => {
    await open(EARLY, { ...UPDATE, state: 'discarded' });
    expect(figure('Total time')).toBe('Not merged');
    expect(figure('QA now')).toBe('Not reached');
    expect(clean(el)).not.toContain('yet');
  });

  it('shows pending checks, and QA finished without checks after a reconnect', async () => {
    await open({ ...METRICS, qa: { ...METRICS.qa, now: { passed: 1, failed: 2, pending: 3 } } });
    expect(figure('QA now')).toBe('1 passed, 2 failed, 3 pending');

    live.listeners.get('update:5')!.onReconnect!();
    (await nextRequest(http, '/api/updates/5/metrics')).flush({
      ...METRICS,
      qa: {
        ...METRICS.qa,
        now: { passed: 0, failed: 0, pending: 0 },
        finishedWithoutChecks: true,
        failedOnce: 0,
      },
    });
    await until(() => expect(figure('QA now')).toBe('No checks'));
  });

  it.each([
    [1, '1 run was cut off or stopped. Its time, cost and turns may be missing from the totals.'],
    [
      2,
      '2 runs were cut off or stopped. Their time, cost and turns may be missing from the totals.',
    ],
  ])('notes %i incomplete runs', async (incomplete, note) => {
    await open({
      ...METRICS,
      runs: { ...METRICS.runs, total: { ...METRICS.runs.total, incomplete } },
    });
    expect(clean(el.querySelector('.callout--warn'))).toBe(note);
  });

  it('says the figures are so far during a run, and refreshes when it ends', async () => {
    await open(
      {
        ...METRICS,
        totalTime: { ms: null, missing: 'not_merged' },
        runs: { ...METRICS.runs, active: true },
      },
      { ...UPDATE, state: 'running' },
    );
    expect(clean(el)).toContain('the figures so far');

    const emit = (run: Run) =>
      live.listeners.get('update:5')!.onMessage({ type: 'run.changed', topic: 'update:5', run });
    emit({ ...RUN, status: 'running', endedAt: null });
    http.expectNone('/api/updates/5/metrics');

    emit(RUN);
    const refresh = await nextRequest(http, '/api/updates/5/metrics');
    fixture.detectChanges();
    expect(figure('Fix runs')).toBe('2');
    refresh.flush({ ...METRICS, runs: { ...METRICS.runs, fixes: 3 } });
    await until(() => expect(figure('Fix runs')).toBe('3'));
    expect(clean(el)).not.toContain('so far');
  });

  it('shows a skeleton, then an error that can be retried', async () => {
    show(UPDATE);
    expect(el.querySelector('[aria-busy=true] .skeleton')).not.toBeNull();
    (await nextRequest(http, '/api/updates/5/metrics')).flush(
      { error: 'internal', message: 'Internal server error' },
      { status: 500, statusText: 'Error' },
    );
    await until(() =>
      expect(clean(el.querySelector('[role=alert]'))).toContain('Internal server error'),
    );
    const retry = [...el.querySelectorAll('button')].find((b) => clean(b) === 'Retry')!;
    retry.click();
    fixture.detectChanges();
    expect(el.querySelector('.skeleton')).not.toBeNull();
    (await nextRequest(http, '/api/updates/5/metrics')).flush(METRICS);
    await until(() => expect(figure('Total time')).toBe('2h 5m'));
    expect(el.querySelector('[role=alert]')).toBeNull();
  });

  it('ignores a late answer for the previous update', async () => {
    show(UPDATE);
    const late = await nextRequest(http, '/api/updates/5/metrics');
    show({ ...UPDATE, id: 6 });
    const current = await nextRequest(http, '/api/updates/6/metrics');
    expect([...live.listeners.keys()]).toEqual(['update:6']);
    late.flush(METRICS);
    // Let the late answer go through its promise chain.
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(el.querySelector('.figures')).toBeNull();
    current.flush({ ...METRICS, runs: { ...METRICS.runs, fixes: 7 } });
    await until(() => expect(figure('Fix runs')).toBe('7'));
  });
});
