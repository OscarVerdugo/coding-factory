import type { StartRunInput } from '@factory/engine';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { skillFolders, type SkillSetup } from '../skills/skill-store';

/**
 * Used when no model is set in the app: the user's own Claude Code settings are not read.
 * The Settings page names it in "App default (Opus)" (`settings.page.ts`): change both.
 */
export const DEFAULT_MODEL = 'opus';

type Profile = Pick<
  StartRunInput,
  'model' | 'repoConfigOnly' | 'disableSkills' | 'skillsOff' | 'pluginDir' | 'tools'
>;

/**
 * What a run loads at the start (ADR 0010): the repo's own configuration and the tools the
 * work needs. Skills and subagents cost tokens in every run, so they are there only when
 * the repo or the project has some switched on (ADR 0011).
 */
function profile(
  cwd: string,
  settings: { defaultModel: string | null },
  skills: SkillSetup,
  tools: readonly string[],
): Profile {
  const own = (name: string) => join(cwd, '.claude', name);
  const withSkills =
    skills.pluginDir !== null ||
    existsSync(own('commands')) ||
    skillFolders(own('skills')).some((name) => !skills.repoSkillsOff.includes(name));
  return {
    model: settings.defaultModel ?? DEFAULT_MODEL,
    repoConfigOnly: true,
    disableSkills: !withSkills,
    ...(withSkills && skills.repoSkillsOff.length > 0 ? { skillsOff: skills.repoSkillsOff } : {}),
    ...(skills.pluginDir !== null ? { pluginDir: skills.pluginDir } : {}),
    tools: [
      ...tools,
      ...(existsSync(own('agents')) ? ['Agent'] : []),
      ...(withSkills ? ['Skill'] : []),
    ],
  };
}

/** For the runs of an update's session: the spec, the code and its fixes. Equal in all of them. */
export const sessionProfile = (
  cwd: string,
  settings: { defaultModel: string | null },
  skills: SkillSetup,
): Profile => profile(cwd, settings, skills, ['Read', 'Grep', 'Glob', 'Bash', 'Edit', 'Write']);

/** For a chat: only tools that read, because it works in the user's main checkout (ADR 0012). */
export function chatProfile(
  cwd: string,
  settings: { defaultModel: string | null },
  skills: SkillSetup,
): Profile {
  const base = profile(cwd, settings, skills, ['Read', 'Grep', 'Glob']);
  return { ...base, tools: (base.tools ?? []).filter((tool) => tool !== 'Agent') };
}

/** For a `qa_gen` run, which has its own session and only reads. */
export const readOnlyProfile = (
  cwd: string,
  settings: { defaultModel: string | null },
  skills: SkillSetup,
): Profile => profile(cwd, settings, skills, ['Read', 'Grep', 'Glob', 'Bash']);
