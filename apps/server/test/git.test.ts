import type { FixtureName } from '@factory/engine';
import type { DiffFileContent, GitSummary, Run, Update, UpdateDiff } from '@factory/shared';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GIT_TIMEOUT_MS,
  agentCommits,
  get,
  inReview as flowInReview,
  passQa,
  post,
  useGitIdentity,
  waitEnded,
  type Ctx,
} from './flow';
import { cleanupTemp, git, tempDir, type TestApp } from './helpers';

useGitIdentity();

let t: TestApp | null = null;
afterEach(async () => {
  await t?.close();
  t = null;
  cleanupTemp();
});

const inReview = (fixtures?: FixtureName[]): Promise<Ctx> =>
  flowInReview((app) => (t = app), fixtures);

describe('update diff', { timeout: GIT_TIMEOUT_MS }, () => {
  it('lists committed, uncommitted and untracked changes from the merge base', async () => {
    const { t, update, worktree } = await inReview();
    agentCommits(worktree);
    writeFileSync(
      join(worktree, 'hours.js'),
      "export const HOURS = { mon: '8-18', sat: '9-14', sun: null };\n",
    );
    mkdirSync(join(worktree, 'src'));
    writeFileSync(join(worktree, 'src', 'notice.js'), 'one\ntwo\n');

    const diff = await get<UpdateDiff>(t, `/api/updates/${update.id}/diff`);
    expect(diff).toMatchObject({ baseBranch: 'main', branch: update.branch, behindBase: 0 });
    expect(diff.commits.map((c) => c.subject)).toEqual(['Add Saturday hours']);
    const byPath = Object.fromEntries(diff.files.map((f) => [f.path, f]));
    expect(byPath['hours.js']).toMatchObject({
      status: 'modified',
      uncommitted: true,
      additions: 1,
      deletions: 1,
    });
    expect(byPath['new-name.js']).toMatchObject({
      status: 'renamed',
      oldPath: 'old-name.js',
      uncommitted: false,
    });
    expect(byPath['gone.txt']).toMatchObject({ status: 'deleted', deletions: 1 });
    expect(byPath['src/notice.js']).toMatchObject({
      status: 'added',
      uncommitted: true,
      additions: 2,
    });

    const file = await get<DiffFileContent>(t, `/api/updates/${update.id}/diff/file?path=hours.js`);
    expect(file.oldContent).toBe("export const HOURS = { mon: '8-18' };\n");
    expect(file.newContent).toContain('sun: null');
    const deleted = await get<DiffFileContent>(
      t,
      `/api/updates/${update.id}/diff/file?path=gone.txt`,
    );
    expect(deleted).toMatchObject({ oldContent: 'bye\n', newContent: null });
  });

  it('reads only files that are part of the diff', async () => {
    const { t, update } = await inReview();
    for (const path of ['README.md', '../shop/README.md', 'C:/Windows/win.ini']) {
      const res = await t.call({
        method: 'GET',
        url: `/api/updates/${update.id}/diff/file?path=${encodeURIComponent(path)}`,
      });
      expect(res.statusCode, path).toBe(404);
    }
  });

  it('marks binary files and does not send their content', async () => {
    const { t, update, worktree } = await inReview();
    writeFileSync(join(worktree, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    const diff = await get<UpdateDiff>(t, `/api/updates/${update.id}/diff`);
    expect(diff.files.find((f) => f.path === 'logo.png')).toMatchObject({
      binary: true,
      additions: null,
    });
    const file = await get<DiffFileContent>(t, `/api/updates/${update.id}/diff/file?path=logo.png`);
    expect(file).toMatchObject({ binary: true, oldContent: null, newContent: null });
  });
});

describe('commit and review', { timeout: GIT_TIMEOUT_MS }, () => {
  it('commits the worktree, refuses approval while changes are uncommitted, then approves into QA', async () => {
    const { t, update, worktree } = await inReview();
    writeFileSync(join(worktree, 'hours.js'), "export const HOURS = { mon: '8-17' };\n");

    const early = await post(t, `/api/updates/${update.id}/review/approve`);
    expect(early.statusCode).toBe(409);
    expect(early.json<{ message: string }>().message).toMatch(/uncommitted/);

    const commit = await post(t, `/api/updates/${update.id}/commit`, {
      message: 'Close at 17 on Mondays',
    });
    expect(commit.statusCode, commit.body).toBe(200);
    expect(git(worktree, ['log', '-1', '--format=%s']).trim()).toBe('Close at 17 on Mondays');
    expect(
      (await post(t, `/api/updates/${update.id}/commit`, { message: 'again' })).statusCode,
    ).toBe(409);

    const approved = await post(t, `/api/updates/${update.id}/review/approve`);
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json<Update>().state).toBe('qa');
    const [qaRun] = await get<Run[]>(t, `/api/updates/${update.id}/runs`);
    await waitEnded(t, update.id, qaRun!.id);

    // A commit after approval sends the update back to review.
    writeFileSync(join(worktree, 'hours.js'), "export const HOURS = { mon: '8-16' };\n");
    const late = await post(t, `/api/updates/${update.id}/commit`, { message: 'Earlier' });
    expect(late.json<Update>().state).toBe('in_review');
  });

  it('"Request changes" resumes the agent session in a fix run and returns to review', async () => {
    const { t, driver, update } = await inReview(['text-only', 'text-only']);
    const res = await post(t, `/api/updates/${update.id}/review/request-changes`, {
      comment: 'Saturday closes at 13, not 14.',
    });
    expect(res.statusCode, res.body).toBe(201);
    const run = res.json<Run>();
    expect(run.kind).toBe('fix');
    expect((await get<Update>(t, `/api/updates/${update.id}`)).state).toBe('running');

    const detail = await waitEnded(t, update.id, run.id);
    const first = detail.events[0]!.event;
    expect(first.type === 'user.message' && first.text).toContain('Saturday closes at 13, not 14.');
    const runs = await get<Run[]>(t, `/api/updates/${update.id}/runs`);
    const implement = runs.find((r) => r.kind === 'implement')!;
    const args = driver.processes[1]!.args;
    expect(args[args.indexOf('--resume') + 1]).toBe(implement.sessionId);
    expect((await get<Update>(t, `/api/updates/${update.id}`)).state).toBe('in_review');

    expect(
      (await post(t, `/api/updates/${update.id}/review/request-changes`, { comment: ' ' }))
        .statusCode,
    ).toBe(400);
  });
});

describe('merge', { timeout: GIT_TIMEOUT_MS }, () => {
  async function ready(): Promise<Ctx> {
    const ctx = await inReview(['text-only', 'qa-gen']);
    agentCommits(ctx.worktree);
    await passQa(ctx.t, ctx.update.id);
    return ctx;
  }

  it('merges with a merge commit in the clean checkout of the base branch, then removes the worktree', async () => {
    const { t, repo, update, worktree } = await ready();
    const summary = await get<GitSummary>(t, `/api/updates/${update.id}/git`);
    expect(summary.baseCheckout).toMatchObject({ dirty: false });
    expect(summary.baseCheckout.path?.toLowerCase()).toBe(repo.toLowerCase());
    expect(summary.commits.map((c) => c.subject)).toContain('Add Saturday hours');

    const res = await post(t, `/api/updates/${update.id}/merge`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Update>()).toMatchObject({ state: 'merged', worktreePath: null });
    expect(existsSync(worktree)).toBe(false);
    // Merge commit on main in the user's checkout, files updated there; the branch is kept.
    expect(git(repo, ['log', '-1', '--format=%P']).trim().split(' ')).toHaveLength(2);
    expect(git(repo, ['log', '-1', '--format=%s']).trim()).toBe(
      `Merge ${update.branch}: ${update.key} Weekend hours`,
    );
    expect(readFileSync(join(repo, 'hours.js'), 'utf8')).toContain('sat');
    expect(git(repo, ['branch', '--list', update.branch!]).trim()).not.toBe('');
  });

  it('refuses when the base checkout has uncommitted changes', async () => {
    const { t, repo, update } = await ready();
    writeFileSync(join(repo, 'README.md'), '# local edit\n');
    const res = await post(t, `/api/updates/${update.id}/merge`);
    expect(res.statusCode).toBe(409);
    expect(res.json<{ message: string }>().message).toMatch(/uncommitted changes on main/);
    expect((await get<Update>(t, `/api/updates/${update.id}`)).state).toBe('ready_to_merge');
  });

  it('merges without a working tree when the base branch is not checked out anywhere', async () => {
    const { t, repo, update } = await ready();
    git(repo, ['switch', '-q', '-c', 'other']);
    const before = git(repo, ['rev-parse', 'main']).trim();
    const res = await post(t, `/api/updates/${update.id}/merge`);
    expect(res.statusCode, res.body).toBe(200);
    const after = git(repo, ['rev-parse', 'main']).trim();
    expect(git(repo, ['log', '-1', '--format=%P', 'main']).trim().split(' ')).toEqual([
      before,
      git(repo, ['rev-parse', update.branch!]).trim(),
    ]);
    expect(after).not.toBe(before);
    // The user's checkout (on `other`) is untouched.
    expect(readFileSync(join(repo, 'hours.js'), 'utf8')).not.toContain('sat');
    expect(git(repo, ['status', '--porcelain']).trim()).toBe('');
  });

  it('reports conflicts and changes nothing, with or without a checkout', async () => {
    for (const checkedOut of [true, false]) {
      const { t, repo, update } = await ready();
      writeFileSync(join(repo, 'hours.js'), "export const HOURS = { mon: '7-19' };\n");
      git(repo, ['commit', '-q', '-am', 'Change hours on main']);
      if (!checkedOut) git(repo, ['switch', '-q', '-c', 'other']);
      const before = git(repo, ['rev-parse', 'main']).trim();
      const res = await post(t, `/api/updates/${update.id}/merge`);
      expect(res.statusCode).toBe(409);
      expect(res.json<{ message: string }>().message).toMatch(/conflicts with main in hours\.js/);
      expect(git(repo, ['rev-parse', 'main']).trim()).toBe(before);
      expect(existsSync(join(repo, '.git', 'MERGE_HEAD'))).toBe(false);
      expect(git(repo, ['status', '--porcelain']).trim()).toBe('');
      expect((await get<Update>(t, `/api/updates/${update.id}`)).state).toBe('ready_to_merge');
      await t.close();
      cleanupTemp();
    }
    t = null;
  });

  it('refuses before the code is approved', async () => {
    const { t, update } = await inReview();
    expect((await post(t, `/api/updates/${update.id}/merge`)).statusCode).toBe(409);
  });
});

describe('push', { timeout: GIT_TIMEOUT_MS }, () => {
  it('pushes the branch and, after the merge, the base branch; never without a remote', async () => {
    const { t, repo, update, worktree } = await inReview(['text-only', 'qa-gen']);
    expect((await post(t, `/api/updates/${update.id}/push`, { target: 'branch' })).statusCode).toBe(
      409,
    );

    const remote = join(tempDir(), 'remote.git');
    git(tempDir(), ['init', '-q', '--bare', remote]);
    git(repo, ['remote', 'add', 'origin', remote]);
    git(repo, ['push', '-q', 'origin', 'main']);
    agentCommits(worktree);

    let summary = await get<GitSummary>(t, `/api/updates/${update.id}/git`);
    expect(summary).toMatchObject({ remote: 'origin', branchOnRemote: false });
    expect(summary.unpushed.length).toBeGreaterThan(0);

    const pushed = await post(t, `/api/updates/${update.id}/push`, { target: 'branch' });
    expect(pushed.statusCode, pushed.body).toBe(200);
    summary = pushed.json<GitSummary>();
    expect(summary).toMatchObject({ branchOnRemote: true, unpushed: [] });
    expect(git(remote, ['branch', '--list', update.branch!]).trim()).not.toBe('');

    expect((await post(t, `/api/updates/${update.id}/push`, { target: 'base' })).statusCode).toBe(
      409,
    );
    await passQa(t, update.id);
    expect((await post(t, `/api/updates/${update.id}/merge`)).statusCode).toBe(200);
    summary = await get<GitSummary>(t, `/api/updates/${update.id}/git`);
    // The merge commit and the branch's commit are new on main.
    expect(summary.baseUnpushed).toHaveLength(2);
    const base = await post(t, `/api/updates/${update.id}/push`, { target: 'base' });
    expect(base.statusCode, base.body).toBe(200);
    expect(base.json<GitSummary>().baseUnpushed).toEqual([]);
    expect(git(remote, ['rev-parse', 'main']).trim()).toBe(git(repo, ['rev-parse', 'main']).trim());
  });
});
