import { FakeDriver, loadFixture } from '@factory/engine';
import type { Run, RunDetail, Spec, Update, WsTopicMessage } from '@factory/shared';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db';
import { RUN_ALLOWED_TOOLS } from '../src/runs/permissions';
import { runs as runsTable, updates as updatesTable } from '../src/db/schema';
import { COOKIE, HOST, cleanupTemp, makeApp, makeRepo, tempDir, type TestApp } from './helpers';

interface Setup {
  t: TestApp;
  driver: FakeDriver;
  projectId: number;
  repoId: number;
}

let t: TestApp | null = null;

afterEach(async () => {
  await t?.close();
  t = null;
  cleanupTemp();
});

async function setup(driver: FakeDriver, dbPath?: string): Promise<Setup> {
  t = await makeApp(undefined, driver, dbPath);
  const root = tempDir();
  await t.call({ method: 'PATCH', url: '/api/settings', payload: { allowedRoots: [root] } });
  const projectId = (
    await t.call({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Bakery', keyPrefix: 'BAK' },
    })
  ).json<{ id: number }>().id;
  const repoId = (
    await t.call({
      method: 'POST',
      url: `/api/projects/${projectId}/repos`,
      payload: { path: makeRepo(root, 'shop') },
    })
  ).json<{ id: number }>().id;
  return { t, driver, projectId, repoId };
}

/** Creates an update and takes it to spec_approved. */
async function approvedUpdate(s: Setup, title = 'Show opening hours'): Promise<Update> {
  const created = await s.t.call({
    method: 'POST',
    url: `/api/projects/${s.projectId}/updates`,
    payload: { title, repoId: s.repoId },
  });
  const { id } = created.json<Update>();
  await s.t.call({ method: 'POST', url: `/api/updates/${id}/spec/start` });
  const spec = (await s.t.call({ method: 'GET', url: `/api/updates/${id}/spec` })).json<Spec>();
  const approved = await s.t.call({
    method: 'POST',
    url: `/api/updates/${id}/spec/approve`,
    payload: { hash: spec.hash },
  });
  expect(approved.statusCode, approved.body).toBe(200);
  return approved.json<Update>();
}

async function getUpdate(s: Setup, id: number): Promise<Update> {
  return (await s.t.call({ method: 'GET', url: `/api/updates/${id}` })).json<Update>();
}

async function getRun(s: Setup, updateId: number, runId: number): Promise<RunDetail> {
  return (
    await s.t.call({ method: 'GET', url: `/api/updates/${updateId}/runs/${runId}` })
  ).json<RunDetail>();
}

/** Polls until the run's status matches; runs stream asynchronously. */
async function waitForStatus(
  s: Setup,
  updateId: number,
  runId: number,
  match: (status: Run['status']) => boolean,
): Promise<RunDetail> {
  for (let i = 0; i < 200; i++) {
    const detail = await getRun(s, updateId, runId);
    if (match(detail.run.status)) return detail;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Run did not reach the expected status');
}

const ended = (status: Run['status']) => status !== 'running' && status !== 'waiting';

describe('runs API', () => {
  it('runs an approved update in its worktree and moves it to review', async () => {
    const s = await setup(new FakeDriver({ lines: loadFixture('tools') }));
    const update = await approvedUpdate(s);

    const res = await s.t.call({ method: 'POST', url: `/api/updates/${update.id}/run` });
    expect(res.statusCode, res.body).toBe(201);
    const run = res.json<Run>();
    expect(run).toMatchObject({ kind: 'implement', status: 'running', updateId: update.id });
    expect((await getUpdate(s, update.id)).state).toBe('running');

    const detail = await waitForStatus(s, update.id, run.id, ended);
    expect(detail.run).toMatchObject({
      status: 'done',
      sessionId: '890bdead-3543-4b39-b74b-34fc5effa2fd',
      model: 'claude-haiku-5-5',
      claudeVersion: '2.1.351',
      numTurns: 5,
      endMessage: null,
    });
    expect(detail.run.costUsdEstimate).toBeGreaterThan(0);
    expect(detail.run.endedAt).not.toBeNull();
    expect((await getUpdate(s, update.id)).state).toBe('in_review');

    // Events are stored in order; streaming deltas are not stored.
    const types = detail.events.map((e) => e.event.type);
    expect(types[0]).toBe('user.message');
    expect(types).toContain('tool.call');
    expect(types).toContain('permission.denied');
    expect(types).not.toContain('message.delta');
    expect(types.at(-1)).toBe('run.ended');
    expect(detail.events.map((e) => e.seq)).toEqual(
      [...detail.events.map((e) => e.seq)].sort((a, b) => a - b),
    );

    // The prompt carries the approved spec; the CLI runs in the worktree with the app's rules.
    const first = detail.events[0]!.event;
    expect(first.type === 'user.message' && first.text).toContain(
      `<spec>\n# ${update.key}: Show opening hours`,
    );
    const [process] = s.driver.processes;
    expect(process?.cwd).toBe(update.worktreePath);
    expect(process?.args).toEqual(expect.arrayContaining(['--permission-mode', 'acceptEdits']));
    expect(process?.args[process.args.indexOf('--append-system-prompt') + 1]).toMatch(
      /Never push, merge/,
    );
    // The agent may test and commit, never push (ADR 0004).
    const args = process!.args;
    const allowed = args.slice(args.indexOf('--allowedTools') + 1);
    expect(allowed).toEqual(expect.arrayContaining(['Bash(git commit:*)', 'Bash(npm test:*)']));
    const denied = args.slice(args.indexOf('--disallowedTools') + 1);
    expect(denied).toEqual(expect.arrayContaining(['Bash(git push:*)', 'Bash(git merge:*)']));
    expect(RUN_ALLOWED_TOOLS.some((rule) => /push|merge|reset/.test(rule))).toBe(false);

    const list = (await s.t.call({ method: 'GET', url: `/api/updates/${update.id}/runs` })).json<
      Run[]
    >();
    expect(list.map((r) => r.id)).toEqual([run.id]);
  });

  it('refuses to run before the spec is approved, or when it changed since approval', async () => {
    const s = await setup(new FakeDriver({ lines: loadFixture('text-only') }));
    const created = (
      await s.t.call({
        method: 'POST',
        url: `/api/projects/${s.projectId}/updates`,
        payload: { title: 'Draft only', repoId: s.repoId },
      })
    ).json<Update>();
    const early = await s.t.call({ method: 'POST', url: `/api/updates/${created.id}/run` });
    expect(early.statusCode).toBe(409);

    const update = await approvedUpdate(s);
    writeFileSync(join(update.worktreePath!, update.specPath!), '# edited outside the app\n');
    const changed = await s.t.call({ method: 'POST', url: `/api/updates/${update.id}/run` });
    expect(changed.statusCode).toBe(409);
    expect(changed.json<{ message: string }>().message).toMatch(/changed on disk/);
    expect(s.driver.processes).toHaveLength(0);
  });

  it('interrupt keeps the run open, a message resumes it, stop ends it', async () => {
    const s = await setup(new FakeDriver({ lines: loadFixture('tools'), delayMs: 20 }));
    const update = await approvedUpdate(s);
    const run = (
      await s.t.call({ method: 'POST', url: `/api/updates/${update.id}/run` })
    ).json<Run>();
    const base = `/api/updates/${update.id}/runs/${run.id}`;

    expect((await s.t.call({ method: 'POST', url: `${base}/interrupt` })).statusCode).toBe(204);
    await waitForStatus(s, update.id, run.id, (status) => status === 'waiting');
    expect((await getUpdate(s, update.id)).state).toBe('running');

    const message = await s.t.call({
      method: 'POST',
      url: `${base}/message`,
      payload: { text: 'Keep going.' },
    });
    expect(message.statusCode).toBe(204);
    await waitForStatus(s, update.id, run.id, (status) => status === 'running');

    expect((await s.t.call({ method: 'POST', url: `${base}/stop` })).statusCode).toBe(204);
    const detail = await waitForStatus(s, update.id, run.id, ended);
    expect(detail.run).toMatchObject({
      status: 'stopped',
      endMessage: 'You stopped the run before the agent finished.',
    });
    expect(detail.events.filter((e) => e.event.type === 'user.message')).toHaveLength(2);
    // A run that did not finish leaves the update ready to run again.
    expect((await getUpdate(s, update.id)).state).toBe('spec_approved');

    const late = await s.t.call({
      method: 'POST',
      url: `${base}/message`,
      payload: { text: 'Hello?' },
    });
    expect(late.statusCode).toBe(409);
  });

  it('runs one update per repo at a time and refuses to discard a running update', async () => {
    const s = await setup(new FakeDriver({ lines: loadFixture('tools'), delayMs: 20 }));
    const first = await approvedUpdate(s, 'First');
    const second = await approvedUpdate(s, 'Second');
    const run = (
      await s.t.call({ method: 'POST', url: `/api/updates/${first.id}/run` })
    ).json<Run>();

    const busy = await s.t.call({ method: 'POST', url: `/api/updates/${second.id}/run` });
    expect(busy.statusCode).toBe(409);
    const discard = await s.t.call({ method: 'POST', url: `/api/updates/${first.id}/discard` });
    expect(discard.statusCode).toBe(409);

    await s.t.call({ method: 'POST', url: `/api/updates/${first.id}/runs/${run.id}/stop` });
    await waitForStatus(s, first.id, run.id, ended);
    const next = await s.t.call({ method: 'POST', url: `/api/updates/${second.id}/run` });
    expect(next.statusCode).toBe(201);
  });

  it('validates steer messages and run ownership', async () => {
    const s = await setup(new FakeDriver({ lines: loadFixture('tools'), delayMs: 20 }));
    const update = await approvedUpdate(s);
    const run = (
      await s.t.call({ method: 'POST', url: `/api/updates/${update.id}/run` })
    ).json<Run>();
    const empty = await s.t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/runs/${run.id}/message`,
      payload: { text: '   ' },
    });
    expect(empty.statusCode).toBe(400);
    const wrong = await s.t.call({
      method: 'GET',
      url: `/api/updates/${update.id}/runs/${run.id + 99}`,
    });
    expect(wrong.statusCode).toBe(404);
    await s.t.call({ method: 'POST', url: `/api/updates/${update.id}/runs/${run.id}/stop` });
    await waitForStatus(s, update.id, run.id, ended);
  });

  it('streams run events and run changes to subscribed WebSocket clients', async () => {
    const s = await setup(new FakeDriver({ lines: loadFixture('text-only'), delayMs: 5 }));
    const update = await approvedUpdate(s);
    await s.t.app.ready();

    const messages: WsTopicMessage[] = [];
    let done: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => (done = resolve));
    const ws = await s.t.app.injectWS(
      '/ws',
      { headers: { host: HOST, cookie: COOKIE } },
      {
        onInit: (socket) =>
          socket.on('message', (data) => {
            const message = JSON.parse(String(data)) as WsTopicMessage | { type: 'hello' };
            if (message.type === 'hello') return;
            messages.push(message);
            if (message.type === 'run.changed' && ended(message.run.status)) done();
          }),
      },
    );
    ws.send(JSON.stringify({ type: 'subscribe', topic: `update:${update.id}` }));
    ws.send('not json');
    ws.send(JSON.stringify({ type: 'subscribe', topic: '../etc' }));
    // Let the server register the subscription before the run starts.
    await new Promise((resolve) => setTimeout(resolve, 20));

    await s.t.call({ method: 'POST', url: `/api/updates/${update.id}/run` });
    await finished;
    ws.terminate();

    const events = messages.filter((m) => m.type === 'run.event');
    expect(events.every((m) => m.topic === `update:${update.id}`)).toBe(true);
    const deltas = events.filter((m) => m.event.type === 'message.delta');
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.every((m) => m.seq === null)).toBe(true);
    const stored = events.filter((m) => m.seq !== null).map((m) => m.seq);
    expect(stored).toEqual([...stored].sort((a, b) => a! - b!));
    expect(events.some((m) => m.event.type === 'run.ended')).toBe(true);
    expect(messages.at(-1)).toMatchObject({ type: 'run.changed', run: { status: 'done' } });
  });
});

describe('runs that hit the budget', () => {
  it('keep a message for the user', async () => {
    const s = await setup(new FakeDriver({ lines: loadFixture('budget') }));
    const update = await approvedUpdate(s);
    const run = (
      await s.t.call({ method: 'POST', url: `/api/updates/${update.id}/run` })
    ).json<Run>();
    const detail = await waitForStatus(s, update.id, run.id, ended);
    expect(detail.run.status).toBe('budget');
    expect(detail.run.endMessage).toBe(
      'The run reached its cost limit before the agent finished. Details: Reached maximum budget ($0.0001)',
    );
    expect((await getUpdate(s, update.id)).state).toBe('spec_approved');
  });
});

describe('runs cut by the usage limit', () => {
  it('end as an error with the reason, and the next run continues the session', async () => {
    const queue = ['usage-limit', 'usage-limit', 'text-only'] as const;
    let next = 0;
    const s = await setup(new FakeDriver(() => ({ lines: loadFixture(queue[next++]!) })));
    const update = await approvedUpdate(s);
    const start = async (payload?: object) => {
      const res = await s.t.call({
        method: 'POST',
        url: `/api/updates/${update.id}/run`,
        ...(payload ? { payload } : {}),
      });
      expect(res.statusCode, res.body).toBe(201);
      return waitForStatus(s, update.id, res.json<Run>().id, ended);
    };

    const cut = await start();
    expect(cut.run.status).toBe('error');
    expect(cut.run.endMessage).toMatch(/usage limit was reached .* It resets at /);
    expect((await getUpdate(s, update.id)).state).toBe('spec_approved');

    await start();
    const resumed = s.driver.processes[1]!;
    expect(resumed.args[resumed.args.indexOf('--resume') + 1]).toBe(cut.run.sessionId);
    const prompt = JSON.stringify(resumed.stdin[0]);
    expect(prompt).toContain('do not start over');
    expect(prompt).toContain('<spec>');

    const fresh = await start({ fresh: true });
    expect(s.driver.processes[2]!.args).not.toContain('--resume');
    expect(fresh.run.status).toBe('done');
    expect((await getUpdate(s, update.id)).state).toBe('in_review');
  });
});

describe('runs after a server restart', () => {
  it('ends runs left open and returns their updates to spec_approved', async () => {
    const dbPath = join(tempDir(), 'factory.db');
    const s = await setup(new FakeDriver({ lines: loadFixture('text-only') }), dbPath);
    const update = await approvedUpdate(s);
    await s.t.close();
    t = null;

    // Simulate a crash in the middle of a run.
    const { db, close } = openDb({ path: dbPath, ownerName: 'tester' });
    db.update(updatesTable).set({ state: 'running' }).run();
    db.insert(runsTable)
      .values({ updateId: update.id, kind: 'implement', status: 'running', startedAt: new Date() })
      .run();
    close();

    t = await makeApp(undefined, new FakeDriver({ lines: loadFixture('text-only') }), dbPath);
    const runs = (await t.call({ method: 'GET', url: `/api/updates/${update.id}/runs` })).json<
      Run[]
    >();
    expect(runs[0]).toMatchObject({
      status: 'error',
      endMessage: 'The server stopped during the run. Run the update again to continue.',
    });
    const after = (
      await t.call({ method: 'GET', url: `/api/updates/${update.id}` })
    ).json<Update>();
    expect(after.state).toBe('spec_approved');
  });
});
