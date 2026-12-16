import { SESSION_COOKIE } from '@factory/shared';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app';
import type { ExecFn } from '../src/claude/cli';
import { openDb } from '../src/db';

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
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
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
  /** Request with a valid session and the right Host header. */
  call: (options: InjectOptions) => Promise<LightMyRequestResponse>;
  close: () => Promise<void>;
}

export async function makeApp(claudeExec?: ExecFn): Promise<TestApp> {
  const { db, close } = openDb({ path: ':memory:', ownerName: 'tester' });
  const app = await buildApp({
    db,
    token: TOKEN,
    port: PORT,
    defaultWorktreesDir: join(tempDir(), 'worktrees'),
    ...(claudeExec ? { claudeExec } : {}),
  });
  return {
    app,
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
