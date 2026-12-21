import {
  SKILL_NAME_PATTERN,
  type ProjectSkill,
  type SkillContent,
  type WriteSkillRequest,
} from '@factory/shared';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveInsideRoots } from '../fs/paths';
import { HttpError } from '../http/errors';
import { SKILL_FILE, readSkill, skillContent, skillFiles } from './files';

/** The plugin name in front of the app's skills: `factory:release-notes`. */
const PLUGIN_NAME = 'factory';
export const OWN_SOURCE = 'Written for this project';

/** What a run loads, besides what the repo brings (ADR 0012). */
export interface SkillSetup {
  /** Folder for `--plugin-dir`. Null when no skill of the app is on. */
  pluginDir: string | null;
  /**
   * Skills of the run's repos that the user switched off. The CLI switches skills off by
   * name, so one switched off in a linked repo is off in every repo of the run.
   */
  repoSkillsOff: string[];
}

interface State {
  /** By skill name: where it came from. */
  sources: Record<string, string>;
  /** By repo id: names of its skills that are off. */
  repoOff: Record<string, string[]>;
}

/**
 * The skills of each project, kept in the app's data folder and not in the repos, so adding
 * or switching one needs no commit and publishes nothing. Each project has one Claude Code
 * plugin folder: the skills that are on are in `skills/`, the others in `off/`.
 */
export class SkillStore {
  constructor(private readonly root: string) {}

  /** What to load in a run of `repoId`, with the linked repos of a multi-repo update. */
  setup(projectId: number, repoId: number, linkedRepoIds: readonly number[] = []): SkillSetup {
    const on = this.names(projectId, 'skills').length > 0;
    const { repoOff } = this.state(projectId);
    const off = [repoId, ...linkedRepoIds].flatMap((id) => repoOff[String(id)] ?? []);
    return {
      pluginDir: on ? this.dir(projectId) : null,
      repoSkillsOff: [...new Set(off)],
    };
  }

  /** The skills of the app, then those of each repo. `repos` have checked paths. */
  list(
    projectId: number,
    repos: readonly { id: number; name: string; path: string }[],
    roots: readonly string[],
  ): ProjectSkill[] {
    const state = this.state(projectId);
    const own = (['skills', 'off'] as const).flatMap((place) =>
      this.names(projectId, place).map((name): ProjectSkill => ({
        name,
        description: readSkill(this.dir(projectId, place, name), name)?.description ?? '',
        enabled: place === 'skills',
        origin: 'app',
        repo: null,
        source: state.sources[name] ?? OWN_SOURCE,
      })),
    );
    const ofRepos = repos.flatMap((repo) => {
      const off = state.repoOff[String(repo.id)] ?? [];
      const dir = join(repo.path, '.claude', 'skills');
      return skillFolders(dir).map((name): ProjectSkill => ({
        name,
        description: repoDescription(join(dir, name), name, roots),
        enabled: !off.includes(name),
        origin: 'repo',
        repo: { id: repo.id, name: repo.name },
        source: `.claude/skills/${name} in ${repo.name}`,
      }));
    });
    return [...own.sort((a, b) => a.name.localeCompare(b.name)), ...ofRepos];
  }

  has(projectId: number, name: string): boolean {
    return this.place(projectId, name) !== null;
  }

  content(projectId: number, name: string): SkillContent {
    const place = this.find(projectId, name);
    const source = this.state(projectId).sources[name] ?? OWN_SOURCE;
    const content = skillContent(this.dir(projectId, place, name), name, source);
    return { ...content, editable: source === OWN_SOURCE };
  }

  /** Copies a skill the user has just read: `hash` is what was shown. */
  add(projectId: number, from: string, name: string, source: string, hash: string): void {
    if (!SKILL_NAME_PATTERN.test(name)) {
      throw new HttpError('bad_request', `The skill's folder name is not valid: ${name}`);
    }
    if (this.has(projectId, name)) {
      throw new HttpError('conflict', `The project already has a skill named ${name}.`);
    }
    if (skillContent(from, name, source).hash !== hash) {
      throw new HttpError('conflict', 'The skill changed since you read it. Read it again.');
    }
    this.prepare(projectId);
    const target = this.dir(projectId, 'skills', name);
    try {
      for (const path of skillFiles(from)) {
        mkdirSync(dirname(join(target, path)), { recursive: true });
        copyFileSync(join(from, path), join(target, path));
      }
    } catch (error) {
      rmSync(target, { recursive: true, force: true });
      throw error;
    }
    this.saveSource(projectId, name, source);
  }

  /** Creates a skill of the project's own (`create`), or changes the text of one. */
  write(projectId: number, name: string, body: WriteSkillRequest): void {
    if (!SKILL_NAME_PATTERN.test(name)) {
      throw new HttpError('bad_request', `Not a valid skill name: ${name}`);
    }
    const current = this.place(projectId, name);
    if (body.create && current !== null) {
      throw new HttpError('conflict', `The project already has a skill named ${name}.`);
    }
    if (!body.create) {
      this.find(projectId, name);
      if ((this.state(projectId).sources[name] ?? OWN_SOURCE) !== OWN_SOURCE) {
        throw new HttpError('conflict', 'Only the skills written for this project can be edited.');
      }
    }
    this.prepare(projectId);
    const target = this.dir(projectId, current ?? 'skills', name);
    mkdirSync(target, { recursive: true });
    // A JSON string is also a valid YAML string.
    const head = `---\nname: ${name}\ndescription: ${JSON.stringify(body.description)}\n---\n`;
    writeFileSync(join(target, SKILL_FILE), `${head}\n${body.instructions}\n`, 'utf8');
    if (current === null) this.saveSource(projectId, name, OWN_SOURCE);
  }

  setEnabled(projectId: number, name: string, enabled: boolean): void {
    const place = this.find(projectId, name);
    const target = enabled ? 'skills' : 'off';
    if (place === target) return;
    mkdirSync(this.dir(projectId, target), { recursive: true });
    this.change(() =>
      renameSync(this.dir(projectId, place, name), this.dir(projectId, target, name)),
    );
  }

  setRepoSkill(projectId: number, repoId: number, name: string, enabled: boolean): void {
    const state = this.state(projectId);
    const off = new Set(state.repoOff[String(repoId)] ?? []);
    if (enabled) off.delete(name);
    else off.add(name);
    state.repoOff[String(repoId)] = [...off].sort();
    this.save(projectId, state);
  }

  remove(projectId: number, name: string): void {
    const place = this.find(projectId, name);
    this.change(() => rmSync(this.dir(projectId, place, name), { recursive: true }));
    const state = this.state(projectId);
    delete state.sources[name];
    this.save(projectId, state);
  }

  /** Windows refuses to move a folder that a running agent has open. */
  private change(action: () => void): void {
    try {
      action();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw error;
      throw new HttpError('conflict', 'An agent is using this skill. Try again when it ends.');
    }
  }

  private place(projectId: number, name: string): 'skills' | 'off' | null {
    if (!SKILL_NAME_PATTERN.test(name)) return null;
    if (existsSync(this.dir(projectId, 'skills', name, SKILL_FILE))) return 'skills';
    return existsSync(this.dir(projectId, 'off', name, SKILL_FILE)) ? 'off' : null;
  }

  private find(projectId: number, name: string): 'skills' | 'off' {
    const place = this.place(projectId, name);
    if (place === null) throw new HttpError('not_found', `The project has no skill ${name}`);
    return place;
  }

  private names(projectId: number, place: 'skills' | 'off'): string[] {
    return skillFolders(this.dir(projectId, place));
  }

  private dir(projectId: number, ...parts: string[]): string {
    return join(this.root, String(projectId), ...parts);
  }

  private prepare(projectId: number): void {
    const manifest = this.dir(projectId, '.claude-plugin', 'plugin.json');
    if (existsSync(manifest)) return;
    mkdirSync(dirname(manifest), { recursive: true });
    writeFileSync(
      manifest,
      `${JSON.stringify({
        name: PLUGIN_NAME,
        version: '1.0.0',
        description: 'Skills the user added to this project in coding-factory',
      })}\n`,
      'utf8',
    );
  }

  private saveSource(projectId: number, name: string, source: string): void {
    const state = this.state(projectId);
    state.sources[name] = source;
    this.save(projectId, state);
  }

  private state(projectId: number): State {
    try {
      const saved = JSON.parse(readFileSync(this.dir(projectId, 'state.json'), 'utf8')) as State;
      return { sources: saved.sources ?? {}, repoOff: saved.repoOff ?? {} };
    } catch {
      return { sources: {}, repoOff: {} };
    }
  }

  private save(projectId: number, state: State): void {
    mkdirSync(this.dir(projectId), { recursive: true });
    writeFileSync(this.dir(projectId, 'state.json'), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  }
}

/** A skill of a repo can be a link: its text is read only inside the allowed roots. */
function repoDescription(dir: string, name: string, roots: readonly string[]): string {
  try {
    resolveInsideRoots(join(dir, SKILL_FILE), roots);
    return readSkill(dir, name)?.description ?? '';
  } catch {
    return 'A link to a place outside the allowed folders: the app does not read it.';
  }
}

/**
 * Names of the folders with a `SKILL.md`, links included: Claude Code loads those too.
 * Empty when the folder does not exist.
 */
export function skillFolders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        (entry.isDirectory() || entry.isSymbolicLink()) &&
        existsSync(join(dir, entry.name, SKILL_FILE)),
    )
    .map((entry) => entry.name)
    .sort();
}
