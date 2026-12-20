import type { StartRunInput } from '@factory/engine';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Used when no model is set in the app: the user's own Claude Code settings are not read.
 * The Settings page names it in "App default (Opus)" (`settings.page.ts`): change both.
 */
export const DEFAULT_MODEL = 'opus';

type Profile = Pick<StartRunInput, 'model' | 'repoConfigOnly' | 'disableSkills' | 'tools'>;

/**
 * What a run loads at the start (ADR 0010): the repo's own configuration and the tools the
 * work needs. Skills and subagents cost tokens in every run, so they are there only when
 * the repo has its own.
 */
function profile(
  cwd: string,
  settings: { defaultModel: string | null },
  tools: readonly string[],
): Profile {
  const has = (...names: string[]) => names.some((name) => existsSync(join(cwd, '.claude', name)));
  const skills = has('skills', 'commands');
  return {
    model: settings.defaultModel ?? DEFAULT_MODEL,
    repoConfigOnly: true,
    disableSkills: !skills,
    tools: [...tools, ...(has('agents') ? ['Agent'] : []), ...(skills ? ['Skill'] : [])],
  };
}

/** For the runs of an update's session: the spec, the code and its fixes. Equal in all of them. */
export const sessionProfile = (cwd: string, settings: { defaultModel: string | null }): Profile =>
  profile(cwd, settings, ['Read', 'Grep', 'Glob', 'Bash', 'Edit', 'Write']);

/** For a `qa_gen` run, which has its own session and only reads. */
export const readOnlyProfile = (cwd: string, settings: { defaultModel: string | null }): Profile =>
  profile(cwd, settings, ['Read', 'Grep', 'Glob', 'Bash']);
