import { FakeDriver, loadFixture, type FixtureName } from '@factory/engine';
import type {
  GitSummary,
  ProjectDetail,
  Run,
  RunDetail,
  ScanReposResponse,
  Spec,
  Update,
  UpdateDiff,
  UpdateListItem,
} from '@factory/shared';
import { eq } from 'drizzle-orm';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { auditLog, updates } from '../src/db/schema';
import { recoverMerges } from '../src/services/merge-recovery';
import { sha256 } from '../src/services/specs';
import { GIT_TIMEOUT_MS, get, passQa, post, useGitIdentity, waitEnded } from './flow';
import { cleanupTemp, git, makeApp, makeRepo, tempDir, type TestApp } from './helpers';
import type * as Git from '../src/git/git';
import type * as UpdateGit from '../src/git/update-git';

/** Lets a test make the merge fail in one repo after the checks passed (a moved base branch). */
const failMerge = vi.hoisted(() => ({ repoName: null as string | null }));
vi.mock('../src/git/update-git', async (importOriginal) => {
  const original = await importOriginal<typeof UpdateGit>();
  return {
    ...original,
    mergeIntoBase: async (...args: Parameters<typeof original.mergeIntoBase>) => {
      const [repo] = args;
      if (
        failMerge.repoName !== null &&
        repo.replace(/\\/g, '/').endsWith(`/${failMerge.repoName}`)
      ) {
        throw new original.MergeRefusedError('The base branch moved while merging.');
      }
      return original.mergeIntoBase(...args);
    },
  };
});

/** Lets a test make creating a worktree fail in one repo, after the checks passed. */
const failWorktree = vi.hoisted(() => ({ repoName: null as string | null }));
vi.mock('../src/git/git', async (importOriginal) => {
  const original = await importOriginal<typeof Git>();
  return {
    ...original,
    addWorktree: async (...args: Parameters<typeof original.addWorktree>) => {
      const [repo] = args;
      if (
        failWorktree.repoName !== null &&
        repo.replace(/\\/g, '/').endsWith(`/${failWorktree.repoName}`)
      ) {
        throw new Error('disk full');
      }
      return original.addWorktree(...args);
    },
  };
});

useGitIdentity();

const open: TestApp[] = [];
afterEach(async () => {
  failMerge.repoName = null;
  failWorktree.repoName = null;
  for (const t of open.splice(0)) await t.close();
  cleanupTemp();
});

interface Shop {
  t: TestApp;
  driver: FakeDriver;
  root: string;
  parent: string;
  projectId: number;
  web: { id: number; path: string };
  api: { id: number; path: string };
}

/** A project `acme-shop` with the repos `web` and `api`, added by scanning their folder. */
async function shop(fixtures: FixtureName[] = [], delayMs = 0): Promise<Shop> {
  const queue = [...fixtures];
  const driver = new FakeDriver(() => ({
    lines: loadFixture(queue.shift() ?? 'text-only'),
    delayMs,
  }));
  const t = await makeApp(undefined, driver);
  open.push(t);
  const root = tempDir();
  const parent = join(root, 'acme-shop');
  const webPath = makeRepo(parent, 'web');
  const apiPath = makeRepo(parent, 'api');
  await t.call({ method: 'PATCH', url: '/api/settings', payload: { allowedRoots: [root] } });
  const projectId = (
    await post(t, '/api/projects', { name: 'Acme shop', keyPrefix: 'ACME' })
  ).json<{
    id: number;
  }>().id;
  const scan = await post(t, `/api/projects/${projectId}/repos/scan`, { path: parent });
  expect(scan.statusCode, scan.body).toBe(201);
  const added = scan.json<ScanReposResponse>().added;
  const id = (name: string) => added.find((r) => r.name === name)!.id;
  return {
    t,
    driver,
    root,
    parent,
    projectId,
    web: { id: id('web'), path: webPath },
    api: { id: id('api'), path: apiPath },
  };
}

async function createUpdate(s: Shop, title = 'Opening hours', linked = [s.api.id]) {
  const res = await post(s.t, `/api/projects/${s.projectId}/updates`, {
    title,
    repoId: s.web.id,
    linkedRepoIds: linked,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Update>();
}

/** A web + api update whose implement run ended: in review, with both worktrees. */
async function inReview(fixtures: FixtureName[] = ['text-only', 'qa-gen']) {
  const s = await shop(fixtures);
  const created = await createUpdate(s);
  await s.t.call({ method: 'PATCH', url: `/api/updates/${created.id}`, payload: { risk: 'high' } });
  expect((await post(s.t, `/api/updates/${created.id}/spec/start`)).statusCode).toBe(200);
  const spec = await get<Spec>(s.t, `/api/updates/${created.id}/spec`);
  await post(s.t, `/api/updates/${created.id}/spec/approve`, { hash: spec.hash });
  const run = (await post(s.t, `/api/updates/${created.id}/run`)).json<Run>();
  await waitEnded(s.t, created.id, run.id);
  const update = await get<Update>(s.t, `/api/updates/${created.id}`);
  expect(update.state).toBe('in_review');
  return {
    ...s,
    update,
    webWorktree: update.worktreePath!,
    apiWorktree: update.linkedRepos[0]!.worktreePath!,
  };
}

/** What the agent would have done: a commit in each repo. */
function agentCommits(webWorktree: string, apiWorktree: string): void {
  writeFileSync(join(webWorktree, 'hours.html'), '<p>Sat 9-14</p>\n');
  git(webWorktree, ['add', '--all']);
  git(webWorktree, ['commit', '-q', '-m', 'Show Saturday hours']);
  writeFileSync(join(apiWorktree, 'hours.js'), "export const SAT = '9-14';\n");
  git(apiWorktree, ['add', '--all']);
  git(apiWorktree, ['commit', '-q', '-m', 'Serve Saturday hours']);
}

const auditOf = (t: TestApp, action: string) =>
  t.db.select().from(auditLog).where(eq(auditLog.action, action)).all();

const branchExists = (repo: string, branch: string) =>
  git(repo, ['branch', '--list', branch]).trim() !== '';

describe('adding the repos in a folder', () => {
  it(
    'adds the repos directly inside, skipping hidden, plain and nested folders',
    async () => {
      const s = await shop();
      makeRepo(s.parent, '.hidden');
      mkdirSync(join(s.parent, 'docs'));
      makeRepo(join(s.parent, 'group'), 'deep');
      const detail = await get<ProjectDetail>(s.t, `/api/projects/${s.projectId}`);
      expect(detail.repos.map((r) => r.name).sort()).toEqual(['api', 'web']);
      expect(detail.repos.every((r) => r.baseBranch === 'main')).toBe(true);
      expect(auditOf(s.t, 'repo.add')).toHaveLength(2);

      // Scanning again adds nothing new: deep and .hidden stay out, the two repos are skipped.
      const again = await post(s.t, `/api/projects/${s.projectId}/repos/scan`, { path: s.parent });
      expect(again.statusCode).toBe(201);
      const body = again.json<ScanReposResponse>();
      expect(body.added).toEqual([]);
      expect(body.skipped.map((x) => x.reason)).toEqual([
        'already in the project',
        'already in the project',
      ]);
      expect(body.skipped.map((x) => x.path).sort()).toEqual([s.api.path, s.web.path].sort());
      expect((await get<ProjectDetail>(s.t, `/api/projects/${s.projectId}`)).repos).toHaveLength(2);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'adds only the new repos when some are already in the project',
    async () => {
      const s = await shop();
      const shopRepo = makeRepo(s.parent, 'admin');
      const res = await post(s.t, `/api/projects/${s.projectId}/repos/scan`, { path: s.parent });
      const body = res.json<ScanReposResponse>();
      expect(body.added.map((r) => r.path)).toEqual([shopRepo]);
      expect(body.skipped).toHaveLength(2);
      expect(auditOf(s.t, 'repo.add')).toHaveLength(3);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'refuses folders outside the roots and folders without repos, adding nothing',
    async () => {
      const s = await shop();
      const outside = tempDir();
      makeRepo(outside, 'other');
      const refused = await post(s.t, `/api/projects/${s.projectId}/repos/scan`, { path: outside });
      const single = await post(s.t, `/api/projects/${s.projectId}/repos`, {
        path: join(outside, 'other'),
      });
      expect(refused.statusCode).toBe(single.statusCode);
      expect(refused.statusCode).toBe(403);

      const empty = join(s.root, 'empty');
      mkdirSync(join(empty, 'notes'), { recursive: true });
      const none = await post(s.t, `/api/projects/${s.projectId}/repos/scan`, { path: empty });
      expect(none.statusCode).toBe(400);
      expect(none.json<{ message: string }>().message).toBe(
        'No git repos directly inside this folder',
      );
      expect((await get<ProjectDetail>(s.t, `/api/projects/${s.projectId}`)).repos).toHaveLength(2);
    },
    GIT_TIMEOUT_MS,
  );
});

describe('linked repos of an update', () => {
  it(
    'accepts other repos of the project and refuses the rest',
    async () => {
      const s = await shop();
      const update = await createUpdate(s);
      expect(update.linkedRepos).toEqual([
        { repoId: s.api.id, name: 'api', baseBranch: 'main', branch: null, worktreePath: null },
      ]);

      const other = (await post(s.t, '/api/projects', { name: 'Other', keyPrefix: 'OTH' })).json<{
        id: number;
      }>().id;
      const otherRepo = makeRepo(s.root, 'elsewhere');
      const otherId = (await post(s.t, `/api/projects/${other}/repos`, { path: otherRepo })).json<{
        id: number;
      }>().id;
      const create = (linkedRepoIds: number[]) =>
        post(s.t, `/api/projects/${s.projectId}/updates`, {
          title: 'x',
          repoId: s.web.id,
          linkedRepoIds,
        });
      expect((await create([otherId])).statusCode).toBe(400);
      expect((await create([s.web.id])).statusCode).toBe(400);
      expect((await create([s.api.id, s.api.id])).statusCode).toBe(400);

      const patch = (linkedRepoIds: number[]) =>
        s.t.call({ method: 'PATCH', url: `/api/updates/${update.id}`, payload: { linkedRepoIds } });
      expect((await patch([otherId])).statusCode).toBe(400);
      const cleared = await patch([]);
      expect(cleared.statusCode).toBe(200);
      expect(cleared.json<Update>().linkedRepos).toEqual([]);
      expect((await patch([s.api.id])).json<Update>().linkedRepos).toHaveLength(1);

      await post(s.t, `/api/updates/${update.id}/spec/start`);
      const late = await patch([]);
      expect(late.statusCode).toBe(409);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'uses no number for an update it refuses, and lists the linked repos with the project',
    async () => {
      const s = await shop();
      const refused = await post(s.t, `/api/projects/${s.projectId}/updates`, {
        title: 'x',
        repoId: s.web.id,
        linkedRepoIds: [s.web.id],
      });
      expect(refused.statusCode).toBe(400);
      const update = await createUpdate(s);
      expect(update.key).toBe('ACME-1');

      const list = await get<UpdateListItem[]>(s.t, `/api/projects/${s.projectId}/updates`);
      expect(list.map((u) => [u.key, u.linkedRepos.map((r) => r.name)])).toEqual([
        ['ACME-1', ['api']],
      ]);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'starts the spec with a branch and a worktree in every repo, or in none',
    async () => {
      const s = await shop();
      const update = await createUpdate(s);
      const started = (await post(s.t, `/api/updates/${update.id}/spec/start`)).json<Update>();
      const linked = started.linkedRepos[0]!;
      expect(linked.branch).toBe(started.branch);
      expect(existsSync(started.worktreePath!)).toBe(true);
      expect(existsSync(linked.worktreePath!)).toBe(true);
      expect(git(linked.worktreePath!, ['branch', '--show-current']).trim()).toBe(started.branch);
      // The linked repo has a worktree now: it cannot be unregistered.
      expect((await s.t.call({ method: 'DELETE', url: `/api/repos/${s.api.id}` })).statusCode).toBe(
        409,
      );

      // The branch of the next update already exists in api: nothing is created in web either.
      const next = await createUpdate(s, 'Holiday hours');
      git(s.api.path, ['branch', `factory/${next.key}-holiday-hours`]);
      const refused = await post(s.t, `/api/updates/${next.id}/spec/start`);
      expect(refused.statusCode).toBe(409);
      expect(refused.json<{ message: string }>().message).toMatch(/already exists in api/);
      expect(branchExists(s.web.path, `factory/${next.key}-holiday-hours`)).toBe(false);
      const after = await get<Update>(s.t, `/api/updates/${next.id}`);
      expect(after.state).toBe('idea');
      expect(after.worktreePath).toBeNull();
      expect(after.linkedRepos[0]!.worktreePath).toBeNull();
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'refuses the spec start when the base branch is missing in a linked repo',
    async () => {
      const s = await shop();
      git(s.api.path, ['branch', '-m', 'main', 'trunk']);
      const update = await createUpdate(s);
      const refused = await post(s.t, `/api/updates/${update.id}/spec/start`);
      expect(refused.statusCode).toBe(409);
      expect(refused.json<{ message: string }>().message).toBe(
        'Base branch main does not exist in api',
      );
      expect(git(s.web.path, ['branch', '--list', 'factory/*']).trim()).toBe('');
      expect((await get<Update>(s.t, `/api/updates/${update.id}`)).state).toBe('idea');
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'removes the worktrees and branches already made when one cannot be created',
    async () => {
      const s = await shop();
      const update = await createUpdate(s);
      failWorktree.repoName = 'api';
      const refused = await post(s.t, `/api/updates/${update.id}/spec/start`);
      expect(refused.statusCode).toBe(409);
      expect(refused.json<{ message: string }>().message).toMatch(/disk full/);
      expect(git(s.web.path, ['branch', '--list', 'factory/*']).trim()).toBe('');
      expect(
        git(s.web.path, ['worktree', 'list', '--porcelain']).match(/^worktree /gm),
      ).toHaveLength(1);
      const after = await get<Update>(s.t, `/api/updates/${update.id}`);
      expect(after.state).toBe('idea');
      expect(after.worktreePath).toBeNull();

      // Once the cause is gone, the spec starts.
      failWorktree.repoName = null;
      expect((await post(s.t, `/api/updates/${update.id}/spec/start`)).statusCode).toBe(200);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'discards every worktree of the update',
    async () => {
      const s = await shop();
      const update = await createUpdate(s);
      const started = (await post(s.t, `/api/updates/${update.id}/spec/start`)).json<Update>();
      const discarded = await post(s.t, `/api/updates/${update.id}/discard`);
      expect(discarded.statusCode, discarded.body).toBe(200);
      const body = discarded.json<Update>();
      expect(body.worktreePath).toBeNull();
      expect(body.linkedRepos[0]!.worktreePath).toBeNull();
      expect(existsSync(started.worktreePath!)).toBe(false);
      expect(existsSync(started.linkedRepos[0]!.worktreePath!)).toBe(false);
      // The branches stay.
      expect(branchExists(s.api.path, started.branch!)).toBe(true);
    },
    GIT_TIMEOUT_MS,
  );
});

describe('runs of a multi-repo update', () => {
  it(
    'pass --add-dir and name the linked worktrees, and run the linked setup commands',
    async () => {
      const s = await shop();
      await s.t.call({
        method: 'PATCH',
        url: `/api/repos/${s.api.id}`,
        payload: { setupCommand: 'git status' },
      });
      const update = await createUpdate(s);
      await post(s.t, `/api/updates/${update.id}/spec/start`);
      const spec = await get<Spec>(s.t, `/api/updates/${update.id}/spec`);
      await post(s.t, `/api/updates/${update.id}/spec/approve`, { hash: spec.hash });
      const run = (await post(s.t, `/api/updates/${update.id}/run`)).json<Run>();
      const detail: RunDetail = await waitEnded(s.t, update.id, run.id);
      const apiWorktree = (await get<Update>(s.t, `/api/updates/${update.id}`)).linkedRepos[0]!
        .worktreePath!;

      const { args, stdin, cwd } = s.driver.processes[0]!;
      const at = args.indexOf('--add-dir');
      expect(args.slice(at, at + 2)).toEqual(['--add-dir', apiWorktree]);
      expect(cwd).not.toBe(apiWorktree);
      const prompt = JSON.stringify(stdin[0]);
      expect(prompt).toContain(`- api: ${apiWorktree}`.replace(/\\/g, '\\\\'));
      expect(prompt).toContain('the setup command of the linked worktree');

      const setups = auditOf(s.t, 'run.setup');
      expect(setups).toHaveLength(1);
      expect(JSON.stringify(setups[0]!.details)).toContain('git status');
      expect(detail.events.map((e) => e.event.type).slice(0, 2)).toEqual([
        'setup.started',
        'setup.ended',
      ]);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'refuses a run when a linked repo is no longer inside the allowed roots',
    async () => {
      const s = await shop();
      const update = await createUpdate(s);
      await post(s.t, `/api/updates/${update.id}/spec/start`);
      const spec = await get<Spec>(s.t, `/api/updates/${update.id}/spec`);
      await post(s.t, `/api/updates/${update.id}/spec/approve`, { hash: spec.hash });
      // Only web's folder stays allowed.
      await s.t.call({
        method: 'PATCH',
        url: '/api/settings',
        payload: { allowedRoots: [s.web.path] },
      });
      const refused = await post(s.t, `/api/updates/${update.id}/run`);
      expect(refused.statusCode).toBe(403);
      expect(s.driver.processes).toHaveLength(0);
      expect((await get<Update>(s.t, `/api/updates/${update.id}`)).state).toBe('spec_approved');
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'refuses a run while another run works in any of its repos',
    async () => {
      const s = await shop([], 100);
      const multi = await createUpdate(s);
      const single = (
        await post(s.t, `/api/projects/${s.projectId}/updates`, {
          title: 'Api only',
          repoId: s.api.id,
        })
      ).json<Update>();
      const draft = await post(s.t, `/api/updates/${multi.id}/spec/draft`);
      expect(draft.statusCode, draft.body).toBe(201);
      const refused = await post(s.t, `/api/updates/${single.id}/spec/draft`);
      expect(refused.statusCode).toBe(409);
      expect(refused.json<{ message: string }>().message).toBe(
        'Another run is already working in api.',
      );
      await waitEnded(s.t, multi.id, draft.json<{ run: Run }>().run.id);
    },
    GIT_TIMEOUT_MS,
  );
});

describe('review, QA and merge of a multi-repo update', () => {
  it(
    'reads the diff and the git state of each repo, and refuses repos of another update',
    async () => {
      const c = await inReview();
      agentCommits(c.webWorktree, c.apiWorktree);
      const main = await get<UpdateDiff>(c.t, `/api/updates/${c.update.id}/diff`);
      expect(main.repoName).toBe('web');
      expect(main.files.map((f) => f.path)).toContain('hours.html');
      const api = await get<UpdateDiff>(c.t, `/api/updates/${c.update.id}/diff?repoId=${c.api.id}`);
      expect(api.repoId).toBe(c.api.id);
      expect(api.files.map((f) => f.path)).toEqual(['hours.js']);
      const file = await c.t.call({
        method: 'GET',
        url: `/api/updates/${c.update.id}/diff/file?repoId=${c.api.id}&path=hours.js`,
      });
      expect(file.statusCode).toBe(200);
      const summary = await get<GitSummary>(
        c.t,
        `/api/updates/${c.update.id}/git?repoId=${c.api.id}`,
      );
      expect(summary.repoName).toBe('api');
      expect(summary.commits.map((x) => x.subject)).toEqual(['Serve Saturday hours']);

      expect(
        (await c.t.call({ method: 'GET', url: `/api/updates/${c.update.id}/diff?repoId=9999` }))
          .statusCode,
      ).toBe(400);
      expect(
        (await c.t.call({ method: 'GET', url: `/api/updates/${c.update.id}/git?repoId=9999` }))
          .statusCode,
      ).toBe(400);
      const push = await post(c.t, `/api/updates/${c.update.id}/push`, {
        target: 'branch',
        repoId: c.api.id,
      });
      expect(push.statusCode).toBe(409);
      expect(push.json<{ message: string }>().message).toBe('api has no remote to push to.');
      expect(
        (await post(c.t, `/api/updates/${c.update.id}/push`, { target: 'branch', repoId: 9999 }))
          .statusCode,
      ).toBe(400);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'commits every worktree with changes, with one message',
    async () => {
      const c = await inReview();
      const id = c.update.id;
      // The spec is still uncommitted in the main worktree: only web gets a commit.
      const spec = await post(c.t, `/api/updates/${id}/commit`, { message: 'Spec' });
      expect(spec.statusCode, spec.body).toBe(200);
      expect(git(c.apiWorktree, ['log', '-1', '--format=%s']).trim()).not.toBe('Spec');
      writeFileSync(join(c.webWorktree, 'a.txt'), 'a\n');
      writeFileSync(join(c.apiWorktree, 'b.txt'), 'b\n');
      const summary = await get<GitSummary>(c.t, `/api/updates/${id}/git`);
      expect(summary.uncommitted).toBe(1);
      expect(summary.otherUncommitted).toEqual([{ repoId: c.api.id, repoName: 'api', files: 1 }]);
      const res = await post(c.t, `/api/updates/${id}/commit`, { message: 'Both sides' });
      expect(res.statusCode, res.body).toBe(200);
      for (const worktree of [c.webWorktree, c.apiWorktree]) {
        expect(git(worktree, ['log', '-1', '--format=%s']).trim()).toBe('Both sides');
        expect(git(worktree, ['status', '--porcelain']).trim()).toBe('');
      }
      const nothing = await post(c.t, `/api/updates/${id}/commit`, { message: 'again' });
      expect(nothing.json<{ message: string }>().message).toBe('There is nothing to commit.');
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'binds QA to the code of every repo, and merges all of them',
    async () => {
      const c = await inReview();
      const id = c.update.id;
      agentCommits(c.webWorktree, c.apiWorktree);
      writeFileSync(join(c.apiWorktree, 'loose.txt'), 'x\n');
      const dirty = await post(c.t, `/api/updates/${id}/review/approve`);
      expect(dirty.statusCode).toBe(409);
      expect(dirty.json<{ message: string }>().message).toMatch(/worktree of api has uncommitted/);
      git(c.apiWorktree, ['add', '--all']);
      git(c.apiWorktree, ['commit', '-q', '-m', 'loose']);

      await passQa(c.t, id);
      const tree = (dir: string) => git(dir, ['rev-parse', 'HEAD^{tree}']).trim();
      const expected = sha256(
        `${c.web.id}:${tree(c.webWorktree)}\n${c.api.id}:${tree(c.apiWorktree)}`,
      );
      const row = c.t.db.select().from(updates).where(eq(updates.id, id)).get()!;
      expect(row.diffHashQa).toBe(expected);

      const merged = await post(c.t, `/api/updates/${id}/merge`);
      expect(merged.statusCode, merged.body).toBe(200);
      const body = merged.json<Update>();
      expect(body.state).toBe('merged');
      expect(body.worktreePath).toBeNull();
      expect(body.linkedRepos[0]!.worktreePath).toBeNull();
      expect(existsSync(c.apiWorktree)).toBe(false);
      expect(git(c.web.path, ['log', '-1', '--format=%s', 'main']).trim()).toMatch(/^Merge /);
      expect(git(c.api.path, ['log', '-1', '--format=%s', 'main']).trim()).toMatch(/^Merge /);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'blocks the merge when the code of a linked repo changed after approval',
    async () => {
      const c = await inReview();
      const id = c.update.id;
      agentCommits(c.webWorktree, c.apiWorktree);
      await passQa(c.t, id);
      writeFileSync(join(c.apiWorktree, 'late.txt'), 'late\n');
      git(c.apiWorktree, ['add', '--all']);
      git(c.apiWorktree, ['commit', '-q', '-m', 'late change']);
      const summary = await get<GitSummary>(c.t, `/api/updates/${id}/git`);
      expect(summary.changedSinceApproval).toBe(true);
      const res = await post(c.t, `/api/updates/${id}/merge`);
      expect(res.statusCode).toBe(409);
      expect(res.json<{ message: string }>().message).toMatch(/changed after QA passed/);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'merges no repo when the base checkout of a linked repo has changes',
    async () => {
      const c = await inReview();
      const id = c.update.id;
      agentCommits(c.webWorktree, c.apiWorktree);
      await passQa(c.t, id);
      writeFileSync(join(c.api.path, 'README.md'), '# edited by hand\n');
      const webBase = git(c.web.path, ['rev-parse', 'main']).trim();

      const res = await post(c.t, `/api/updates/${id}/merge`);
      expect(res.statusCode).toBe(409);
      expect(res.json<{ message: string }>().message).toMatch(
        /^api: .*uncommitted changes on main/,
      );
      expect(git(c.web.path, ['rev-parse', 'main']).trim()).toBe(webBase);
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'merges no repo when one of them conflicts',
    async () => {
      const c = await inReview();
      const id = c.update.id;
      agentCommits(c.webWorktree, c.apiWorktree);
      await passQa(c.t, id);
      // Someone changed the same file on api's base branch meanwhile.
      writeFileSync(join(c.api.path, 'hours.js'), "export const SAT = 'closed';\n");
      git(c.api.path, ['add', '--all']);
      git(c.api.path, ['commit', '-q', '-m', 'Close on Saturdays']);
      const webBase = git(c.web.path, ['rev-parse', 'main']).trim();

      const res = await post(c.t, `/api/updates/${id}/merge`);
      expect(res.statusCode).toBe(409);
      expect(res.json<{ message: string }>().message).toMatch(
        /^api: .* conflicts with main in hours\.js/,
      );
      expect(git(c.web.path, ['rev-parse', 'main']).trim()).toBe(webBase);
      expect((await get<Update>(c.t, `/api/updates/${id}`)).state).toBe('ready_to_merge');
    },
    GIT_TIMEOUT_MS,
  );

  it(
    'reports a partial merge and finishes it on the next attempt',
    async () => {
      const c = await inReview();
      const id = c.update.id;
      agentCommits(c.webWorktree, c.apiWorktree);
      await passQa(c.t, id);

      failMerge.repoName = 'api';
      const res = await post(c.t, `/api/updates/${id}/merge`);
      expect(res.statusCode).toBe(409);
      expect(res.json<{ message: string }>().message).toMatch(/^Merged web, but not api/);
      expect((await get<Update>(c.t, `/api/updates/${id}`)).state).toBe('ready_to_merge');
      const partial = auditOf(c.t, 'git.merge.partial');
      expect(partial).toHaveLength(1);
      expect(partial[0]!.details).toMatchObject({ merged: ['web'], failed: 'api' });
      const webMerge = git(c.web.path, ['rev-parse', 'main']).trim();

      failMerge.repoName = null;
      const again = await post(c.t, `/api/updates/${id}/merge`);
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<Update>().state).toBe('merged');
      // web was not merged twice.
      expect(git(c.web.path, ['rev-parse', 'main']).trim()).toBe(webMerge);
      expect(git(c.api.path, ['log', '-1', '--format=%s', 'main']).trim()).toMatch(/^Merge /);
    },
    GIT_TIMEOUT_MS,
  );
});

describe('merge recovery of a multi-repo update', () => {
  it(
    'records the merge only when every repo is merged, then removes every worktree',
    async () => {
      const c = await inReview();
      const id = c.update.id;
      agentCommits(c.webWorktree, c.apiWorktree);
      await passQa(c.t, id);
      const branch = c.update.branch!;
      // A server restart in the middle of the merge: only web was merged.
      git(c.web.path, ['merge', '--no-ff', '-q', '-m', 'Merge web', branch]);
      await (
        await recoverMerges(c.t.db)
      ).cleanup;
      expect((await get<Update>(c.t, `/api/updates/${id}`)).state).toBe('ready_to_merge');

      git(c.api.path, ['merge', '--no-ff', '-q', '-m', 'Merge api', branch]);
      await (
        await recoverMerges(c.t.db)
      ).cleanup;
      const update = await get<Update>(c.t, `/api/updates/${id}`);
      expect(update.state).toBe('merged');
      expect(update.worktreePath).toBeNull();
      expect(update.linkedRepos[0]!.worktreePath).toBeNull();
      expect(existsSync(c.webWorktree)).toBe(false);
      expect(existsSync(c.apiWorktree)).toBe(false);
    },
    GIT_TIMEOUT_MS,
  );
});
