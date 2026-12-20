import { FakeDriver, loadFixture } from '@factory/engine';
import type {
  ChatDetail,
  ProjectSkill,
  SkillCandidates,
  SkillContent,
  UpdateMetrics,
} from '@factory/shared';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runEvents, runs } from '../src/db/schema';
import { detectStack, rank } from '../src/skills/catalog';
import { frontmatter, skillContent } from '../src/skills/files';
import { get, post } from './flow';
import { cleanupTemp, git, makeApp, makeRepo, tempDir, type TestApp } from './helpers';

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
const skillText = (name: string, description: string, body = 'Do it.') =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

afterEach(() => cleanupTemp());

describe('frontmatter', () => {
  it.each([
    ['plain', 'description: Use it: always', 'Use it: always'],
    ['double quotes', 'description: "Say \\"hi\\""', 'Say "hi"'],
    ['single quotes', "description: 'It''s here'", "It's here"],
    ['folded', 'description: >-\n  Two\n  lines', 'Two lines'],
  ])('reads a %s text', (_name, line, expected) => {
    const text = `---\nname: x\n${line}\nversion: 1\n---\nBody`;
    expect(frontmatter(text)['description']).toBe(expected);
    expect(frontmatter(text.replaceAll('\n', '\r\n'))['description']).toBe(expected);
  });

  it('is empty without a block', () => {
    expect(frontmatter('# Title\n---\na: b\n---')).toEqual({});
  });
});

describe('skillContent', () => {
  it('lists the files and warns about what runs on the machine', () => {
    const dir = join(tempDir(), 'deploy');
    write(
      join(dir, 'SKILL.md'),
      '---\nname: deploy\ndescription: D\nallowed-tools: Bash(npm:*)\nhooks:\n  Stop: x\n---\nNow: !`git status`\nSee ${CLAUDE_PLUGIN_ROOT}/a',
    );
    write(join(dir, 'scripts', 'run.py'), 'print(1)');
    const content = skillContent(dir, 'deploy', 'here');
    expect(content.files).toEqual(['scripts/run.py']);
    expect(content.warnings).toHaveLength(5);
    expect(content.warnings[1]).toContain('Bash(npm:*)');

    write(join(dir, 'scripts', 'run.py'), 'print(2)');
    expect(skillContent(dir, 'deploy', 'here').hash).not.toBe(content.hash);
  });
});

describe('skillContent safety', () => {
  it('sees quoted keys and commands in a block', () => {
    const dir = join(tempDir(), 'deploy');
    write(
      join(dir, 'SKILL.md'),
      '---\n"allowed-tools": Bash(npm:*)\n"hooks":\n  Stop: x\n---\n```!\ngit status\n```\n',
    );
    expect(skillContent(dir, 'deploy', 'here').warnings).toHaveLength(3);
  });

  it('refuses a skill with a link inside, or that is a link', () => {
    const root = tempDir();
    const dir = join(root, 'deploy');
    write(join(dir, 'SKILL.md'), skillText('deploy', 'D'));
    write(join(root, 'secret', 'a.txt'), 'secret');
    symlinkSync(dir, join(root, 'other'), 'junction');
    expect(() => skillContent(join(root, 'other'), 'other', 'here')).toThrow(/link/);
    symlinkSync(join(root, 'secret'), join(dir, 'refs'), 'junction');
    expect(() => skillContent(dir, 'deploy', 'here')).toThrow(/link/);
  });
});

describe('suggestions', () => {
  it('finds what the repo uses, workspaces included, and puts related skills first', () => {
    const repo = tempDir();
    write(join(repo, 'package.json'), '{"devDependencies":{"vitest":"1"}}');
    write(join(repo, 'apps/web/package.json'), '{"dependencies":{"@angular/core":"22"}}');
    write(join(repo, 'node_modules/react/package.json'), '{"dependencies":{"react":"1"}}');
    write(join(repo, 'Dockerfile'), 'FROM node');
    const stack = detectStack([repo]);
    expect(stack).toEqual(['Angular', 'Web interface', 'Vitest', 'Docker']);

    const skill = (name: string, description: string) => ({
      id: name,
      name,
      description,
      source: 's',
      dir: '',
    });
    const ranked = rank(
      [
        skill('excel', 'Spreadsheets'),
        skill('vitest-tips', 'Faster tests'),
        skill('ng', 'Angular web components'),
      ],
      stack,
    );
    expect(ranked.map((c) => [c.name, c.matches])).toEqual([
      ['ng', ['Angular', 'Web interface']],
      ['vitest-tips', ['Vitest']],
      ['excel', []],
    ]);
  });
});

describe('project skills API', () => {
  let t: TestApp;
  let driver: FakeDriver;
  let home: string;
  let catalog: string;
  let repo: string;
  let projectId: number;
  let repoId: number;
  let base: string;

  beforeEach(async () => {
    driver = new FakeDriver(() => ({ lines: loadFixture('text-only') }));
    home = tempDir();
    const root = tempDir();
    write(
      join(home, 'skills/release-notes/SKILL.md'),
      skillText('release-notes', 'Write release notes'),
    );
    write(join(home, 'skills/release-notes/templates/a.md'), 'Template');
    write(join(home, 'skills/synced/1/widget/SKILL.md'), skillText('widget', 'A web page'));
    const plugin = join(home, 'plugins/cache/design/1.0.0');
    write(join(plugin, 'skills/frontend/SKILL.md'), skillText('frontend', 'Design web pages'));
    write(
      join(home, 'plugins/installed_plugins.json'),
      JSON.stringify({ version: 2, plugins: { 'design@market': [{ installPath: plugin }] } }),
    );
    catalog = makeRepo(root, 'catalog');
    write(join(catalog, 'skills/pdf/SKILL.md'), skillText('pdf', 'Read PDF files'));
    git(catalog, ['add', '.']);
    git(catalog, ['commit', '-q', '-m', 'skills']);

    t = await makeApp(undefined, driver, ':memory:', { claudeDir: home, skillCatalogUrl: catalog });
    repo = makeRepo(root, 'shop');
    write(join(repo, 'index.html'), '<h1>Shop</h1>');
    write(join(repo, '.claude/skills/prices/SKILL.md'), skillText('prices', 'How prices work'));
    await t.call({ method: 'PATCH', url: '/api/settings', payload: { allowedRoots: [root] } });
    projectId = (await post(t, '/api/projects', { name: 'Bakery', keyPrefix: 'BAK' })).json<{
      id: number;
    }>().id;
    repoId = (await post(t, `/api/projects/${projectId}/repos`, { path: repo })).json<{
      id: number;
    }>().id;
    base = `/api/projects/${projectId}/skills`;
  });

  afterEach(async () => {
    await t.close();
  });

  const candidates = () => get<SkillCandidates>(t, `${base}/candidates`);
  const preview = (id: string) =>
    get<SkillContent>(t, `/api/skills/candidate?skill=${encodeURIComponent(id)}`);
  const list = () => get<ProjectSkill[]>(t, base);
  const patch = (name: string, payload: object) =>
    t.call({ method: 'PATCH', url: `${base}/${name}`, payload });

  async function add(name: string): Promise<void> {
    const { id } = (await candidates()).candidates.find((c) => c.name === name)!;
    const res = await post(t, `${base}/add`, { id, hash: (await preview(id)).hash });
    expect(res.statusCode, res.body).toBe(201);
  }

  /** The arguments of a new run: a chat is the shortest one. */
  async function runArgs(): Promise<readonly string[]> {
    const chat = (
      await post(t, `/api/projects/${projectId}/chats`, { repoId, text: 'Hi' })
    ).json<ChatDetail>();
    await expect
      .poll(async () => (await get<ChatDetail>(t, `/api/chats/${chat.id}`)).active)
      .toBe(false);
    return driver.processes.at(-1)!.args;
  }
  const after = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1]!;

  it('offers the installed skills, related ones first, without those already here', async () => {
    const { stack, candidates: found, catalog: info } = await candidates();
    expect(stack).toEqual(['Web interface']);
    expect(found.map((c) => [c.name, c.source, c.matches])).toEqual([
      ['frontend', 'Plugin design on this computer', ['Web interface']],
      ['release-notes', 'Your Claude Code skills', []],
    ]);
    expect(info).toBeNull();
    await add('frontend');
    expect((await candidates()).candidates.map((c) => c.name)).toEqual(['release-notes']);
  });

  it('copies a skill with its files, and loads it in the next run', async () => {
    const before = await runArgs();
    expect(before).not.toContain('--plugin-dir');
    await add('release-notes');
    expect((await list()).map((s) => [s.name, s.origin, s.enabled, s.source])).toEqual([
      ['release-notes', 'app', true, 'Your Claude Code skills'],
      ['prices', 'repo', true, '.claude/skills/prices in shop'],
    ]);
    const args = await runArgs();
    const dir = after(args, '--plugin-dir');
    expect(readFileSync(join(dir, 'skills/release-notes/templates/a.md'), 'utf8')).toBe('Template');
    expect(existsSync(join(dir, '.claude-plugin/plugin.json'))).toBe(true);
    expect(after(args, '--tools').split(',')).toContain('Skill');
    expect(JSON.parse(after(args, '--settings'))).toEqual({ disableBundledSkills: true });
    // The repo itself is not touched.
    expect(git(repo, ['status', '--porcelain', '--', '.claude']).trim()).toBe('?? .claude/');
  });

  it('switches skills off, of the app and of the repo, and loads none when all are off', async () => {
    await add('release-notes');
    expect((await patch('prices', { enabled: false, repoId })).statusCode).toBe(200);
    expect(JSON.parse(after(await runArgs(), '--settings'))).toEqual({
      disableBundledSkills: true,
      skillOverrides: { prices: 'off' },
    });

    expect((await patch('release-notes', { enabled: false })).statusCode).toBe(200);
    expect((await list()).map((s) => s.enabled)).toEqual([false, false]);
    const args = await runArgs();
    expect(args).toContain('--disable-slash-commands');
    expect(args).not.toContain('--plugin-dir');
    expect(after(args, '--tools').split(',')).not.toContain('Skill');

    await patch('release-notes', { enabled: true });
    expect(await runArgs()).toContain('--plugin-dir');
  });

  it('adds only what the user read', async () => {
    const { id } = (await candidates()).candidates.find((c) => c.name === 'release-notes')!;
    const { hash } = await preview(id);
    write(join(home, 'skills/release-notes/SKILL.md'), skillText('release-notes', 'x', 'Changed'));
    expect((await post(t, `${base}/add`, { id, hash })).statusCode).toBe(409);
    expect((await list()).map((s) => s.name)).toEqual(['prices']);
    const gone = await post(t, `${base}/add`, { id: 'user/../../secret', hash });
    expect(gone.statusCode).toBe(404);
  });

  it('writes, reads, edits and removes a skill of the project', async () => {
    const put = (name: string, payload: object) =>
      t.call({ method: 'PUT', url: `${base}/${name}`, payload });
    const body = {
      create: true,
      description: 'When to say "closed": on Sundays',
      instructions: '# Hours',
    };
    expect((await put('opening-hours', body)).statusCode).toBe(200);
    const content = await get<SkillContent>(t, `${base}/opening-hours`);
    expect(content.description).toBe(body.description);
    expect(content.content).toContain('# Hours');

    await patch('opening-hours', { enabled: false });
    expect((await put('opening-hours', body)).statusCode).toBe(409);
    const edited = await put('opening-hours', { ...body, create: false, instructions: 'New' });
    expect(edited.statusCode, edited.body).toBe(200);
    await add('release-notes');
    expect((await put('release-notes', { ...body, create: false })).statusCode).toBe(409);
    expect((await get<SkillContent>(t, `${base}/release-notes`)).editable).toBe(false);
    expect((await put('missing', { ...body, create: false })).statusCode).toBe(404);
    const own = (await list()).find((s) => s.name === 'opening-hours')!;
    expect(own).toMatchObject({ enabled: false, source: 'Written for this project' });

    expect((await put('..', body)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await put('Bad_Name', body)).statusCode).toBe(400);
    const removed = await t.call({ method: 'DELETE', url: `${base}/opening-hours` });
    expect(removed.json<ProjectSkill[]>().map((s) => s.name)).toEqual(['release-notes', 'prices']);
    expect((await t.call({ method: 'GET', url: `${base}/opening-hours` })).statusCode).toBe(404);
  });

  it('downloads the public skills only when asked, and keeps them after a failed refresh', async () => {
    const res = await post(t, '/api/skills/catalog');
    expect(res.statusCode, res.body).toBe(201);
    const found = await candidates();
    expect(found.catalog?.sha).toBe(git(catalog, ['rev-parse', 'HEAD']).trim());
    expect(found.candidates.find((c) => c.name === 'pdf')?.source).toContain('anthropics/skills');
    await add('pdf');

    // Two clicks share one download.
    const twice = await Promise.all([1, 2].map(() => post(t, '/api/skills/catalog')));
    expect(twice.map((r) => r.statusCode)).toEqual([201, 201]);
    found.catalog = (await candidates()).catalog;

    git(catalog, ['update-ref', '-d', 'HEAD']);
    git(catalog, ['symbolic-ref', 'HEAD', 'refs/heads/none']);
    expect((await post(t, '/api/skills/catalog')).statusCode).toBe(409);
    expect((await candidates()).catalog).toEqual(found.catalog);
  });

  it('loads linked skills of a repo, and reads only those inside the allowed folders', async () => {
    const skills = join(repo, '.claude/skills');
    mkdirSync(join(repo, '.agents'));
    renameSync(join(skills, 'prices'), join(repo, '.agents/My_Prices'));
    symlinkSync(join(repo, '.agents/My_Prices'), join(skills, 'My_Prices'), 'junction');
    expect(await runArgs()).not.toContain('--disable-slash-commands');
    const inside = await get<SkillContent>(t, `${base}/My_Prices?repoId=${repoId}`);
    expect(inside.content).toContain('How prices work');
    expect((await patch('My_Prices', { enabled: false, repoId })).statusCode).toBe(200);
    expect((await patch('nothing', { enabled: false, repoId })).statusCode).toBe(404);

    const outside = tempDir();
    write(join(outside, 'private/SKILL.md'), skillText('private', 'Top secret'));
    symlinkSync(join(outside, 'private'), join(skills, 'private'), 'junction');
    const shown = (await list()).find((s) => s.name === 'private')!;
    expect(shown.description).toContain('outside the allowed folders');
    const res = await t.call({ method: 'GET', url: `${base}/private?repoId=${repoId}` });
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('secret');
  });

  it('counts the skills an update used', async () => {
    const update = (
      await post(t, `/api/projects/${projectId}/updates`, { title: 'Hours', repoId })
    ).json<{ id: number }>();
    const at = new Date();
    const run = t.db
      .insert(runs)
      .values({ updateId: update.id, kind: 'implement', status: 'done', startedAt: at })
      .returning()
      .get();
    const call = (name: string, input: object, seq: number) => ({
      runId: run.id,
      seq,
      type: 'tool.call',
      payload: { type: 'tool.call' as const, id: `t${seq}`, name, input, parentToolUseId: null },
      createdAt: at,
    });
    t.db
      .insert(runEvents)
      .values([
        call('Skill', { skill: 'factory:release-notes' }, 1),
        call('Read', { file_path: 'a' }, 2),
        call('Skill', { skill: 'prices' }, 3),
        call('Skill', { skill: 'prices' }, 4),
      ])
      .run();
    const metrics = await get<UpdateMetrics>(t, `/api/updates/${update.id}/metrics`);
    expect(metrics.skills).toEqual([
      { name: 'prices', uses: 2 },
      { name: 'release-notes', uses: 1 },
    ]);
  });
});
