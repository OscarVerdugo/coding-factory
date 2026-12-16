import type { Spec, Update } from '@factory/shared';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { branchName, sha256, slugify } from '../src/services/specs';
import { cleanupTemp, git, makeApp, makeRepo, tempDir, type TestApp } from './helpers';

describe('updates and specs API', () => {
  let t: TestApp;
  let root: string;
  let projectId: number;
  let repoId: number;
  let repoPath: string;

  beforeEach(async () => {
    t = await makeApp();
    root = tempDir();
    await t.call({ method: 'PATCH', url: '/api/settings', payload: { allowedRoots: [root] } });
    projectId = (
      await t.call({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Voice agent', keyPrefix: 'VBA' },
      })
    ).json<{ id: number }>().id;
    repoPath = makeRepo(root, 'api');
    repoId = (
      await t.call({
        method: 'POST',
        url: `/api/projects/${projectId}/repos`,
        payload: { path: repoPath },
      })
    ).json<{ id: number }>().id;
  });

  afterEach(async () => {
    await t.close();
    cleanupTemp();
  });

  async function createUpdate(title = 'Book by phone', notes?: string): Promise<Update> {
    const res = await t.call({
      method: 'POST',
      url: `/api/projects/${projectId}/updates`,
      payload: { title, repoId, ...(notes !== undefined ? { notes } : {}) },
    });
    expect(res.statusCode).toBe(201);
    return res.json<Update>();
  }

  async function startSpec(id: number): Promise<Update> {
    const res = await t.call({ method: 'POST', url: `/api/updates/${id}/spec/start` });
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Update>();
  }

  async function getSpec(id: number): Promise<Spec> {
    return (await t.call({ method: 'GET', url: `/api/updates/${id}/spec` })).json<Spec>();
  }

  it('numbers updates per project and lists them in order', async () => {
    const first = await createUpdate('First');
    const second = await createUpdate('Second');
    expect([first.key, second.key]).toEqual(['VBA-1', 'VBA-2']);
    expect(first).toMatchObject({
      state: 'idea',
      repoName: 'api',
      baseBranch: 'main',
      branch: null,
    });

    const list = await t.call({ method: 'GET', url: `/api/projects/${projectId}/updates` });
    expect(list.json<Update[]>().map((u) => u.key)).toEqual(['VBA-1', 'VBA-2']);
  });

  it('refuses a repo from another project', async () => {
    const other = (
      await t.call({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Other', keyPrefix: 'OT' },
      })
    ).json<{ id: number }>().id;
    const res = await t.call({
      method: 'POST',
      url: `/api/projects/${other}/updates`,
      payload: { title: 'x', repoId },
    });
    expect(res.statusCode).toBe(400);
  });

  it('starts a spec: branch and worktree from base, spec skeleton with the idea as goal', async () => {
    const update = await createUpdate('Añadir log-in con Google', 'Users sign in with Google.');
    const started = await startSpec(update.id);

    expect(started.state).toBe('spec_draft');
    expect(started.branch).toBe('factory/VBA-1-anadir-log-in-con-google');
    expect(started.specPath).toBe('specs/VBA-1.md');
    const worktree = started.worktreePath ?? '';
    expect(existsSync(join(worktree, 'README.md'))).toBe(true);
    expect(git(worktree, ['branch', '--show-current']).trim()).toBe(started.branch);

    const spec = await getSpec(update.id);
    expect(spec.content).toContain('# VBA-1: Añadir log-in con Google');
    expect(spec.content).toContain('Users sign in with Google.');
    expect(spec.approved).toBe(false);
    expect(readFileSync(join(worktree, 'specs', 'VBA-1.md'), 'utf8')).toBe(spec.content);

    const again = await t.call({ method: 'POST', url: `/api/updates/${update.id}/spec/start` });
    expect(again.statusCode).toBe(409);
  });

  it('approves only the spec the user read, and edits reopen it', async () => {
    const { id } = await createUpdate();
    await startSpec(id);

    const saved = await t.call({
      method: 'PUT',
      url: `/api/updates/${id}/spec`,
      payload: { content: '# VBA-1\n\n- [ ] works\n' },
    });
    const { hash } = saved.json<Spec>();
    expect(hash).toBe(sha256('# VBA-1\n\n- [ ] works\n'));

    const stale = await t.call({
      method: 'POST',
      url: `/api/updates/${id}/spec/approve`,
      payload: { hash: sha256('something else') },
    });
    expect(stale.statusCode).toBe(409);

    const approved = await t.call({
      method: 'POST',
      url: `/api/updates/${id}/spec/approve`,
      payload: { hash },
    });
    expect(approved.json<Update>().state).toBe('spec_approved');
    expect((await getSpec(id)).approved).toBe(true);

    // Saving the same content keeps the approval; a change sends it back to draft.
    await t.call({
      method: 'PUT',
      url: `/api/updates/${id}/spec`,
      payload: { content: '# VBA-1\n\n- [ ] works\n' },
    });
    expect((await t.call({ method: 'GET', url: `/api/updates/${id}` })).json<Update>().state).toBe(
      'spec_approved',
    );
    await t.call({
      method: 'PUT',
      url: `/api/updates/${id}/spec`,
      payload: { content: '# changed\n' },
    });
    expect((await t.call({ method: 'GET', url: `/api/updates/${id}` })).json<Update>().state).toBe(
      'spec_draft',
    );
    expect((await getSpec(id)).approved).toBe(false);
  });

  it('notices a spec edited outside the app before approval', async () => {
    const { id } = await createUpdate();
    const started = await startSpec(id);
    const { hash } = await getSpec(id);
    writeFileSync(join(started.worktreePath ?? '', 'specs', 'VBA-1.md'), 'edited in an editor\n');
    const res = await t.call({
      method: 'POST',
      url: `/api/updates/${id}/spec/approve`,
      payload: { hash },
    });
    expect(res.statusCode).toBe(409);
  });

  it('discards: removes the worktree, keeps the branch, and frees the repo', async () => {
    const { id } = await createUpdate();
    const started = await startSpec(id);

    const blocked = await t.call({ method: 'DELETE', url: `/api/repos/${repoId}` });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json<{ message: string }>().message).toContain('VBA-1');

    const discarded = await t.call({ method: 'POST', url: `/api/updates/${id}/discard` });
    expect(discarded.json<Update>()).toMatchObject({ state: 'discarded', worktreePath: null });
    expect(existsSync(started.worktreePath ?? '')).toBe(false);
    expect(git(repoPath, ['branch', '--list', started.branch ?? '']).trim()).toContain(
      'factory/VBA-1',
    );

    expect(
      (await t.call({ method: 'PATCH', url: `/api/updates/${id}`, payload: { title: 'x' } }))
        .statusCode,
    ).toBe(409);
    expect((await t.call({ method: 'DELETE', url: `/api/repos/${repoId}` })).statusCode).toBe(204);
  });

  it('edits title, notes and risk', async () => {
    const { id } = await createUpdate();
    const res = await t.call({
      method: 'PATCH',
      url: `/api/updates/${id}`,
      payload: { title: 'Renamed', risk: 'high', notes: ' more ' },
    });
    expect(res.json<Update>()).toMatchObject({ title: 'Renamed', risk: 'high', notes: 'more' });
  });

  it('hides updates of projects the owner does not see', async () => {
    expect((await t.call({ method: 'GET', url: '/api/updates/999' })).statusCode).toBe(404);
    expect((await t.call({ method: 'GET', url: '/api/projects/999/updates' })).statusCode).toBe(
      404,
    );
  });
});

describe('spec helpers', () => {
  it('builds branch-safe slugs', () => {
    expect(slugify('  Fix: the "login" page!! ')).toBe('fix-the-login-page');
    expect(slugify('Ñandú über straße')).toBe('nandu-uber-stra-e');
    expect(slugify('a'.repeat(60))).toHaveLength(40);
    expect(branchName('VBA-3', '¿?')).toBe('factory/VBA-3');
  });
});
