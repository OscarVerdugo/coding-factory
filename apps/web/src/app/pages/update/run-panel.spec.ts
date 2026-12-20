import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Run, RunDetail, Update, WsTopicMessage } from '@factory/shared';
import { LiveService } from '../../core/live.service';
import { nextRequest } from '../../../testing/http';
import { ConfirmService } from '../../ui/confirm';
import { RunPanel } from './run-panel';

const UPDATE: Update = {
  id: 5,
  projectId: 3,
  repoId: 11,
  repoName: 'shop',
  key: 'BAK-2',
  title: 'Show opening hours',
  notes: '',
  state: 'spec_approved',
  risk: null,
  branch: 'factory/BAK-2-show-opening-hours',
  baseBranch: 'main',
  worktreePath: 'C:\\data\\worktrees\\11\\BAK-2',
  specPath: 'specs/BAK-2.md',
  linkedRepos: [],
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
};

const RUN: Run = {
  id: 9,
  updateId: 5,
  kind: 'implement',
  status: 'running',
  sessionId: 's1',
  model: 'claude-haiku-5-5',
  claudeVersion: '2.1.351',
  costUsdEstimate: 0,
  numTurns: 0,
  durationMs: null,
  endMessage: null,
  startedAt: '2026-12-17T00:00:00.000Z',
  endedAt: null,
};

const at = '2026-12-17T00:00:01.000Z';

class FakeLive {
  listener: ((m: WsTopicMessage) => void) | null = null;
  topic: string | null = null;
  subscribe(topic: string, listener: { onMessage: (m: WsTopicMessage) => void }): () => void {
    this.topic = topic;
    this.listener = listener.onMessage;
    return () => (this.listener = null);
  }
  emit(message: WsTopicMessage): void {
    this.listener?.(message);
  }
}

function text(el: HTMLElement): string {
  return el.textContent?.replace(/\s+/g, ' ') ?? '';
}

function button(el: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
}

describe('RunPanel', () => {
  let http: HttpTestingController;
  let live: FakeLive;
  let confirm: ReturnType<typeof vi.fn>;
  let fixture: ComponentFixture<RunPanel>;
  let el: HTMLElement;

  beforeEach(() => {
    live = new FakeLive();
    confirm = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      imports: [RunPanel],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: LiveService, useValue: live },
        { provide: ConfirmService, useValue: { confirm } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(RunPanel);
    el = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => fixture.destroy());

  async function until(check: () => void): Promise<void> {
    await vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  }

  it('starts a run on an approved update and follows its topic', async () => {
    const changed = vi.fn();
    fixture.componentRef.setInput('update', UPDATE);
    fixture.componentRef.instance.stateChanged.subscribe(changed);
    fixture.detectChanges();
    expect(live.topic).toBe('update:5');
    (await nextRequest(http, '/api/updates/5/runs')).flush([]);

    await until(() => expect(button(el, 'Run agent')).toBeDefined());
    button(el, 'Run agent')!.click();
    const start = await nextRequest(http, '/api/updates/5/run');
    expect(start.request.method).toBe('POST');
    expect(start.request.body).toEqual({ fresh: false });
    start.flush(RUN);
    const detail: RunDetail = {
      run: RUN,
      events: [{ seq: 1, at, event: { type: 'user.message', text: 'Implement BAK-2' } }],
    };
    (await nextRequest(http, '/api/updates/5/runs/9')).flush(detail);

    await until(() => {
      expect(text(el)).toContain('Prompt sent to the agent');
      expect(text(el)).toContain('Running');
      expect(button(el, 'Stop')).toBeDefined();
    });
    expect(changed).toHaveBeenCalled();
  });

  it('says what a finished run was for and what comes next', async () => {
    const spec: Run = { ...RUN, id: 8, kind: 'spec', status: 'done' };
    fixture.componentRef.setInput('update', UPDATE);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([spec]);
    (await nextRequest(http, '/api/updates/5/runs/8')).flush({ run: spec, events: [] });

    await until(() => expect(text(el)).toContain('nothing is implemented yet'));
    expect(text(el)).toContain('Spec draft');
    expect(button(el, 'Run agent')).toBeDefined();
    expect(button(el, 'Run again')).toBeUndefined();

    fixture.componentRef.setInput('update', { ...UPDATE, state: 'in_review' });
    fixture.detectChanges();
    expect(text(el)).toContain('review the changes in the Diff tab');
  });

  it('selects the shown run and names the kind of each one', async () => {
    const failed: Run = { ...RUN, status: 'stopped' };
    const spec: Run = { ...RUN, id: 8, kind: 'spec', status: 'done' };
    fixture.componentRef.setInput('update', UPDATE);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([failed, spec]);
    (await nextRequest(http, '/api/updates/5/runs/9')).flush({ run: failed, events: [] });

    const select = () => el.querySelector<HTMLSelectElement>('#run-select')!;
    await until(() => expect(select()).not.toBeNull());
    expect(button(el, 'Continue')).toBeDefined();
    expect([...select().options].map((o) => text(o).trim())).toEqual([
      '#2 · Implementation · Stopped',
      '#1 · Spec draft · Done',
    ]);
    expect(select().value).toBe('9');

    select().value = '8';
    select().dispatchEvent(new Event('change'));
    (await nextRequest(http, '/api/updates/5/runs/8')).flush({ run: spec, events: [] });
    await until(() => expect(select().value).toBe('8'));
  });

  it('continues an unfinished implementation, or starts over', async () => {
    const cut: Run = { ...RUN, status: 'error', endMessage: "Claude's usage limit was reached." };
    fixture.componentRef.setInput('update', UPDATE);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([cut]);
    (await nextRequest(http, '/api/updates/5/runs/9')).flush({ run: cut, events: [] });
    await until(() => expect(text(el)).toContain('the agent keeps its session'));
    expect(text(el)).toContain("Claude's usage limit was reached.");

    button(el, 'Start over')!.click();
    const fresh = await nextRequest(http, '/api/updates/5/run');
    expect(fresh.request.body).toEqual({ fresh: true });
    fresh.flush({ message: 'busy' }, { status: 409, statusText: 'Conflict' });
    await until(() => expect(button(el, 'Start over')!.disabled).toBe(false));

    button(el, 'Continue')!.click();
    const resumed = await nextRequest(http, '/api/updates/5/run');
    expect(resumed.request.body).toEqual({ fresh: false });
  });

  it('says what the agent is doing, for how long, and warns about the limit', async () => {
    fixture.componentRef.setInput('update', { ...UPDATE, state: 'running' });
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([RUN]);
    (await nextRequest(http, '/api/updates/5/runs/9')).flush({ run: RUN, events: [] });
    await until(() => expect(text(el)).toContain('Running'));

    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    live.emit({
      type: 'run.event',
      topic: 'update:5',
      runId: 9,
      seq: null,
      event: { type: 'activity', kind: 'tool', tool: 'Bash' },
      at: ago(45_500),
    });
    live.emit({
      type: 'run.event',
      topic: 'update:5',
      runId: 9,
      seq: 1,
      event: {
        type: 'limit',
        status: 'warning',
        window: 'five_hour',
        usedPercent: 96,
        resetsAt: new Date(Date.now() + 60_000).toISOString(),
      },
      at: ago(0),
    });
    await until(() => {
      expect(text(el)).toMatch(/Writing a command…\s*4[5-9]s/);
      expect(text(el)).toContain('96% of your 5-hour usage limit is used.');
    });

    live.emit({ type: 'run.changed', topic: 'update:5', run: { ...RUN, status: 'done' } });
    await until(() => expect(text(el)).not.toContain('Writing a command'));
  });

  it('renders live output: streaming text, tool cards, denials and the end', async () => {
    const changed = vi.fn();
    fixture.componentRef.setInput('update', { ...UPDATE, state: 'running' });
    fixture.componentRef.instance.stateChanged.subscribe(changed);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([RUN]);
    (await nextRequest(http, '/api/updates/5/runs/9')).flush({ run: RUN, events: [] });
    await until(() => expect(text(el)).toContain('Running'));

    const event = (
      seq: number | null,
      e: Extract<WsTopicMessage, { type: 'run.event' }>['event'],
    ) => live.emit({ type: 'run.event', topic: 'update:5', runId: 9, seq, event: e, at });
    event(null, { type: 'message.delta', messageId: 'm1', text: 'Reading the ' });
    event(null, { type: 'message.delta', messageId: 'm1', text: 'spec' });
    await until(() => expect(text(el)).toContain('Reading the spec'));

    event(1, {
      type: 'message',
      messageId: 'm1',
      text: 'Reading the spec.',
      parentToolUseId: null,
    });
    event(2, {
      type: 'tool.call',
      id: 't1',
      name: 'Bash',
      input: { command: 'npm test' },
      parentToolUseId: null,
    });
    event(3, {
      type: 'permission.denied',
      toolUseId: 't1',
      tool: 'Bash',
      reason: 'no approval surface',
    });
    await until(() => {
      expect(text(el)).toContain('Reading the spec.');
      expect(text(el)).not.toContain('Reading the specspec');
      expect(text(el)).toContain('npm test');
      expect(text(el)).toContain('Denied');
    });

    live.emit({
      type: 'run.changed',
      topic: 'update:5',
      run: {
        ...RUN,
        status: 'stopped',
        costUsdEstimate: 0.0123,
        numTurns: 2,
        endMessage: 'You stopped the run before the agent finished.',
      },
    });
    await until(() => {
      expect(text(el)).toContain('Stopped');
      expect(text(el)).toContain('$0.01 est.');
      expect(text(el)).toContain('You stopped the run before the agent finished.');
      expect(button(el, 'Stop')).toBeUndefined();
    });
    // The page refreshes itself when a run ends; the panel only reports starts.
    expect(changed).not.toHaveBeenCalled();
  });

  it('sends steer messages and stops after confirmation', async () => {
    fixture.componentRef.setInput('update', { ...UPDATE, state: 'running' });
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([RUN]);
    (await nextRequest(http, '/api/updates/5/runs/9')).flush({ run: RUN, events: [] });

    const input = await vi.waitFor(() => {
      fixture.detectChanges();
      const found = el.querySelector<HTMLTextAreaElement>('#run-message');
      if (!found) throw new Error('no composer');
      return found;
    });
    input.value = 'Use the existing helper.';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(el, 'Send')!.click();
    const message = await nextRequest(http, '/api/updates/5/runs/9/message');
    expect(message.request.body).toEqual({ text: 'Use the existing helper.' });
    message.flush(null);
    await until(() => expect(input.value).toBe(''));

    button(el, 'Stop')!.click();
    const stop = await nextRequest(http, '/api/updates/5/runs/9/stop');
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ tone: 'danger', target: UPDATE.worktreePath }),
    );
    stop.flush(null);
  });

  it('shows the setup command live, with only Stop available', async () => {
    fixture.componentRef.setInput('update', { ...UPDATE, state: 'running' });
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([RUN]);
    (await nextRequest(http, '/api/updates/5/runs/9')).flush({
      run: RUN,
      events: [{ seq: 1, at, event: { type: 'setup.started', command: 'npm ci' } }],
    });

    const details = () => el.querySelector<HTMLDetailsElement>('details.setup')!;
    const composer = () => el.querySelector<HTMLTextAreaElement>('#run-message')!;
    await until(() => {
      expect(text(details())).toContain('Setup');
      expect(text(details())).toContain('npm ci');
      expect(text(details())).toContain('No output yet.');
    });
    expect(details().open).toBe(true);
    expect(details().querySelector('[aria-label="Running"]')).not.toBeNull();
    expect(button(el, 'Interrupt')!.disabled).toBe(true);
    expect(composer().disabled).toBe(true);
    expect(button(el, 'Send')!.disabled).toBe(true);
    expect(text(el)).toContain('The agent starts when it succeeds.');

    const event = (
      seq: number | null,
      e: Extract<WsTopicMessage, { type: 'run.event' }>['event'],
    ) => live.emit({ type: 'run.event', topic: 'update:5', runId: 9, seq, event: e, at });
    event(null, { type: 'setup.output', text: 'added 812 ' });
    event(null, { type: 'setup.output', text: 'packages' });
    await until(() => expect(text(details())).toContain('added 812 packages'));

    button(el, 'Stop')!.click();
    (await nextRequest(http, '/api/updates/5/runs/9/stop')).flush(null);

    event(2, {
      type: 'setup.ended',
      ok: true,
      exitCode: 0,
      durationMs: 12_300,
      error: null,
      output: 'added 812 packages in 12s',
    });
    await until(() => {
      expect(details().open).toBe(false);
      expect(text(details())).toContain('12.3s');
      expect(details().querySelector('[aria-label="Succeeded"]')).not.toBeNull();
      expect(button(el, 'Interrupt')!.disabled).toBe(false);
      expect(composer().disabled).toBe(false);
    });
  });

  it('shows a failed setup open after a reload, with its reason and output', async () => {
    const failed: Run = {
      ...RUN,
      sessionId: null,
      status: 'error',
      endMessage: 'The setup command "npm ci" failed, so the agent did not start.',
    };
    fixture.componentRef.setInput('update', UPDATE);
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([failed]);
    (await nextRequest(http, '/api/updates/5/runs/9')).flush({
      run: failed,
      events: [
        { seq: 1, at, event: { type: 'setup.started', command: 'npm ci' } },
        {
          seq: 2,
          at,
          event: {
            type: 'setup.ended',
            ok: false,
            exitCode: 1,
            durationMs: 900,
            error: 'it exited with code 1',
            output: 'npm error code EUSAGE',
          },
        },
      ],
    });
    await until(() => {
      const details = el.querySelector<HTMLDetailsElement>('details.setup')!;
      expect(details.open).toBe(true);
      expect(details.querySelector('[aria-label="Failed"]')).not.toBeNull();
      expect(text(details)).toContain('900ms');
      expect(text(details)).toContain('it exited with code 1');
      expect(text(details)).toContain('npm error code EUSAGE');
      expect(text(el)).toContain('so the agent did not start');
      expect(button(el, 'Run again')).toBeDefined();
    });
  });

  it('asks for permission and sends the answer; "always" names the update', async () => {
    fixture.componentRef.setInput('update', { ...UPDATE, state: 'running' });
    fixture.detectChanges();
    (await nextRequest(http, '/api/updates/5/runs')).flush([RUN]);
    const detail: RunDetail = {
      run: RUN,
      events: [
        {
          seq: 1,
          at,
          event: {
            type: 'permission.request',
            requestId: 'req-1',
            toolUseId: 'toolu_1',
            tool: 'Bash',
            input: { command: 'node -e "console.log(40+2)"' },
            description: 'Print 40+2 using Node',
            reason: 'This command requires approval',
            rule: 'Bash(node -e "console.log(40+2)")',
          },
        },
      ],
    };
    (await nextRequest(http, '/api/updates/5/runs/9')).flush(detail);

    await until(() => {
      expect(text(el)).toContain('The agent asks to use Bash');
      expect(text(el)).toContain('Needs your answer');
      expect(button(el, 'Always for BAK-2')).toBeDefined();
    });
    button(el, 'Always for BAK-2')!.click();
    const answer = await nextRequest(http, '/api/updates/5/runs/9/permissions/req-1');
    expect(answer.request.body).toEqual({ decision: 'allow', always: true });
    answer.flush(null);

    live.emit({
      type: 'run.event',
      topic: 'update:5',
      runId: 9,
      seq: 2,
      at,
      event: {
        type: 'permission.resolved',
        requestId: 'req-1',
        decision: 'allow',
        by: 'user',
        always: true,
        message: null,
      },
    });
    await until(() => {
      expect(text(el)).toContain('Allowed always');
      expect(text(el)).not.toContain('Needs your answer');
      expect(button(el, 'Allow once')).toBeUndefined();
    });
  });
});
