import { FakeDriver, loadFixture } from '@factory/engine';
import type { Run, RunDetail, Spec, SpecDraftResponse, Update } from '@factory/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { extractSpec } from '../src/runs/prompts';
import { cleanupTemp, makeApp, makeRepo, tempDir, type TestApp } from './helpers';

let t: TestApp | null = null;

afterEach(async () => {
  await t?.close();
  t = null;
  cleanupTemp();
});

async function setup(driver: FakeDriver): Promise<{ t: TestApp; update: Update }> {
  t = await makeApp(undefined, driver);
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
  const update = (
    await t.call({
      method: 'POST',
      url: `/api/projects/${projectId}/updates`,
      payload: { title: 'Sunday closed notice', repoId, notes: 'Say we are closed on Sundays.' },
    })
  ).json<Update>();
  return { t, update };
}

async function waitForEnd(t: TestApp, updateId: number, runId: number): Promise<RunDetail> {
  for (let i = 0; i < 200; i++) {
    const detail = (
      await t.call({ method: 'GET', url: `/api/updates/${updateId}/runs/${runId}` })
    ).json<RunDetail>();
    if (detail.run.status !== 'running' && detail.run.status !== 'waiting') return detail;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Run did not end');
}

describe('extractSpec', () => {
  it('takes the last <spec> block and ignores text around it', () => {
    expect(extractSpec('Here it is:\n<spec>\n# A\n</spec>\nDone.')).toBe('# A\n');
    expect(extractSpec('<spec>old</spec> then <spec>\n# New\n</spec>')).toBe('# New\n');
    expect(extractSpec('no tags')).toBeNull();
    expect(extractSpec('<spec>   </spec>')).toBeNull();
    expect(extractSpec(null)).toBeNull();
  });
});

describe('Draft with agent', () => {
  it('starts the spec of an idea, runs read-only and saves the drafted spec', async () => {
    const driver = new FakeDriver({ lines: loadFixture('spec-draft') });
    const { t, update } = await setup(driver);

    const res = await t.call({ method: 'POST', url: `/api/updates/${update.id}/spec/draft` });
    expect(res.statusCode, res.body).toBe(201);
    const { run, update: started } = res.json<SpecDraftResponse>();
    expect(run.kind).toBe('spec');
    expect(started).toMatchObject({ state: 'spec_draft', specPath: `specs/${update.key}.md` });

    const detail = await waitForEnd(t, update.id, run.id);
    expect(detail.run).toMatchObject({ status: 'done', endMessage: null });

    // Read-only: plan mode, no edit tools, and the prompt carries the idea and the skeleton.
    const args = driver.processes[0]!.args;
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('plan');
    const denied = args.slice(args.indexOf('--disallowedTools') + 1);
    expect(denied).toEqual(
      expect.arrayContaining(['Edit', 'Write', 'ExitPlanMode', 'Bash(git push:*)']),
    );
    const prompt = detail.events[0]!.event;
    expect(prompt.type === 'user.message' && prompt.text).toContain(
      'Say we are closed on Sundays.',
    );
    expect(prompt.type === 'user.message' && prompt.text).toContain('<current-draft>');

    // The spec in the answer's <spec> tags replaced the skeleton; the update stays a draft.
    const file = readFileSync(join(started.worktreePath!, started.specPath!), 'utf8');
    expect(file.startsWith('# Sunday closed notice in hours.js\n')).toBe(true);
    expect(file).not.toContain('<spec>');
    const spec = (
      await t.call({ method: 'GET', url: `/api/updates/${update.id}/spec` })
    ).json<Spec>();
    expect(spec.content).toBe(file);
    expect(
      (await t.call({ method: 'GET', url: `/api/updates/${update.id}` })).json<Update>().state,
    ).toBe('spec_draft');
  });

  it('keeps the draft and explains why when the answer has no spec', async () => {
    const { t, update } = await setup(new FakeDriver({ lines: loadFixture('text-only') }));
    const { run, update: started } = (
      await t.call({ method: 'POST', url: `/api/updates/${update.id}/spec/draft` })
    ).json<SpecDraftResponse>();
    const before = readFileSync(join(started.worktreePath!, started.specPath!), 'utf8');

    const detail = await waitForEnd(t, update.id, run.id);
    expect(detail.run.status).toBe('done');
    expect(detail.run.endMessage).toBe(
      'The agent finished without a spec in <spec> tags. The draft was not changed.',
    );
    expect(readFileSync(join(started.worktreePath!, started.specPath!), 'utf8')).toBe(before);
  });

  it('locks the spec while the agent drafts it, and refuses other states', async () => {
    const { t, update } = await setup(
      new FakeDriver({ lines: loadFixture('spec-draft'), delayMs: 20 }),
    );
    const { run } = (
      await t.call({ method: 'POST', url: `/api/updates/${update.id}/spec/draft` })
    ).json<SpecDraftResponse>();

    const save = await t.call({
      method: 'PUT',
      url: `/api/updates/${update.id}/spec`,
      payload: { content: '# x\n' },
    });
    expect(save.statusCode).toBe(409);
    const approve = await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/spec/approve`,
      payload: { hash: 'a'.repeat(64) },
    });
    expect(approve.statusCode).toBe(409);
    const discard = await t.call({ method: 'POST', url: `/api/updates/${update.id}/discard` });
    expect(discard.statusCode).toBe(409);
    const again = await t.call({ method: 'POST', url: `/api/updates/${update.id}/spec/draft` });
    expect(again.statusCode).toBe(409);

    await t.call({ method: 'POST', url: `/api/updates/${update.id}/runs/${run.id}/stop` });
    const stopped = await waitForEnd(t, update.id, run.id);
    expect(stopped.run.status).toBe('stopped');
    const runs = (await t.call({ method: 'GET', url: `/api/updates/${update.id}/runs` })).json<
      Run[]
    >();
    expect(runs).toHaveLength(1);
    // Stopping a spec run leaves the update a draft.
    expect(
      (await t.call({ method: 'GET', url: `/api/updates/${update.id}` })).json<Update>().state,
    ).toBe('spec_draft');
  });
});
