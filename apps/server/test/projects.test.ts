import { TESTED_CLAUDE_VERSION } from '@factory/engine';
import type {
  ClaudeCliStatus,
  FsListResponse,
  ProjectDetail,
  Repo,
  RepoStatus,
} from '@factory/shared';
import { eq } from 'drizzle-orm';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ExecFn } from '../src/claude/cli';
import { auditLog } from '../src/db/schema';
import { cleanupTemp, makeApp, makeRepo, tempDir, type TestApp } from './helpers';

describe('settings, projects and repos API', () => {
  let t: TestApp;
  let root: string;

  beforeEach(async () => {
    t = await makeApp();
    root = tempDir();
  });

  afterEach(async () => {
    await t.close();
    cleanupTemp();
  });

  async function setRoots(roots: string[]) {
    return t.call({ method: 'PATCH', url: '/api/settings', payload: { allowedRoots: roots } });
  }

  async function createProject(name = 'Voice agent', keyPrefix = 'VBA') {
    const res = await t.call({
      method: 'POST',
      url: '/api/projects',
      payload: { name, keyPrefix },
    });
    return res;
  }

  describe('settings', () => {
    it('stores canonical, de-duplicated allowed roots', async () => {
      const res = await setRoots([root, join(root, '.')]);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ allowedRoots: [root] });
      const me = await t.call({ method: 'GET', url: '/api/me' });
      expect(me.json()).toMatchObject({ settings: { allowedRoots: [root] } });
    });

    it('rejects relative, missing and non-folder roots', async () => {
      writeFileSync(join(root, 'file.txt'), 'x');
      expect((await setRoots(['relative'])).statusCode).toBe(400);
      expect((await setRoots([join(root, 'missing')])).statusCode).toBe(404);
      expect((await setRoots([join(root, 'file.txt')])).statusCode).toBe(400);
    });
  });

  describe('folder browser endpoint', () => {
    it('lists roots, then folders inside a root, and refuses paths outside', async () => {
      await setRoots([root]);
      makeRepo(root, 'api');

      const top = await t.call({ method: 'GET', url: '/api/fs/list' });
      expect((top.json() as FsListResponse).entries.map((e) => e.path)).toEqual([root]);

      const inside = await t.call({
        method: 'GET',
        url: `/api/fs/list?path=${encodeURIComponent(root)}`,
      });
      expect((inside.json() as FsListResponse).entries).toEqual([
        { name: 'api', path: join(root, 'api'), isGitRepo: true },
      ]);

      const outside = await t.call({
        method: 'GET',
        url: `/api/fs/list?path=${encodeURIComponent(tempDir())}`,
      });
      expect(outside.statusCode).toBe(403);
    });
  });

  describe('projects', () => {
    it('creates, lists, renames and deletes a project', async () => {
      const created = await createProject();
      expect(created.statusCode).toBe(201);
      const { id } = created.json() as { id: number };

      const list = await t.call({ method: 'GET', url: '/api/projects' });
      expect(list.json()).toEqual([
        expect.objectContaining({ id, name: 'Voice agent', keyPrefix: 'VBA', repoCount: 0 }),
      ]);

      const renamed = await t.call({
        method: 'PATCH',
        url: `/api/projects/${id}`,
        payload: { name: 'Voice booking agent' },
      });
      expect(renamed.json()).toMatchObject({ name: 'Voice booking agent', keyPrefix: 'VBA' });

      expect((await t.call({ method: 'DELETE', url: `/api/projects/${id}` })).statusCode).toBe(204);
      expect((await t.call({ method: 'GET', url: `/api/projects/${id}` })).statusCode).toBe(404);
    });

    it('validates the key prefix and refuses duplicates', async () => {
      expect((await createProject('A', 'vba')).statusCode).toBe(400);
      expect((await createProject('A', 'V')).statusCode).toBe(400);
      expect((await createProject('A', '1AB')).statusCode).toBe(400);
      expect((await createProject('A', 'VBA')).statusCode).toBe(201);
      const duplicate = await createProject('B', 'VBA');
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json()).toMatchObject({ error: 'conflict' });
    });

    it('returns 404 for unknown projects and 400 for invalid ids', async () => {
      expect((await t.call({ method: 'GET', url: '/api/projects/999' })).statusCode).toBe(404);
      expect((await t.call({ method: 'GET', url: '/api/projects/abc' })).statusCode).toBe(400);
    });
  });

  describe('repos', () => {
    let projectId: number;

    beforeEach(async () => {
      await setRoots([root]);
      projectId = ((await createProject()).json() as { id: number }).id;
    });

    function addRepo(path: string, baseBranch?: string) {
      return t.call({
        method: 'POST',
        url: `/api/projects/${projectId}/repos`,
        payload: baseBranch === undefined ? { path } : { path, baseBranch },
      });
    }

    it('adds a repo inside the roots, detecting its base branch', async () => {
      const path = makeRepo(root, 'api', 'develop');
      const res = await addRepo(path);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ name: 'api', path, baseBranch: 'develop', projectId });

      const detail = (await t.call({ method: 'GET', url: `/api/projects/${projectId}` })).json();
      expect((detail as ProjectDetail).repos).toHaveLength(1);
      expect((detail as ProjectDetail).repoCount).toBe(1);
    });

    it('accepts an explicit base branch only if it exists', async () => {
      const path = makeRepo(root, 'api', 'main');
      expect((await addRepo(path, 'release')).statusCode).toBe(400);
      expect((await addRepo(path, 'main')).statusCode).toBe(201);
    });

    it('refuses folders outside the roots, non-repos, subfolders and duplicates', async () => {
      const outside = makeRepo(tempDir(), 'elsewhere');
      expect((await addRepo(outside)).statusCode).toBe(403);

      mkdirSync(join(root, 'plain'));
      expect((await addRepo(join(root, 'plain'))).statusCode).toBe(400);

      const path = makeRepo(root, 'api');
      mkdirSync(join(path, 'src'));
      expect((await addRepo(join(path, 'src'))).statusCode).toBe(400);

      expect((await addRepo(path)).statusCode).toBe(201);
      expect((await addRepo(path)).statusCode).toBe(409);
    });

    describe('setup command', () => {
      let repo: Repo;
      const patch = (payload: object, id = repo.id) =>
        t.call({ method: 'PATCH', url: `/api/repos/${id}`, payload });
      const saved = async () =>
        (await t.call({ method: 'GET', url: `/api/projects/${projectId}` })).json<ProjectDetail>()
          .repos[0]!.setupCommand;

      beforeEach(async () => {
        repo = (await addRepo(makeRepo(root, 'api'))).json<Repo>();
      });

      it('is saved, cleared and audited', async () => {
        expect(repo.setupCommand).toBeNull();
        const res = await patch({ setupCommand: ' npm ci ' });
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json()).toEqual({ ...repo, setupCommand: 'npm ci' });
        expect(await saved()).toBe('npm ci');

        // Saving the same value is not a change.
        expect((await patch({ setupCommand: 'npm ci' })).statusCode).toBe(200);
        expect((await patch({ setupCommand: '   ' })).json()).toMatchObject({ setupCommand: null });
        expect(await saved()).toBeNull();
        await patch({ setupCommand: 'npm ci' });
        await patch({ setupCommand: null });
        expect(await saved()).toBeNull();

        const entries = t.db
          .select()
          .from(auditLog)
          .where(eq(auditLog.action, 'repo.setup_command'))
          .all();
        const set = { actor: 'user', details: { from: null, to: 'npm ci' } };
        const cleared = { actor: 'user', details: { from: 'npm ci', to: null } };
        expect(entries).toMatchObject([set, cleared, set, cleared]);
        expect(entries[0]!.target).toBe(`repo:${repo.id}`);
      });

      it('refuses anything but a program name and plain arguments, keeping the saved value', async () => {
        await patch({ setupCommand: 'npm ci' });
        for (const setupCommand of [
          'npm ci && x',
          'npm "ci"',
          './setup.sh',
          'C:\\x.exe',
          'npm ci\nx',
          `npm ${'a'.repeat(197)}`,
          7,
          undefined,
        ]) {
          const res = await patch({ setupCommand });
          expect(res.statusCode, String(setupCommand)).toBe(400);
          expect(await saved()).toBe('npm ci');
        }
        expect((await patch({ setupCommand: 'npm ci' }, repo.id + 1)).statusCode).toBe(404);
      });
    });

    it('reports git status and removes a repo without touching it on disk', async () => {
      const path = makeRepo(root, 'api');
      writeFileSync(join(path, 'new.txt'), 'x');
      const repo = (await addRepo(path)).json() as Repo;

      const status = (await t.call({ method: 'GET', url: `/api/repos/${repo.id}/status` })).json();
      expect(status as RepoStatus).toMatchObject({
        repoId: repo.id,
        branch: 'main',
        untracked: 1,
        clean: false,
      });

      expect((await t.call({ method: 'DELETE', url: `/api/repos/${repo.id}` })).statusCode).toBe(
        204,
      );
      expect(
        (await t.call({ method: 'GET', url: `/api/repos/${repo.id}/status` })).statusCode,
      ).toBe(404);
    });

    it('stops running git on a repo once its root is removed from settings', async () => {
      const repo = (await addRepo(makeRepo(root, 'api'))).json() as Repo;
      await setRoots([]);
      const res = await t.call({ method: 'GET', url: `/api/repos/${repo.id}/status` });
      expect(res.statusCode).toBe(403);
    });
  });
});

describe('claude CLI status', () => {
  afterEach(cleanupTemp);

  it('reports version and login without account details', async () => {
    const exec: ExecFn = async (_file, args) =>
      args[0] === '--version'
        ? '2.1.348 (Claude Code)\n'
        : JSON.stringify({
            loggedIn: true,
            authMethod: 'claude.ai',
            subscriptionType: 'pro',
            email: 'someone@example.com',
            orgName: 'Org',
          });
    const t = await makeApp(exec);
    const body = (await t.call({ method: 'GET', url: '/api/system/claude' })).json();
    await t.close();
    expect(body as ClaudeCliStatus).toEqual({
      installed: true,
      version: '2.1.348 (Claude Code)',
      loggedIn: true,
      authMethod: 'claude.ai',
      plan: 'pro',
      testedVersion: TESTED_CLAUDE_VERSION,
    });
    expect(JSON.stringify(body)).not.toContain('example.com');
  });

  it('reports a missing CLI', async () => {
    const exec: ExecFn = async () => {
      throw new Error('ENOENT');
    };
    const t = await makeApp(exec);
    const body = (await t.call({ method: 'GET', url: '/api/system/claude' })).json();
    await t.close();
    expect(body).toEqual({
      installed: false,
      version: null,
      loggedIn: null,
      authMethod: null,
      plan: null,
      testedVersion: TESTED_CLAUDE_VERSION,
    });
  });
});
