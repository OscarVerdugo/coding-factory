import type { Spec, Update } from '@factory/shared';
import { and, eq } from 'drizzle-orm';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditLog } from '../src/db/schema';
import { branchName, riskFromSpec, sha256, slugify, specTemplate } from '../src/services/specs';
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

  describe('risk from the approved spec', () => {
    const RISK_COMMENT = '<!-- high = auth, payments, data deletion, migrations -->';

    async function saveSpec(id: number, content: string): Promise<string> {
      const res = await t.call({
        method: 'PUT',
        url: `/api/updates/${id}/spec`,
        payload: { content },
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json<Spec>().hash;
    }

    const approve = (id: number, hash: string) =>
      t.call({ method: 'POST', url: `/api/updates/${id}/spec/approve`, payload: { hash } });

    async function setRisk(id: number, risk: string): Promise<void> {
      const res = await t.call({ method: 'PATCH', url: `/api/updates/${id}`, payload: { risk } });
      expect(res.statusCode, res.body).toBe(200);
    }

    const getUpdate = async (id: number) =>
      (await t.call({ method: 'GET', url: `/api/updates/${id}` })).json<Update>();

    const approvals = (id: number): unknown[] =>
      t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'update.spec.approve'), eq(auditLog.target, `update:${id}`)))
        .orderBy(auditLog.id)
        .all()
        .map((entry) => entry.details);

    it('sets a risk that was not set, and the header can change it afterwards', async () => {
      const { id } = await createUpdate();
      await startSpec(id);
      const hash = await saveSpec(id, `# VBA-1\n\n**Risk:** medium      ${RISK_COMMENT}\n`);
      expect((await getUpdate(id)).risk).toBeNull();

      const approved = await approve(id, hash);
      expect(approved.json<Update>()).toMatchObject({ state: 'spec_approved', risk: 'medium' });
      expect(await getUpdate(id)).toMatchObject({ state: 'spec_approved', risk: 'medium' });
      expect(approvals(id)).toEqual([{ hash, risk: { from: null, to: 'medium' } }]);

      await setRisk(id, 'high');
      expect(await getUpdate(id)).toMatchObject({ state: 'spec_approved', risk: 'high' });
      expect((await getSpec(id)).approved).toBe(true);
    });

    it('replaces the current risk, and records it only when it changes', async () => {
      const { id } = await createUpdate();
      await startSpec(id);
      await setRisk(id, 'high');
      const first = await saveSpec(id, '**Risk:** low\n');
      expect((await approve(id, first)).json<Update>().risk).toBe('low');

      const second = await saveSpec(id, '**Risk:** low\n\nMore detail.\n');
      expect((await approve(id, second)).json<Update>().risk).toBe('low');
      expect(approvals(id)).toEqual([
        { hash: first, risk: { from: 'high', to: 'low' } },
        { hash: second },
      ]);
    });

    it.each([
      ['missing', '# VBA-1\n'],
      ['empty', `**Risk:**      ${RISK_COMMENT}\n`],
      ['still all options', `**Risk:** low | medium | high      ${RISK_COMMENT}\n`],
      ['unknown', '**Risk:** extreme\n'],
    ])('approves and keeps the risk when the line is %s', async (_case, content) => {
      const { id } = await createUpdate();
      await startSpec(id);
      await setRisk(id, 'high');
      const hash = await saveSpec(id, content);
      const res = await approve(id, hash);
      expect(res.statusCode, res.body).toBe(200);
      expect(await getUpdate(id)).toMatchObject({ state: 'spec_approved', risk: 'high' });
      expect(approvals(id)).toEqual([{ hash }]);
    });

    it('keeps the risk when the approval is refused for a stale hash', async () => {
      const { id } = await createUpdate();
      await startSpec(id);
      await setRisk(id, 'high');
      await saveSpec(id, '**Risk:** low\n');
      expect((await approve(id, sha256('something else'))).statusCode).toBe(409);
      expect(await getUpdate(id)).toMatchObject({ state: 'spec_draft', risk: 'high' });
      expect(approvals(id)).toEqual([]);
    });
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

  it.each([
    ['low', '**Risk:** low', 'low'],
    ['medium', '**Risk:** medium', 'medium'],
    ['high', '**Risk:** high', 'high'],
    ['mixed case', '**Risk:** MeDium', 'medium'],
    ['trailing comment', '**Risk:** low      <!-- high = auth, payments -->', 'low'],
    [
      'CRLF line endings',
      '# VBA-1\r\n\r\n**Risk:** low  <!-- high = auth -->\r\n\r\n## Goal\r\n',
      'low',
    ],
    ['only the first line counts', '**Risk:** low\n**Risk:** high\n', 'low'],
    ['first line invalid, second valid', '**Risk:** unknown\n**Risk:** high\n', null],
    ['all options', '**Risk:** low | medium | high', null],
    ['template', specTemplate('VBA-1', 'Book by phone', ''), null],
    ['template with a risk', specTemplate('VBA-1', 'Book by phone', '', 'high'), 'high'],
    ['empty value', '**Risk:**\nlow\n', null],
    ['empty value with CRLF', '**Risk:**\r\nlow\r\n', null],
    ['unknown value', '**Risk:** extreme', null],
    ['missing line', '# VBA-1\n\n## Goal\nlow\n', null],
    ['quoted inside a sentence', 'Read the **Risk:** high\n', null],
  ])('reads the risk of a spec: %s', (_case, content, risk) => {
    expect(riskFromSpec(content)).toBe(risk);
  });
});
