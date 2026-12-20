import { FakeDriver, loadFixture, type AgentDriver } from '@factory/engine';
import { SESSION_COOKIE } from '@factory/shared';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app';
import type { ExecFn } from '../src/claude/cli';
import { openDb, type Db } from '../src/db';

export const PORT = 4317;
export const TOKEN = 'a'.repeat(43);
export const HOST = `127.0.0.1:${PORT}`;
export const COOKIE = `${SESSION_COOKIE}=${TOKEN}`;

const tempDirs: string[] = [];

/** A new empty folder, in canonical form (real casing, no symlinks), removed by `cleanupTemp`. */
export function tempDir(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-test-')));
  tempDirs.push(dir);
  return dir;
}

export function cleanupTemp(): void {
  for (const dir of tempDirs.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

function git(cwd: string, args: string[]): string {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' },
  );
}

/** Creates a git repo with one commit on `branch` and returns its path. */
export function makeRepo(parent: string, name: string, branch = 'main'): string {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q', '-b', branch]);
  writeFileSync(join(dir, 'README.md'), '# test\n');
  git(dir, ['add', 'README.md']);
  git(dir, ['commit', '-q', '-m', 'init']);
  return dir;
}

export { git };

export interface TestApp {
  app: FastifyInstance;
  /** The app's database, to set up states the API cannot reach yet. */
  db: Db;
  /** Request with a valid session and the right Host header. */
  call: (options: InjectOptions) => Promise<LightMyRequestResponse>;
  close: () => Promise<void>;
}

/**
 * A test app on an in-memory database. Runs use a FakeDriver unless a driver is given:
 * tests never start the real `claude` binary.
 */
export async function makeApp(
  claudeExec?: ExecFn,
  driver: AgentDriver = new FakeDriver({ lines: loadFixture('text-only') }),
  dbPath = ':memory:',
  extra: {
    permissionTimeoutMs?: number;
    setupTimeoutMs?: number;
    claudeDir?: string;
    skillCatalogUrl?: string;
  } = {},
): Promise<TestApp> {
  const { db, close } = openDb({ path: dbPath, ownerName: 'tester' });
  const app = await buildApp({
    db,
    token: TOKEN,
    port: PORT,
    defaultWorktreesDir: join(tempDir(), 'worktrees'),
    skillsDir: join(tempDir(), 'skills'),
    claudeDir: join(tempDir(), 'claude'),
    driver,
    ...extra,
    ...(claudeExec ? { claudeExec } : {}),
  });
  return {
    app,
    db,
    call: (options) =>
      app.inject({
        ...options,
        headers: { host: HOST, cookie: COOKIE, ...(options.headers ?? {}) },
      }),
    close: async () => {
      await app.close();
      close();
    },
  };
}
