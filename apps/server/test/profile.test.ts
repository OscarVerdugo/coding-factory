import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readOnlyProfile, sessionProfile } from '../src/runs/profile';
import { SkillStore } from '../src/skills/skill-store';

const NO_SKILLS = { pluginDir: null, repoSkillsOff: [] };
const CWD = join(tmpdir(), 'factory-test-unused-profile');

describe.each([
  ['sessionProfile', sessionProfile],
  ['readOnlyProfile', readOnlyProfile],
])('%s model', (_name, profile) => {
  it('uses the model saved in the settings', () => {
    expect(profile(CWD, { defaultModel: 'sonnet' }, NO_SKILLS).model).toBe('sonnet');
  });

  it('uses opus when no model is saved', () => {
    expect(profile(CWD, { defaultModel: null }, NO_SKILLS).model).toBe('opus');
  });
});

describe('skills of the linked repos', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A worktree with these folders under `.claude`, such as `skills/prices`. */
  function worktree(...folders: string[]): string {
    const dir = mkdtempSync(join(tmpdir(), 'factory-profile-'));
    made.push(dir);
    for (const folder of folders) {
      mkdirSync(join(dir, '.claude', folder), { recursive: true });
      if (folder.startsWith('skills/')) {
        const name = folder.slice('skills/'.length);
        writeFileSync(
          join(dir, '.claude', folder, 'SKILL.md'),
          `---\nname: ${name}\ndescription: x\n---\n`,
        );
      }
    }
    return dir;
  }

  const settings = { defaultModel: null };

  it('loads the skills, commands and agents of a linked worktree', () => {
    const main = worktree();
    expect(sessionProfile(main, settings, NO_SKILLS).disableSkills).toBe(true);

    const withSkill = sessionProfile(main, settings, NO_SKILLS, [worktree('skills/prices')]);
    expect(withSkill.disableSkills).toBe(false);
    expect(withSkill.tools).toContain('Skill');

    expect(sessionProfile(main, settings, NO_SKILLS, [worktree('commands')]).disableSkills).toBe(
      false,
    );
    expect(readOnlyProfile(main, settings, NO_SKILLS, [worktree('agents')]).tools).toContain(
      'Agent',
    );
  });

  it('switches off what the user switched off in a linked repo', () => {
    const main = worktree('skills/menu');
    const linked = worktree('skills/prices');
    const skills = { pluginDir: null, repoSkillsOff: ['prices'] };
    expect(sessionProfile(main, settings, skills, [linked])).toMatchObject({
      disableSkills: false,
      skillsOff: ['prices'],
    });
    // Only a skill that is off: nothing to load.
    expect(sessionProfile(worktree(), settings, skills, [linked]).disableSkills).toBe(true);
  });
});

describe('SkillStore.setup', () => {
  it('joins what is switched off in the main repo and in the linked ones', () => {
    const root = mkdtempSync(join(tmpdir(), 'factory-skills-'));
    try {
      const store = new SkillStore(root);
      mkdirSync(join(root, '1'), { recursive: true });
      writeFileSync(
        join(root, '1', 'state.json'),
        JSON.stringify({ sources: {}, repoOff: { '10': ['a'], '11': ['b', 'a'], '12': ['c'] } }),
      );
      expect(store.setup(1, 10).repoSkillsOff).toEqual(['a']);
      expect(store.setup(1, 10, [11]).repoSkillsOff).toEqual(['a', 'b']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
