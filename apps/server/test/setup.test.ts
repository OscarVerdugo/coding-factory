import { FakeDriver, loadFixture } from '@factory/engine';
import type { Run, RunDetail, RunEvent, Spec, Update, WsTopicMessage } from '@factory/shared';
import { eq } from 'drizzle-orm';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, repos, updates } from '../src/db/schema';
import { TopicHub } from '../src/runs/hub';
import { RunManager } from '../src/runs/run-manager';
import { OutputCleaner, resolveProgram, startSetup, type ResolveOptions } from '../src/runs/setup';
import {
  COOKIE,
  HOST,
  cleanupTemp,
  git,
  makeApp,
  makeRepo,
  tempDir,
  type TestApp,
} from './helpers';

const TIMEOUT_MS = 30_000;

const touch = (...parts: string[]): string => {
  const file = join(...parts);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, '', { mode: 0o755 });
  return file;
};

describe('resolveProgram', () => {
  afterEach(cleanupTemp);

  describe('on Windows', () => {
    let tools: string;
    let worktree: string;
    let options: ResolveOptions;
    const withPath = (...folders: string[]) => ({ ...options, path: folders.join(';') });

    beforeEach(() => {
      tools = tempDir();
      worktree = tempDir();
      options = { platform: 'win32', path: tools, cwd: worktree, execPath: '/server/node' };
    });

    it('runs npm and npx through their JavaScript entry point with the node.exe beside them', () => {
      const node = touch(tools, 'node.exe');
      for (const name of ['npm', 'npx']) {
        touch(tools, `${name}.cmd`);
        const cli = touch(tools, 'node_modules', 'npm', 'bin', `${name}-cli.js`);
        expect(resolveProgram({ program: name, args: ['ci'] }, options)).toEqual({
          ok: true,
          file: node,
          args: [cli, 'ci'],
        });
      }
    });

    it("uses the server's Node when npm's folder has none, and the first folder with npm", () => {
      const other = tempDir();
      touch(other, 'npm.cmd');
      touch(other, 'node.exe');
      touch(tools, 'npm.cmd');
      const cli = touch(tools, 'node_modules', 'npm', 'bin', 'npm-cli.js');
      expect(
        resolveProgram({ program: 'npm', args: ['ci'] }, withPath(tempDir(), tools, other)),
      ).toEqual({ ok: true, file: '/server/node', args: [cli, 'ci'] });
    });

    it('says when npm.cmd has no npm beside it', () => {
      touch(tools, 'npm.cmd');
      expect(resolveProgram({ program: 'npm', args: [] }, options)).toMatchObject({
        ok: false,
        message: expect.stringContaining('npm-cli.js') as string,
      });
    });

    it('starts an .exe by absolute path', () => {
      const exe = touch(tools, 'uv.exe');
      for (const program of ['uv', 'uv.exe']) {
        expect(resolveProgram({ program, args: ['sync'] }, options)).toEqual({
          ok: true,
          file: exe,
          args: ['sync'],
        });
      }
    });

    it('refuses a program that only exists as a script, naming what is supported', () => {
      touch(tools, 'pnpm.cmd');
      for (const program of ['pnpm', 'pnpm.cmd']) {
        const result = resolveProgram({ program, args: ['i'] }, options);
        expect(result).toMatchObject({ ok: false });
        const message = result.ok ? '' : result.message;
        for (const part of ['pnpm', 'npm, npx', '.exe']) expect(message).toContain(part);
      }
      expect(resolveProgram({ program: 'missing', args: [] }, options)).toMatchObject({
        ok: false,
        message: expect.stringContaining('missing was not found') as string,
      });
    });

    it('never uses files of the worktree, nor relative or empty PATH entries', () => {
      const bin = join(worktree, 'bin');
      for (const folder of [worktree, bin]) {
        touch(folder, 'npm.cmd');
        touch(folder, 'node.exe');
        touch(folder, 'node_modules', 'npm', 'bin', 'npm-cli.js');
      }
      const link = join(tempDir(), 'link');
      symlinkSync(bin, link, 'junction');
      const path = ['', '.', 'bin', relative(process.cwd(), bin), worktree, bin, link, `"${bin}"`];
      for (const program of ['npm', 'node']) {
        expect(resolveProgram({ program, args: [] }, withPath(...path))).toMatchObject({
          ok: false,
        });
      }

      touch(tools, 'npm.cmd');
      const node = touch(tools, 'node.exe');
      const cli = touch(tools, 'node_modules', 'npm', 'bin', 'npm-cli.js');
      expect(resolveProgram({ program: 'npm', args: ['ci'] }, withPath(...path, tools))).toEqual({
        ok: true,
        file: node,
        args: [cli, 'ci'],
      });
    });
  });

  it.skipIf(process.platform === 'win32')('finds executables in PATH elsewhere', () => {
    const [empty, tools, cwd] = [tempDir(), tempDir(), tempDir()];
    writeFileSync(join(empty, 'npm'), '', { mode: 0o644 });
    touch(cwd, 'npm');
    const npm = touch(tools, 'npm');
    const options: ResolveOptions = {
      platform: 'linux',
      path: ['', '.', cwd, empty, tools].join(delimiter),
      cwd,
      execPath: '/server/node',
    };
    expect(resolveProgram({ program: 'npm', args: ['ci'] }, options)).toEqual({
      ok: true,
      file: npm,
      args: ['ci'],
    });
    expect(resolveProgram({ program: 'nope', args: [] }, options)).toMatchObject({ ok: false });
  });
});

describe('OutputCleaner', () => {
  it('removes colors and control characters, also when a chunk cuts them', () => {
    const cleaner = new OutputCleaner();
    const chunks = ['a\u001b', '[3', '2mgreen\u001b[0m\r', '\nb\tc\u0000\b', '50%\r', '100%\r'];
    expect(chunks.map((chunk) => cleaner.push(chunk)).join('') + cleaner.end()).toBe(
      'agreen\nb\tc50%\n100%\n',
    );
  });
});

/** Committed in the test repo. Behaves as its first argument says. */
const SETUP_JS = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const mode = process.argv[2];
if (mode === 'ok') {
  console.log('\\u001b[32minstalling\\u001b[0m');
  setTimeout(() => writeFileSync('setup-done.txt', JSON.stringify({ cwd: process.cwd(), noColor: process.env.NO_COLOR })), 200);
} else if (mode === 'fail') {
  console.log('x'.repeat(30000));
  console.error('missing package');
  process.exitCode = 3;
} else if (mode === 'hang') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
  child.on('spawn', () => {
    writeFileSync('pids.json', JSON.stringify([process.pid, child.pid]));
    console.log('hanging');
  });
  setInterval(() => {}, 1000);
} else if (mode === 'orphan') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', detached: true, windowsHide: true, cwd: require('node:os').tmpdir() });
  child.on('spawn', () => {
    writeFileSync('pids.json', JSON.stringify([child.pid]));
    process.exit(0);
  });
}
`;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const eventsOf = <T extends RunEvent['type']>(detail: RunDetail, type: T) =>
  detail.events
    .map((e) => e.event)
    .filter((e): e is Extract<RunEvent, { type: T }> => e.type === type);

describe('setup command of a run', () => {
  let t: TestApp | null = null;
  let driver: FakeDriver;
  let repoId: number;
  let update: Update;
  /** Whether the setup had finished its work each time an agent started. */
  let doneAtStart: boolean[];

  afterEach(async () => {
    await t?.close();
    t = null;
    cleanupTemp();
  });

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    t!.call({ method, url, ...(payload ? { payload } : {}) });

  /** An approved update in a repo with this setup command. */
  async function approved(setupCommand: string | null, setupTimeoutMs?: number): Promise<void> {
    doneAtStart = [];
    driver = new FakeDriver(() => {
      doneAtStart.push(existsSync(join(update.worktreePath!, 'setup-done.txt')));
      return { lines: loadFixture('text-only') };
    });
    t = await makeApp(
      undefined,
      driver,
      undefined,
      setupTimeoutMs !== undefined ? { setupTimeoutMs } : {},
    );
    const root = tempDir();
    const path = makeRepo(root, 'shop');
    writeFileSync(join(path, 'setup.js'), SETUP_JS);
    git(path, ['add', '.']);
    git(path, ['commit', '-q', '-m', 'setup']);
    await call('PATCH', '/api/settings', { allowedRoots: [root] });
    const project = (
      await call('POST', '/api/projects', { name: 'Bakery', keyPrefix: 'BAK' })
    ).json<{ id: number }>();
    repoId = (await call('POST', `/api/projects/${project.id}/repos`, { path })).json<{
      id: number;
    }>().id;
    if (setupCommand !== null) await setCommand(setupCommand);
    const { id } = (
      await call('POST', `/api/projects/${project.id}/updates`, { title: 'Hours', repoId })
    ).json<Update>();
    await call('POST', `/api/updates/${id}/spec/start`);
    const { hash } = (await call('GET', `/api/updates/${id}/spec`)).json<Spec>();
    update = (await call('POST', `/api/updates/${id}/spec/approve`, { hash })).json<Update>();
    expect(update.state).toBe('spec_approved');
  }

  async function setCommand(setupCommand: string | null): Promise<void> {
    const res = await call('PATCH', `/api/repos/${repoId}`, { setupCommand });
    expect(res.statusCode, res.body).toBe(200);
  }

  async function run(): Promise<Run> {
    const res = await call('POST', `/api/updates/${update.id}/run`);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<Run>().status).toBe('running');
    return res.json<Run>();
  }

  const detailOf = async (r: Run) =>
    (await call('GET', `/api/updates/${update.id}/runs/${r.id}`)).json<RunDetail>();
  const state = async () => (await call('GET', `/api/updates/${update.id}`)).json<Update>().state;

  async function ended(r: Run): Promise<RunDetail> {
    return vi.waitFor(
      async () => {
        const detail = await detailOf(r);
        expect(detail.run.endedAt).not.toBeNull();
        return detail;
      },
      { timeout: 20_000, interval: 20 },
    );
  }

  /** The `hang` script is up, with its child: returns both pids. */
  const hanging = () =>
    vi.waitFor(
      () => {
        const pids = JSON.parse(
          readFileSync(join(update.worktreePath!, 'pids.json'), 'utf8'),
        ) as number[];
        expect(pids.map(alive)).toEqual([true, true]);
        return pids;
      },
      { timeout: 10_000, interval: 20 },
    );
  const gone = (pids: number[]) =>
    vi.waitFor(() => expect(pids.map(alive)).toEqual([false, false]), {
      timeout: 5000,
      interval: 20,
    });

  const setupAudit = () =>
    t!.db.select().from(auditLog).where(eq(auditLog.action, 'run.setup')).all();
  const systemPrompt = (index: number): string => {
    const args = driver.processes[index]!.args;
    return args[args.indexOf('--append-system-prompt') + 1]!;
  };

  it(
    'runs in the worktree and starts the agent only after it succeeds',
    async () => {
      await approved('node setup.js ok');
      await t!.app.ready();
      const live: RunEvent[] = [];
      const ws = await t!.app.injectWS(
        '/ws',
        { headers: { host: HOST, cookie: COOKIE } },
        {
          onInit: (socket) =>
            socket.on('message', (data) => {
              const message = JSON.parse(String(data)) as WsTopicMessage;
              if (message.type === 'run.event') {
                live.push(message.event);
                if (message.event.type === 'setup.output') expect(message.seq).toBeNull();
              }
            }),
        },
      );
      ws.send(JSON.stringify({ type: 'subscribe', topic: `update:${update.id}` }));
      await new Promise((resolve) => setTimeout(resolve, 20));

      const r = await run();
      expect(await state()).toBe('running');
      expect(driver.processes).toHaveLength(0);

      const detail = await ended(r);
      ws.terminate();
      expect(detail.run.status).toBe('done');
      expect(await state()).toBe('in_review');
      expect(doneAtStart).toEqual([true]);
      const done = JSON.parse(
        readFileSync(join(update.worktreePath!, 'setup-done.txt'), 'utf8'),
      ) as object;
      expect(done).toEqual({ cwd: update.worktreePath, noColor: '1' });

      // Stored: the start and the end, before anything of the agent. Output is only live.
      const types = detail.events.map((e) => e.event.type);
      expect(types.slice(0, 3)).toEqual(['setup.started', 'setup.ended', 'user.message']);
      expect(types).not.toContain('setup.output');
      expect(detail.events.slice(0, 3).map((e) => e.seq)).toEqual([1, 2, 3]);
      expect(detail.events[0]!.event).toMatchObject({ command: 'node setup.js ok' });
      expect(detail.events[1]!.event).toMatchObject({
        ok: true,
        exitCode: 0,
        error: null,
        output: 'installing\n',
      });
      expect(live.filter((e) => e.type === 'setup.output').map((e) => e.text)).toEqual([
        'installing\n',
      ]);

      expect(setupAudit()).toMatchObject([
        {
          actor: `run:${r.id}`,
          details: {
            command: 'node setup.js ok',
            ok: true,
            exitCode: 0,
            durationMs: expect.any(Number) as number,
          },
        },
      ]);
      expect(systemPrompt(0)).toContain('Never push, merge');
      expect(JSON.stringify(driver.processes[0]!.stdin[0])).toMatch(
        /`node setup\.js ok`.*Do not run it again/,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'does not run without a command, or once a session has written code',
    async () => {
      await approved(null);
      const first = await ended(await run());
      expect(eventsOf(first, 'setup.started')).toEqual([]);
      expect(JSON.stringify(driver.processes[0]!.stdin[0])).not.toContain('setup command');

      // The implement run left a session: neither a fix nor another implement run sets up.
      await setCommand('node setup.js fail');
      const fix = await call('POST', `/api/updates/${update.id}/review/request-changes`, {
        comment: 'Shorter.',
      });
      expect((await ended(fix.json<Run>())).run.status).toBe('done');
      t!.db.update(updates).set({ state: 'spec_approved' }).run();
      expect((await ended(await run())).run.status).toBe('done');
      expect(driver.processes).toHaveLength(3);
      expect(setupAudit()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'ends the run when the command fails, and tries again on the next run',
    async () => {
      await approved('node setup.js fail');
      const detail = await ended(await run());
      expect(detail.run).toMatchObject({
        status: 'error',
        sessionId: null,
        endMessage:
          'The setup command "node setup.js fail" failed, so the agent did not start: it exited with code 3.',
      });
      expect(await state()).toBe('spec_approved');
      expect(driver.processes).toHaveLength(0);
      const [end] = eventsOf(detail, 'setup.ended');
      expect(end).toMatchObject({ ok: false, exitCode: 3, error: 'it exited with code 3' });
      // The end of the output is what is kept.
      expect(end!.output).toHaveLength(20_000);
      expect(end!.output).toContain('missing package');
      expect(detail.events.at(-1)!.event).toMatchObject({ type: 'run.ended', reason: 'error' });
      expect(setupAudit()[0]!.details).toMatchObject({ ok: false, exitCode: 3 });

      await setCommand('node setup.js ok');
      expect((await ended(await run())).run.status).toBe('done');
      expect(doneAtStart).toEqual([true]);
    },
    TIMEOUT_MS,
  );

  it(
    'ends the run when the program does not exist or the saved command is not valid',
    async () => {
      await approved('no-such-program-cf4 install');
      const missing = await ended(await run());
      expect(missing.run.status).toBe('error');
      expect(missing.run.endMessage).toMatch(
        /"no-such-program-cf4 install" failed.*was not found in the PATH/,
      );
      // `start()` returned before the run ended: the route did not overwrite the state.
      expect(await state()).toBe('spec_approved');

      // Changed outside the app: the command is checked again when it runs.
      t!.db.update(repos).set({ setupCommand: 'node setup.js ok && x' }).run();
      const invalid = await ended(await run());
      expect(invalid.run.endMessage).toContain('shell operators are not allowed');
      expect(await state()).toBe('spec_approved');
      expect(driver.processes).toHaveLength(0);
      expect(existsSync(join(update.worktreePath!, 'setup-done.txt'))).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses messages and interrupts during the setup, and Stop ends the whole process tree',
    async () => {
      await approved('node setup.js hang');
      const r = await run();
      const pids = await hanging();
      const base = `/api/updates/${update.id}/runs/${r.id}`;
      expect((await call('POST', `${base}/message`, { text: 'Hi' })).statusCode).toBe(409);
      const interrupt = await call('POST', `${base}/interrupt`);
      expect(interrupt.statusCode).toBe(409);
      expect(interrupt.json<{ message: string }>().message).toContain('setup command');
      // The repo is busy while the setup runs.
      expect((await call('POST', `/api/updates/${update.id}/discard`)).statusCode).toBe(409);

      expect((await call('POST', `${base}/stop`)).statusCode).toBe(204);
      await gone(pids);
      const detail = await ended(r);
      expect(detail.run.status).toBe('stopped');
      expect(eventsOf(detail, 'setup.ended')[0]).toMatchObject({ ok: false, exitCode: null });
      expect(setupAudit()[0]!.details).toMatchObject({ ok: false, exitCode: null });
      expect(await state()).toBe('spec_approved');
      expect(driver.processes).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    'ends the whole process tree at the timeout',
    async () => {
      await approved('node setup.js hang', 2500);
      const r = await run();
      const pids = await hanging();
      const detail = await ended(r);
      await gone(pids);
      expect(detail.run).toMatchObject({
        status: 'error',
        endMessage: expect.stringContaining(
          '"node setup.js hang" failed, so the agent did not start: it did not finish within 2.5 seconds',
        ) as string,
      });
      expect(await state()).toBe('spec_approved');
      expect(driver.processes).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    'ends the whole process tree when the server closes',
    async () => {
      await approved('node setup.js hang');
      await run();
      const pids = await hanging();
      await t!.close();
      t = null;
      await gone(pids);
      expect(driver.processes).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    'does not start the agent when Stop arrives just as the setup ends',
    async () => {
      await approved('node setup.js ok');
      const hub = new TopicHub();
      const manager = new RunManager(t!.db, driver, hub);
      const reasons: string[] = [];
      let stopping: Promise<void> | null = null;
      // The last moment a Stop can arrive: the setup succeeded, the agent starts next.
      hub.subscribe(`update:${update.id}`, {
        send: (data) => {
          const message = JSON.parse(data) as WsTopicMessage;
          if (message.type === 'run.event' && message.event.type === 'setup.ended') {
            expect(message.event.ok).toBe(true);
            stopping = manager.stop(message.runId);
          }
        },
      });
      const r = manager.start({
        userId: 1,
        updateId: update.id,
        repoId,
        kind: 'implement',
        setupCommand: 'node setup.js ok',
        input: { cwd: update.worktreePath!, prompt: 'Go', permissionMode: 'acceptEdits' },
        onEnd: (reason) => void reasons.push(reason),
      });
      await manager.settled(r.id);
      expect(stopping).not.toBeNull();
      await stopping;
      expect(reasons).toEqual(['stopped']);
      expect((await detailOf(r)).run.status).toBe('stopped');
      expect(driver.processes).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    'starts npm for real',
    async () => {
      await approved('npm --version');
      const detail = await ended(await run());
      expect(detail.run.endMessage).toBeNull();
      const [end] = eventsOf(detail, 'setup.ended');
      expect(end).toMatchObject({ ok: true, exitCode: 0 });
      expect(end!.output).toMatch(/^\d+\.\d+\.\d+\S*\n$/);
      expect(driver.processes).toHaveLength(1);
    },
    TIMEOUT_MS,
  );

  it(
    'does not wait for a child that outlives a command that succeeded',
    async () => {
      const cwd = tempDir();
      writeFileSync(join(cwd, 'setup.js'), SETUP_JS);
      const { finished } = startSetup({
        command: 'node setup.js orphan',
        cwd,
        timeoutMs: 20_000,
        onOutput: () => undefined,
      });
      expect(await finished).toMatchObject({ ok: true, exitCode: 0 });
      const [pid] = JSON.parse(readFileSync(join(cwd, 'pids.json'), 'utf8')) as [number];
      expect(alive(pid)).toBe(true);
      process.kill(pid, 'SIGKILL');
      await vi.waitFor(() => expect(alive(pid)).toBe(false));
    },
    TIMEOUT_MS,
  );
});
