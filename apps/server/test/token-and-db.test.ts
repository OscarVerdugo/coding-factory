import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { openDb } from '../src/db';
import { users } from '../src/db/schema';
import { loadOrCreateToken, tokensMatch } from '../src/token';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'factory-test-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('access token', () => {
  it('creates a long random token readable only by the owner, and reuses it', () => {
    const dir = tempDir();
    const first = loadOrCreateToken(dir);
    expect(first.length).toBeGreaterThanOrEqual(43);
    if (process.platform !== 'win32') {
      // Windows does not support POSIX file modes.
      expect(statSync(join(dir, 'access-token')).mode & 0o777).toBe(0o600);
    }
    expect(loadOrCreateToken(dir)).toBe(first);
    expect(readFileSync(join(dir, 'access-token'), 'utf8').trim()).toBe(first);
  });

  it('compares tokens safely, including different lengths and missing values', () => {
    expect(tokensMatch('abc', 'abc')).toBe(true);
    expect(tokensMatch('abc', 'abd')).toBe(false);
    expect(tokensMatch('abc', 'abcd')).toBe(false);
    expect(tokensMatch('abc', undefined)).toBe(false);
  });
});

describe('database', () => {
  it('migrates a new file and seeds the owner only once', () => {
    const path = join(tempDir(), 'factory.sqlite');
    const first = openDb({ path, ownerName: 'owner' });
    first.close();
    const second = openDb({ path, ownerName: 'someone-else' });
    const rows = second.db.select().from(users).all();
    second.close();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe('owner');
  });
});

describe('config', () => {
  it('uses safe defaults', () => {
    const config = loadConfig({ FACTORY_DATA_DIR: '/tmp/x' }, []);
    expect(config.port).toBe(4317);
    expect(config.dbPath).toBe(join(resolve('/tmp/x'), 'factory.sqlite'));
    expect(config.extraAllowedOrigins).toEqual([]);
  });

  it('reads dev origins from the environment and from the command line', () => {
    const config = loadConfig(
      {
        FACTORY_DATA_DIR: '/tmp/x',
        FACTORY_DEV_WEB_ORIGIN: 'http://localhost:4200, http://127.0.0.1:4200',
      },
      ['--dev-web-origin=http://localhost:4300', '--unrelated'],
    );
    expect(config.extraAllowedOrigins).toEqual([
      'http://localhost:4200',
      'http://127.0.0.1:4200',
      'http://localhost:4300',
    ]);
  });

  it('rejects invalid ports', () => {
    expect(() => loadConfig({ FACTORY_PORT: '99999' }, [])).toThrow(/FACTORY_PORT/);
  });
});
