import { FakeDriver, loadFixture, type FixtureName } from '@factory/engine';
import type { Run, RunDetail, RunEvent, Spec, Update } from '@factory/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { permissionGrants, updates as updatesTable } from '../src/db/schema';
import { PERMISSION_TIMEOUT_MESSAGE } from '../src/runs/run-manager';
import { cleanupTemp, makeApp, makeRepo, tempDir, type TestApp } from './helpers';

let t: TestApp | null = null;

afterEach(async () => {
  await t?.close();
  t = null;
  cleanupTemp();
});

const NODE_RULE = 'Bash(node -e "console.log(40+2)")';

async function approvedUpdate(
  fixtures: FixtureName[],
  permissionTimeoutMs?: number,
): Promise<{ t: TestApp; driver: FakeDriver; update: Update }> {
  // One fixture per process, in order: a later run of the update replays the next one.
  const queue = [...fixtures];
  const driver = new FakeDriver(() => ({ lines: loadFixture(queue.shift() ?? 'text-only') }));
  t = await makeApp(
    undefined,
    driver,
    ':memory:',
    permissionTimeoutMs !== undefined ? { permissionTimeoutMs } : {},
  );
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
  const { id } = (
    await t.call({
      method: 'POST',
      url: `/api/projects/${projectId}/updates`,
      payload: { title: 'Weekend hours', repoId },
    })
  ).json<Update>();
  await t.call({ method: 'POST', url: `/api/updates/${id}/spec/start` });
  const spec = (await t.call({ method: 'GET', url: `/api/updates/${id}/spec` })).json<Spec>();
  const update = (
    await t.call({
      method: 'POST',
      url: `/api/updates/${id}/spec/approve`,
      payload: { hash: spec.hash },
    })
  ).json<Update>();
  return { t, driver, update };
}

async function startRun(t: TestApp, updateId: number): Promise<Run> {
  const res = await t.call({ method: 'POST', url: `/api/updates/${updateId}/run` });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Run>();
}

async function waitFor(
  t: TestApp,
  updateId: number,
  runId: number,
  match: (detail: RunDetail) => boolean,
): Promise<RunDetail> {
  for (let i = 0; i < 300; i++) {
    const detail = (
      await t.call({ method: 'GET', url: `/api/updates/${updateId}/runs/${runId}` })
    ).json<RunDetail>();
    if (match(detail)) return detail;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('The run did not reach the expected point');
}

const has = (type: RunEvent['type']) => (detail: RunDetail) =>
  detail.events.some((e) => e.event.type === type);
const isEnded = (detail: RunDetail) => detail.run.endedAt !== null;
const events = (detail: RunDetail) => detail.events.map((e) => e.event);

function pendingRequest(detail: RunDetail): Extract<RunEvent, { type: 'permission.request' }> {
  const request = events(detail).find((e) => e.type === 'permission.request');
  if (request?.type !== 'permission.request') throw new Error('no permission request');
  return request;
}

describe('automatic permissions setting', () => {
  it('is off by default; on, runs that write code use auto mode and keep the deny rules', async () => {
    const { t, driver, update } = await approvedUpdate(['text-only', 'text-only', 'text-only']);
    const mode = (i: number) => {
      const args = driver.processes[i]!.args;
      return args[args.indexOf('--permission-mode') + 1];
    };
    const first = await startRun(t, update.id);
    await waitFor(t, update.id, first.id, isEnded);
    expect(mode(0)).toBe('acceptEdits');

    const res = await t.call({
      method: 'PATCH',
      url: '/api/settings',
      payload: { autoPermissions: true },
    });
    expect(res.json()).toMatchObject({ autoPermissions: true });

    const fix = await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/review/request-changes`,
      payload: { comment: 'Add Sunday' },
    });
    expect(fix.statusCode, fix.body).toBe(201);
    await waitFor(t, update.id, fix.json<Run>().id, isEnded);
    expect(mode(1)).toBe('auto');

    t.db
      .update(updatesTable)
      .set({ state: 'spec_approved' })
      .where(eq(updatesTable.id, update.id))
      .run();
    const again = await startRun(t, update.id);
    await waitFor(t, update.id, again.id, isEnded);
    expect(mode(2)).toBe('auto');
    // What auto mode does not decide still reaches the user, and git push stays denied.
    expect(driver.processes[2]!.args).toEqual(
      expect.arrayContaining(['--permission-prompt-tool', 'stdio', 'Bash(git push:*)']),
    );
  });
});

describe('permission bridge', () => {
  it('asks the user over stdio and applies an allow; the agent goes on', async () => {
    const { t, driver, update } = await approvedUpdate(['permission-allow']);
    const run = await startRun(t, update.id);
    const asking = await waitFor(t, update.id, run.id, has('permission.request'));
    const request = pendingRequest(asking);
    expect(request).toMatchObject({ tool: 'Bash', rule: NODE_RULE });
    expect(asking.run.status).toBe('running');

    const args = driver.processes[0]!.args;
    expect(args).toEqual(
      expect.arrayContaining(['--permission-prompts', 'host', '--permission-prompt-tool', 'stdio']),
    );

    const answer = await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/runs/${run.id}/permissions/${request.requestId}`,
      payload: { decision: 'allow' },
    });
    expect(answer.statusCode, answer.body).toBe(204);
    // A second answer finds nothing waiting.
    const again = await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/runs/${run.id}/permissions/${request.requestId}`,
      payload: { decision: 'deny' },
    });
    expect(again.statusCode).toBe(409);

    const done = await waitFor(t, update.id, run.id, isEnded);
    expect(done.run.status).toBe('done');
    expect(events(done)).toContainEqual({
      type: 'permission.resolved',
      requestId: request.requestId,
      decision: 'allow',
      by: 'user',
      always: false,
      message: null,
    });
    const reply = driver.processes[0]!.stdin.find((m) => m['type'] === 'control_response');
    expect(reply).toMatchObject({ response: { response: { behavior: 'allow' } } });
  });

  it('sends a denial to the agent', async () => {
    const { t, driver, update } = await approvedUpdate(['permission-deny']);
    const run = await startRun(t, update.id);
    const request = pendingRequest(await waitFor(t, update.id, run.id, has('permission.request')));
    await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/runs/${run.id}/permissions/${request.requestId}`,
      payload: { decision: 'deny', always: true },
    });
    const done = await waitFor(t, update.id, run.id, isEnded);
    expect(events(done)).toContainEqual(
      expect.objectContaining({
        type: 'permission.resolved',
        decision: 'deny',
        by: 'user',
        always: false,
      }),
    );
    const reply = driver.processes[0]!.stdin.find((m) => m['type'] === 'control_response');
    expect(reply).toMatchObject({ response: { response: { behavior: 'deny' } } });
  });

  it('"always" grants the exact rule: later runs allow it without asking', async () => {
    const { t, driver, update } = await approvedUpdate(['permission-allow', 'permission-allow']);
    const first = await startRun(t, update.id);
    const request = pendingRequest(
      await waitFor(t, update.id, first.id, has('permission.request')),
    );
    expect(driver.processes[0]!.args).not.toContain(NODE_RULE);
    const res = await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/runs/${first.id}/permissions/${request.requestId}`,
      payload: { decision: 'allow', always: true },
    });
    expect(res.statusCode, res.body).toBe(204);
    const firstDone = await waitFor(t, update.id, first.id, isEnded);
    expect(events(firstDone)).toContainEqual(
      expect.objectContaining({ type: 'permission.resolved', by: 'user', always: true }),
    );

    // Run the update again (the review flow that does this from the UI comes in M6).
    t.db
      .update(updatesTable)
      .set({ state: 'spec_approved' })
      .where(eq(updatesTable.id, update.id))
      .run();
    const second = await startRun(t, update.id);
    const args = driver.processes[1]!.args;
    const allowed = args.slice(
      args.indexOf('--allowedTools') + 1,
      args.indexOf('--disallowedTools'),
    );
    expect(allowed).toContain(NODE_RULE);

    // The fixture still asks (the recorded CLI did not have the rule): the grant answers it.
    const done = await waitFor(t, update.id, second.id, isEnded);
    expect(done.run.status).toBe('done');
    expect(events(done)).toContainEqual(
      expect.objectContaining({ type: 'permission.resolved', decision: 'allow', by: 'rule' }),
    );
  });

  it('stores no grant when the answer is deny, even with always', async () => {
    const { t, update } = await approvedUpdate(['permission-allow']);
    const run = await startRun(t, update.id);
    const request = pendingRequest(await waitFor(t, update.id, run.id, has('permission.request')));
    expect(request.rule).not.toBeNull();
    // Deny + always is not a grant: nothing is stored.
    await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/runs/${run.id}/permissions/${request.requestId}`,
      payload: { decision: 'deny', always: true },
    });
    await waitFor(t, update.id, run.id, isEnded);
    expect(t.db.select().from(permissionGrants).all()).toEqual([]);
  });

  it('denies a request nobody answers before the timeout, with a message to the agent', async () => {
    const { t, driver, update } = await approvedUpdate(['permission-deny'], 30);
    const run = await startRun(t, update.id);
    const done = await waitFor(t, update.id, run.id, isEnded);
    expect(events(done)).toContainEqual(
      expect.objectContaining({
        type: 'permission.resolved',
        decision: 'deny',
        by: 'timeout',
        message: PERMISSION_TIMEOUT_MESSAGE,
      }),
    );
    const reply = driver.processes[0]!.stdin.find((m) => m['type'] === 'control_response');
    expect(reply).toMatchObject({
      response: { response: { behavior: 'deny', message: PERMISSION_TIMEOUT_MESSAGE } },
    });
  });

  it('cancels a pending request when the user interrupts', async () => {
    const { t, update } = await approvedUpdate(['permission-interrupt']);
    const run = await startRun(t, update.id);
    const request = pendingRequest(await waitFor(t, update.id, run.id, has('permission.request')));
    await t.call({ method: 'POST', url: `/api/updates/${update.id}/runs/${run.id}/interrupt` });
    const waiting = await waitFor(t, update.id, run.id, (d) => d.run.status === 'waiting');
    expect(events(waiting)).toContainEqual(
      expect.objectContaining({
        type: 'permission.resolved',
        requestId: request.requestId,
        by: 'cancelled',
      }),
    );
    const late = await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/runs/${run.id}/permissions/${request.requestId}`,
      payload: { decision: 'allow' },
    });
    expect(late.statusCode).toBe(409);
    await t.call({ method: 'POST', url: `/api/updates/${update.id}/runs/${run.id}/stop` });
    await waitFor(t, update.id, run.id, isEnded);
  });

  it('validates the answer', async () => {
    const { t, update } = await approvedUpdate(['permission-allow']);
    const run = await startRun(t, update.id);
    const request = pendingRequest(await waitFor(t, update.id, run.id, has('permission.request')));
    const url = `/api/updates/${update.id}/runs/${run.id}/permissions/${request.requestId}`;
    expect((await t.call({ method: 'POST', url, payload: { decision: 'maybe' } })).statusCode).toBe(
      400,
    );
    expect(
      (
        await t.call({
          method: 'POST',
          url: `/api/updates/999/runs/${run.id}/permissions/x`,
          payload: { decision: 'allow' },
        })
      ).statusCode,
    ).toBe(404);
    await t.call({ method: 'POST', url, payload: { decision: 'deny' } });
    await waitFor(t, update.id, run.id, isEnded);
  });
});
