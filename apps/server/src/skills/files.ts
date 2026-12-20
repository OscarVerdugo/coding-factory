import type { SkillContent } from '@factory/shared';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from '../http/errors';

export const SKILL_FILE = 'SKILL.md';

/** A skill is text and a few scripts. Anything larger is refused instead of copied. */
const MAX_FILES = 400;
const MAX_BYTES = 50 * 1024 * 1024;
const SKIPPED = new Set(['node_modules', '.git']);

/** `key: value` pairs at the top of a `SKILL.md`. Only plain, quoted and folded texts are read. */
export function frontmatter(content: string): Record<string, string> {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  const fields: Record<string, string> = {};
  if (!match) return fields;
  let key: string | null = null;
  for (const line of match[1]!.split(/\r?\n/)) {
    const pair = /^(["']?)([A-Za-z][\w-]*)\1\s*:(?:\s+(.*))?$/.exec(line);
    if (pair) {
      key = pair[2]!;
      const value = (pair[3] ?? '').trim();
      fields[key] = /^[>|][+-]?$/.test(value) ? '' : value;
    } else if (key !== null && line.trim() !== '') {
      fields[key] = `${fields[key]} ${line.trim()}`.trim();
    }
  }
  for (const [name, value] of Object.entries(fields)) fields[name] = unquote(value);
  return fields;
}

function unquote(value: string): string {
  if (value.length > 1 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return String(JSON.parse(value));
    } catch {
      return value.slice(1, -1);
    }
  }
  return value;
}

/** Files of a skill, relative with `/`. One with links is refused: they could point anywhere. */
export function skillFiles(dir: string): string[] {
  const files: string[] = [];
  let bytes = 0;
  const walk = (prefix: string): void => {
    const entries = readdirSync(join(dir, prefix), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) walk(path);
      } else if (entry.isSymbolicLink()) {
        throw new HttpError('bad_request', `This skill has a link, which is not allowed: ${path}`);
      } else if (entry.isFile()) {
        files.push(path);
        bytes += statSync(join(dir, path)).size;
        if (files.length > MAX_FILES || bytes > MAX_BYTES) {
          throw new HttpError('bad_request', 'This skill is too large to add.');
        }
      }
    }
  };
  walk('');
  return files;
}

/** Name and description, or null when the folder is not a skill. */
export function readSkill(
  dir: string,
  folder: string,
): { name: string; description: string } | null {
  const file = join(dir, SKILL_FILE);
  if (!existsSync(file)) return null;
  const { description } = frontmatter(readFileSync(file, 'utf8'));
  return { name: folder, description: description ?? '' };
}

/** Everything to show before a skill is added. */
export function skillContent(dir: string, name: string, source: string): SkillContent {
  if (lstatSync(dir).isSymbolicLink()) {
    throw new HttpError('bad_request', 'This skill is a link to another folder.');
  }
  const files = skillFiles(dir);
  const content = readFileSync(join(dir, SKILL_FILE), 'utf8');
  const fields = frontmatter(content);
  const hash = createHash('sha256');
  for (const path of files) hash.update(`${path}\0`).update(readFileSync(join(dir, path)));

  const others = files.filter((path) => path !== SKILL_FILE);
  const scripts = others.filter((path) => /\.(m?[jt]s|cjs|py|sh|ps1|bat|cmd|rb|exe)$/i.test(path));
  const warnings: string[] = [];
  if (scripts.length > 0) {
    warnings.push(`It has ${scripts.length} script files that the agent may ask to run.`);
  }
  if (fields['allowed-tools'] !== undefined) {
    warnings.push(
      `While it is in use, these tools run without asking you: ${fields['allowed-tools']}.`,
    );
  }
  if (fields['hooks'] !== undefined) {
    warnings.push('It has hooks: commands that run on your machine by themselves.');
  }
  if (/!`[^`]+`|^\s*`{3,}\s*!/m.test(content)) {
    warnings.push('It runs commands when it loads, to add their output to its instructions.');
  }
  if (content.includes('CLAUDE_PLUGIN_ROOT')) {
    warnings.push('It uses files of its plugin that are not copied, so parts may not work.');
  }
  return {
    name,
    description: fields['description'] ?? '',
    source,
    content,
    files: others,
    editable: false,
    warnings,
    hash: hash.digest('hex'),
  };
}
