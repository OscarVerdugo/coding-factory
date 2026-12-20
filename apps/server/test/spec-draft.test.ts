import { FakeDriver, loadFixture } from '@factory/engine';
import type { Run, RunDetail, Spec, SpecDraftResponse, Update } from '@factory/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runs } from '../src/db/schema';
import { extractQa, extractQuestions, extractSpec } from '../src/runs/prompts';
import { WARM_SESSION_MS } from '../src/runs/run-manager';
import { answering } from './flow';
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

describe('extractQa and extractQuestions', () => {
  it('read their own block, with or without a code fence', () => {
    expect(extractQa('Done <qa>{"items":[]}</qa>')).toBe('{"items":[]}');
    expect(extractQa('<qa>\n```json\n{"items":[]}\n```\n</qa>')).toBe('{"items":[]}');
    expect(extractQa('Done')).toBeNull();
    expect(extractQuestions('<spec># A</spec>\n<questions>\n1. Why?\n</questions>')).toBe(
      '1. Why?',
    );
    expect(extractQuestions('<spec># A</spec>')).toBeNull();
  });
});

describe('one session from the spec to the code', () => {
  const SPEC = '<spec>\n# Draft\n\n**Risk:** low\n</spec>';
  const arg = (args: readonly string[], name: string) =>
    args.includes(name) ? args[args.indexOf(name) + 1] : null;

  /** A drafted spec whose agent asked a question. */
  async function drafted() {
    const answers = [`${SPEC}\n<questions>\n1. Sundays too?\n</questions>`, SPEC, 'Done.'];
    let started = 0;
    const driver = new FakeDriver(() => ({
      lines: answering(loadFixture('text-only'), answers[started++] ?? 'Done.'),
    }));
    const { t, update } = await setup(driver);
    const url = `/api/updates/${update.id}`;
    const draft = async (payload: object = {}) => {
      const res = await t.call({ method: 'POST', url: `${url}/spec/draft`, payload });
      expect(res.statusCode, res.body).toBe(201);
      return waitForEnd(t, update.id, res.json<SpecDraftResponse>().run.id);
    };
    const spec = async () => (await t.call({ method: 'GET', url: `${url}/spec` })).json<Spec>();
    const implement = async (payload: object = {}) => {
      const { hash } = await spec();
      await t.call({ method: 'POST', url: `${url}/spec/approve`, payload: { hash } });
      const res = await t.call({ method: 'POST', url: `${url}/run`, payload });
      expect(res.statusCode, res.body).toBe(201);
      await waitForEnd(t, update.id, res.json<Run>().id);
    };
    const cool = () =>
      t.db
        .update(runs)
        .set({ endedAt: new Date(Date.now() - WARM_SESSION_MS - 1000) })
        .run();
    const first = await draft();
    return { t, driver, url, draft, spec, implement, cool, sessionId: first.run.sessionId };
  }

  it('shows the questions, and the answer goes on in the same session', async () => {
    const { driver, draft, spec, sessionId } = await drafted();
    expect((await spec()).agentDraft).toEqual({ questions: '1. Sundays too?' });

    await draft({ reply: 'Only Saturdays.' });
    const { args, stdin } = driver.processes[1]!;
    expect(arg(args, '--resume')).toBe(sessionId);
    expect(JSON.stringify(stdin[0])).toContain('Only Saturdays.');
    expect((await spec()).agentDraft).toEqual({ questions: null });
  });

  it('the code continues the session with the same mode, tools, model and instructions', async () => {
    const { driver, implement, sessionId, spec } = await drafted();
    await implement();
    const [plan, code] = driver.processes.map((p) => p.args);
    expect(arg(code!, '--resume')).toBe(sessionId);
    // Any difference here would lose the prompt cache (ADR 0010).
    for (const name of [
      '--permission-mode',
      '--tools',
      '--model',
      '--setting-sources',
      '--append-system-prompt',
    ]) {
      expect(arg(code!, name), name).not.toBeNull();
      expect(arg(code!, name), name).toBe(arg(plan!, name));
    }
    expect(JSON.stringify(driver.processes[1]!.stdin[0])).toContain('you may edit files');
    expect((await spec()).agentDraft).toBeNull();
  });

  it('starts a new session when the cache is cold or the user asks for a fresh one', async () => {
    const cold = await drafted();
    cold.cool();
    await cold.draft({ reply: 'Only Saturdays.' });
    const { args, stdin } = cold.driver.processes[1]!;
    expect(args).not.toContain('--resume');
    const prompt = JSON.stringify(stdin[0]);
    expect(prompt).toContain('Only Saturdays.');
    expect(prompt).toContain('1. Sundays too?');
    expect(prompt).toContain('<current-draft>');
    cold.cool();
    await cold.implement();
    expect(cold.driver.processes[2]!.args).not.toContain('--resume');
    await cold.t.close();

    const fresh = await drafted();
    await fresh.implement({ fresh: true });
    expect(fresh.driver.processes[1]!.args).not.toContain('--resume');
  });

  it('refuses an answer when there is no draft', async () => {
    const { t, update } = await setup(new FakeDriver({ lines: loadFixture('spec-draft') }));
    const res = await t.call({
      method: 'POST',
      url: `/api/updates/${update.id}/spec/draft`,
      payload: { reply: 'Yes' },
    });
    expect(res.statusCode).toBe(409);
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

    // Read-only by rules, in the mode of the code runs; the prompt has the idea and the skeleton.
    const args = driver.processes[0]!.args;
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('acceptEdits');
    expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none');
    const denied = args.slice(args.indexOf('--disallowedTools') + 1);
    expect(denied).toEqual(
      expect.arrayContaining(['Edit(//**)', 'Write(//**)', 'Bash(node:*)', 'Bash(git push:*)']),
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
