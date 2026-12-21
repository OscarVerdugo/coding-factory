import { FakeDriver, loadFixture } from '@factory/engine';
import type { Chat, ChatDetail, ChatTurn, Update, UpdateListItem } from '@factory/shared';
import { eq } from 'drizzle-orm';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHAT_RESTART_MESSAGE,
  CHAT_SESSION_GONE_MESSAGE,
  ChatManager,
} from '../src/chats/chat-manager';
import { chatPrompt, namedRepoIds, splitAnswer } from '../src/chats/prompts';
import { chatTurns, chats, projects } from '../src/db/schema';
import { TopicHub } from '../src/runs/hub';
import { answering, get, post } from './flow';
import { cleanupTemp, COOKIE, HOST, makeApp, makeRepo, tempDir, type TestApp } from './helpers';

const IDEAS = [
  { title: 'Show opening hours', notes: 'On the home page.', risk: 'low' },
  { title: 'Take orders online', notes: 'With payments.', risk: 'high' },
];
const WITH_IDEAS = `Start with the hours.\n\n<updates>${JSON.stringify(IDEAS)}</updates>`;

/** What `claude` 2.1.353 prints for `--resume` with a session it does not have. */
const SESSION_GONE = JSON.stringify({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  num_turns: 0,
  duration_ms: 0,
  total_cost_usd: 0,
  usage: {},
  modelUsage: {},
  errors: ['No conversation found with session ID: 00000000-0000-4000-8000-000000000000'],
});

describe('splitAnswer', () => {
  it('takes the suggested updates out of the answer', () => {
    expect(splitAnswer(WITH_IDEAS)).toEqual({
      text: 'Start with the hours.',
      proposals: IDEAS.map((idea) => ({ ...idea, repos: [] })),
    });
  });

  it('accepts a code fence and keeps the text after the block', () => {
    const answer = 'One.\n<updates>\n```json\n[{"title":"A"}]\n```\n</updates>\nTwo.';
    expect(splitAnswer(answer)).toEqual({
      text: 'One.\n\nTwo.',
      proposals: [{ title: 'A', notes: '', risk: null, repos: [] }],
    });
  });

  it('keeps a suggestion whose repos are not a list, without its repos', () => {
    const answer = 'Hi <updates>[{"title":"A","repos":"api"},{"title":"B","repos":[1]}]</updates>';
    expect(splitAnswer(answer).proposals).toEqual([
      { title: 'A', notes: '', risk: null, repos: [] },
      { title: 'B', notes: '', risk: null, repos: [] },
    ]);
  });

  it('keeps the repos the agent names', () => {
    const answer = 'Hi <updates>[{"title":"A","repos":["api","admin"]}]</updates>';
    expect(splitAnswer(answer).proposals).toEqual([
      { title: 'A', notes: '', risk: null, repos: ['api', 'admin'] },
    ]);
  });

  it.each([
    ['broken JSON', 'Hi <updates>[{</updates>'],
    ['a title that is too long', `Hi <updates>[{"title":"${'a'.repeat(121)}"}]</updates>`],
    ['no block', 'Hi'],
  ])('keeps the whole answer with %s', (_name, answer) => {
    expect(splitAnswer(answer)).toEqual({ text: answer, proposals: [] });
  });
});

describe('chatPrompt', () => {
  it('is only the text of the user when nothing changed', () => {
    expect(chatPrompt('Hello', [], false)).toBe('Hello');
  });

  const repos = [
    { name: 'shop', current: true },
    { name: 'api', current: false },
  ];

  it('names the repos of the project at the start of a session', () => {
    expect(chatPrompt('Hello', [], true, repos)).toBe(
      'Hello\n\n<project-repos>\nThe repos of this project:\n- shop (this conversation)\n- api\n</project-repos>',
    );
  });

  it('does not name the repos of a single-repo project', () => {
    expect(chatPrompt('Hello', [], true, [repos[0]!])).toBe('Hello');
  });

  it('names them again later when it is given them', () => {
    expect(chatPrompt('Hello', [], false, repos)).toContain('The repos of this project now:');
  });
});

describe('namedRepoIds', () => {
  const repos = [
    { id: 1, name: 'shop' },
    { id: 2, name: 'api' },
    { id: 3, name: 'Admin' },
  ];

  it('finds the repos by name, without case, once each', () => {
    expect(namedRepoIds(['admin', 'api', 'API'], repos, 1)).toEqual([3, 2]);
  });

  it("drops unknown names and the chat's own repo", () => {
    expect(namedRepoIds(['shop', 'billing'], repos, 1)).toEqual([]);
  });

  it('drops a name that two repos share', () => {
    expect(namedRepoIds(['api'], [...repos, { id: 4, name: 'api' }], 1)).toEqual([]);
  });
});

describe('project chats', () => {
  let t: TestApp;
  let driver: FakeDriver;
  let projectId: number;
  let repoId: number;
  let repoPath: string;
  let answers: string[];
  let delayMs: number;
  let gone: boolean;

  beforeEach(async () => {
    answers = [];
    delayMs = 0;
    gone = false;
    driver = new FakeDriver(() => ({
      lines: gone
        ? [SESSION_GONE]
        : answering(loadFixture('text-only'), answers.shift() ?? 'Hello.'),
      delayMs,
    }));
    t = await makeApp(undefined, driver);
    const root = tempDir();
    repoPath = makeRepo(root, 'shop');
    await t.call({ method: 'PATCH', url: '/api/settings', payload: { allowedRoots: [root] } });
    projectId = (await post(t, '/api/projects', { name: 'Bakery', keyPrefix: 'BAK' })).json<{
      id: number;
    }>().id;
    repoId = (await post(t, `/api/projects/${projectId}/repos`, { path: repoPath })).json<{
      id: number;
    }>().id;
  });

  afterEach(async () => {
    await t.close();
    cleanupTemp();
  });

  async function start(text = 'What should we do next?'): Promise<ChatDetail> {
    const res = await post(t, `/api/projects/${projectId}/chats`, { repoId, text });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<ChatDetail>();
  }

  async function settled(chatId: number): Promise<ChatDetail> {
    for (let i = 0; i < 300; i++) {
      const chat = await get<ChatDetail>(t, `/api/chats/${chatId}`);
      if (!chat.active) return chat;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the chat did not settle');
  }

  const prompt = (n: number) =>
    (driver.processes[n]!.stdin[0] as { message: { content: string } }).message.content;

  it('answers in the repo without being able to change it', async () => {
    const started = await start();
    expect(started).toMatchObject({ title: 'What should we do next?', active: true });
    expect(started.turns).toHaveLength(1);
    const chat = await settled(started.id);
    expect(chat.turns[0]).toMatchObject({ status: 'done', answer: 'Hello.', endMessage: null });
    expect(chat.turns[0]!.costUsdEstimate).toBeGreaterThan(0);
    expect(chat.turns[0]!.newTokens).toBeGreaterThan(0);
    expect(chat.costUsdEstimate).toBe(chat.turns[0]!.costUsdEstimate);

    const { args, cwd } = driver.processes[0]!;
    expect(cwd).toBe(repoPath);
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('plan');
    expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none');
    const tools = args[args.indexOf('--tools') + 1]!.split(',');
    expect(tools).toEqual(['Read', 'Grep', 'Glob']);
    expect(args).not.toContain('--allowedTools');
    expect(args.slice(args.indexOf('--disallowedTools') + 1)).toEqual(
      expect.arrayContaining(['Bash', 'Edit', 'Write', 'Agent']),
    );
  });

  it('goes on in a new session when Claude no longer has the old one', async () => {
    const { id } = await start('First question');
    await settled(id);
    gone = true;
    await post(t, `/api/chats/${id}/messages`, { text: 'And then?' });
    const failed = (await settled(id)).turns[1]!;
    expect(failed).toMatchObject({ status: 'error', endMessage: CHAT_SESSION_GONE_MESSAGE });

    gone = false;
    await post(t, `/api/chats/${id}/messages`, { text: 'And then?' });
    expect((await settled(id)).turns[2]).toMatchObject({ status: 'done' });
    expect(driver.processes[2]!.args).not.toContain('--resume');
    expect(prompt(2)).toContain('User: First question\n\nYou: Hello.');
  });

  it('closes the turn when the agent cannot start', async () => {
    const start = vi.spyOn(driver, 'start').mockImplementation(() => {
      throw new Error('spawn UNKNOWN');
    });
    const res = await post(t, `/api/projects/${projectId}/chats`, { repoId, text: 'Hi' });
    expect(res.statusCode).toBe(201);
    const chat = res.json<ChatDetail>();
    expect(chat).toMatchObject({ active: false, turns: [{ status: 'error' }] });
    expect(chat.turns[0]!.endMessage).toContain('spawn UNKNOWN');
    start.mockRestore();
    expect((await post(t, `/api/chats/${chat.id}/messages`, { text: 'Hi' })).statusCode).toBe(201);
    expect((await settled(chat.id)).turns[1]).toMatchObject({ status: 'done' });
  });

  it('tells the agent the updates, then only what changed, in the same session', async () => {
    await post(t, `/api/projects/${projectId}/updates`, { title: 'Old idea', repoId });
    const { id } = await start();
    await settled(id);
    expect(prompt(0)).toContain('- BAK-1 (idea): Old idea');

    const stored = t.db.select().from(chats).where(eq(chats.id, id)).get()!;
    expect(stored.sessionId).not.toBeNull();
    const sent = await post(t, `/api/chats/${id}/messages`, { text: 'And then?' });
    expect(sent.statusCode, sent.body).toBe(201);
    await settled(id);
    const { args } = driver.processes[1]!;
    expect(args[args.indexOf('--resume') + 1]).toBe(stored.sessionId);
    expect(prompt(1)).not.toContain('The updates of this project');
  });

  it('creates a suggested update once, with its notes and risk', async () => {
    answers = [WITH_IDEAS];
    const chat = await settled((await start()).id);
    const turn = chat.turns[0]!;
    expect(turn.answer).toBe('Start with the hours.');
    expect(turn.proposals).toEqual(
      IDEAS.map((idea) => ({ ...idea, linkedRepoIds: [], update: null })),
    );
    const list = `/api/projects/${projectId}/updates`;
    expect(await get<Update[]>(t, list)).toEqual([]);

    const url = `/api/chats/${chat.id}/turns/${turn.id}/proposals/1`;
    const created = await post(t, url);
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json<Update>()).toMatchObject({
      key: 'BAK-1',
      title: 'Take orders online',
      notes: 'With payments.',
      risk: 'high',
      state: 'idea',
    });
    expect((await post(t, url)).statusCode).toBe(409);
    expect((await get<UpdateListItem[]>(t, list)).map((u) => u.key)).toEqual(['BAK-1']);
    const after = await get<ChatDetail>(t, `/api/chats/${chat.id}`);
    expect(after.turns[0]!.proposals.map((p) => p.update?.key ?? null)).toEqual([null, 'BAK-1']);
    expect((await post(t, `/api/chats/${chat.id}/turns/${turn.id}/proposals/9`)).statusCode).toBe(
      404,
    );
  });

  describe('in a project with more repos', () => {
    let apiId: number;
    let adminId: number;
    let root: string;

    beforeEach(async () => {
      root = tempDir();
      await t.call({
        method: 'PATCH',
        url: '/api/settings',
        payload: { allowedRoots: [dirname(repoPath), root] },
      });
      const add = async (name: string) =>
        (await post(t, `/api/projects/${projectId}/repos`, { path: makeRepo(root, name) })).json<{
          id: number;
        }>().id;
      apiId = await add('api');
      adminId = await add('admin');
    });

    const nextNumber = () =>
      t.db.select().from(projects).where(eq(projects.id, projectId)).get()!.nextNumber;

    it('tells the agent the repos, and keeps the ones it names', async () => {
      const idea = {
        title: 'Show hours',
        notes: '',
        risk: 'low',
        repos: ['API', 'billing', 'shop'],
      };
      answers = [`Do it.\n<updates>${JSON.stringify([idea, { title: 'Alone' }])}</updates>`];
      const chat = await settled((await start()).id);
      expect(prompt(0)).toContain(
        '<project-repos>\nThe repos of this project:\n- shop (this conversation)\n- api\n- admin\n</project-repos>',
      );
      const [first, second] = chat.turns[0]!.proposals;
      expect(first!.linkedRepoIds).toEqual([apiId]);
      expect(second!.linkedRepoIds).toEqual([]);

      const base = `/api/chats/${chat.id}/turns/${chat.turns[0]!.id}/proposals`;
      const made = await post(t, `${base}/0`);
      expect(made.statusCode, made.body).toBe(201);
      expect(made.json<Update>().linkedRepos.map((r) => r.name)).toEqual(['api']);
    });

    it('tells the agent the repos again after one is added, not on every message', async () => {
      // Repo timestamps are in seconds: a repo of the same second as a message counts as new.
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const chat = await settled((await start()).id);
      await post(t, `/api/chats/${chat.id}/messages`, { text: 'And then?' });
      await settled(chat.id);
      expect(prompt(1)).not.toContain('<project-repos>');

      await new Promise((resolve) => setTimeout(resolve, 1100));
      await post(t, `/api/projects/${projectId}/repos`, { path: makeRepo(root, 'billing') });
      await post(t, `/api/chats/${chat.id}/messages`, { text: 'Now?' });
      await settled(chat.id);
      expect(prompt(2)).toContain('The repos of this project now:');
      expect(prompt(2)).toContain('- billing');
    });

    it("creates the update with the user's repos instead of the agent's", async () => {
      answers = [`Do it.\n<updates>[{"title":"A","repos":["api"]}]</updates>`];
      const chat = await settled((await start()).id);
      const url = `/api/chats/${chat.id}/turns/${chat.turns[0]!.id}/proposals/0`;

      const before = nextNumber();
      const refused = await post(t, url, { linkedRepoIds: [repoId] });
      expect(refused.statusCode).toBe(400);
      expect(nextNumber()).toBe(before);

      const made = await post(t, url, { linkedRepoIds: [adminId, apiId] });
      expect(made.statusCode, made.body).toBe(201);
      expect(made.json<Update>().linkedRepos.map((r) => r.name)).toEqual(['admin', 'api']);
    });

    it('leaves out a named repo that was removed from the project', async () => {
      answers = [`Do it.\n<updates>[{"title":"A","repos":["admin"]}]</updates>`];
      const chat = await settled((await start()).id);
      expect(chat.turns[0]!.proposals[0]!.linkedRepoIds).toEqual([adminId]);
      expect((await t.call({ method: 'DELETE', url: `/api/repos/${adminId}` })).statusCode).toBe(
        204,
      );
      const made = await post(t, `/api/chats/${chat.id}/turns/${chat.turns[0]!.id}/proposals/0`);
      expect(made.statusCode, made.body).toBe(201);
      expect(made.json<Update>().linkedRepos).toEqual([]);
    });
  });

  it('takes one message at a time, and can be stopped and deleted', async () => {
    delayMs = 200;
    const { id } = await start();
    expect((await post(t, `/api/chats/${id}/messages`, { text: 'Hey' })).statusCode).toBe(409);
    expect((await t.call({ method: 'DELETE', url: `/api/chats/${id}` })).statusCode).toBe(409);
    const project = await t.call({ method: 'DELETE', url: `/api/projects/${projectId}` });
    expect(project.statusCode).toBe(409);

    expect((await post(t, `/api/chats/${id}/stop`)).statusCode).toBe(204);
    const chat = await get<ChatDetail>(t, `/api/chats/${id}`);
    expect(chat).toMatchObject({ active: false, turns: [{ status: 'stopped' }] });
    expect((await post(t, `/api/chats/${id}/stop`)).statusCode).toBe(409);

    expect((await t.call({ method: 'DELETE', url: `/api/chats/${id}` })).statusCode).toBe(204);
    expect(await get<Chat[]>(t, `/api/projects/${projectId}/chats`)).toEqual([]);
  });

  it('sends the answer live', async () => {
    delayMs = 20;
    const { id } = await start();
    const messages: { type: string; turn?: ChatTurn }[] = [];
    const ws = await t.app.injectWS('/ws', { headers: { host: HOST, cookie: COOKIE } });
    ws.on('message', (data: Buffer) => {
      messages.push(JSON.parse(data.toString('utf8')) as { type: string });
    });
    ws.send(JSON.stringify({ type: 'subscribe', topic: `chat:${id}` }));
    await settled(id);
    await expect
      .poll(() => messages.filter((m) => m.type === 'chat.turn').at(-1)?.turn)
      .toMatchObject({ status: 'done', answer: 'Hello.' });
    ws.terminate();
  });

  it('says that the server stopped when a turn was left open', async () => {
    const { id } = await start();
    await settled(id);
    t.db.update(chatTurns).set({ status: 'running', endedAt: null }).run();
    new ChatManager(t.db, driver, new TopicHub()).recover();
    expect((await get<ChatDetail>(t, `/api/chats/${id}`)).turns[0]).toMatchObject({
      status: 'error',
      endMessage: CHAT_RESTART_MESSAGE,
    });
  });

  it('refuses a repo of another project, a repo outside the roots and an unknown chat', async () => {
    const other = (await post(t, '/api/projects', { name: 'Other', keyPrefix: 'OTH' })).json<{
      id: number;
    }>().id;
    const body = { repoId, text: 'Hi' };
    expect((await post(t, `/api/projects/${other}/chats`, body)).statusCode).toBe(400);
    expect((await post(t, '/api/projects/99/chats', body)).statusCode).toBe(404);
    expect((await t.call({ method: 'GET', url: '/api/chats/99' })).statusCode).toBe(404);

    await t.call({
      method: 'PATCH',
      url: '/api/settings',
      payload: { allowedRoots: [tempDir()] },
    });
    expect((await post(t, `/api/projects/${projectId}/chats`, body)).statusCode).toBe(403);
    expect(await get<Chat[]>(t, `/api/projects/${projectId}/chats`)).toEqual([]);
  });
});
