import type { SkillCandidate } from '@factory/shared';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { gitErrorLine, runGit } from '../git/git';
import { HttpError } from '../http/errors';
import { readSkill } from './files';

/** Anthropic's public skills. Downloaded only when the user asks for it. */
export const CATALOG_URL = 'https://github.com/anthropics/skills.git';
const CATALOG_NAME = 'anthropics/skills';
const CLONE_TIMEOUT_MS = 2 * 60 * 1000;
const MAX_DEPTH = 6;
/** `synced` has the skills of claude.ai, which are for that app and not for a repo. */
const SKIPPED = new Set(['node_modules', '.git', 'synced']);

export interface CatalogInfo {
  sha: string;
  fetchedAt: string;
}

/** A skill found on this computer, with the folder it is in. */
export interface FoundSkill extends Omit<SkillCandidate, 'matches'> {
  dir: string;
}

/**
 * The skills the user can add: the ones installed in their Claude Code and a local copy of
 * Anthropic's public repo. Reads only skill folders of `~/.claude`, never its settings or login.
 */
export class SkillCatalog {
  private refreshing: Promise<CatalogInfo> | null = null;

  constructor(
    /** Where the copy of the public repo goes. */
    private readonly root: string,
    /** The user's `~/.claude`. */
    private readonly claudeDir: string,
    private readonly url: string = CATALOG_URL,
  ) {}

  info(): CatalogInfo | null {
    try {
      const info = JSON.parse(readFileSync(join(this.root, 'catalog.json'), 'utf8')) as CatalogInfo;
      return existsSync(this.copy()) ? info : null;
    } catch {
      return null;
    }
  }

  /** Every skill once: the first with a name wins, the user's own before the rest. */
  find(): FoundSkill[] {
    const info = this.info();
    const all = [
      ...this.scan(join(this.claudeDir, 'skills'), 'user', 'Your Claude Code skills'),
      ...this.plugins().flatMap(({ name, dir }) =>
        this.scan(dir, `plugin:${name}`, `Plugin ${name} on this computer`),
      ),
      ...(info === null
        ? []
        : this.scan(this.copy(), 'public', `${CATALOG_NAME} at ${info.sha.slice(0, 7)}`)),
    ];
    const names = new Set<string>();
    return all.filter(({ name }) => !names.has(name) && names.add(name));
  }

  /** Downloads the public repo again. Two requests at once share one download. */
  refresh(): Promise<CatalogInfo> {
    this.refreshing ??= this.download().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** The copy in use stays until the new one is complete, and comes back if the change fails. */
  private async download(): Promise<CatalogInfo> {
    const next = join(this.root, 'next');
    const old = join(this.root, 'old');
    const remove = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 5 });
    try {
      mkdirSync(this.root, { recursive: true });
      await remove(next);
      // Left by a server that stopped in the middle of the change.
      if (existsSync(old) && !existsSync(this.copy())) await rename(old, this.copy());
      await remove(old);
      await runGit(
        this.root,
        ['-c', 'core.symlinks=false', 'clone', '--quiet', '--depth', '1', this.url, next],
        { timeoutMs: CLONE_TIMEOUT_MS },
      );
      const sha = (await runGit(next, ['rev-parse', 'HEAD'])).trim();
      await remove(join(next, '.git'));
      const had = existsSync(this.copy());
      if (had) await rename(this.copy(), old);
      try {
        await rename(next, this.copy());
      } catch (error) {
        if (had) await rename(old, this.copy());
        throw error;
      }
      await remove(old).catch(() => undefined);
      const info: CatalogInfo = { sha, fetchedAt: new Date().toISOString() };
      writeFileSync(join(this.root, 'catalog.json'), `${JSON.stringify(info)}\n`, 'utf8');
      return info;
    } catch (error) {
      await remove(next).catch(() => undefined);
      throw new HttpError('conflict', `Could not download the skills: ${gitErrorLine(error)}`);
    }
  }

  private copy(): string {
    return join(this.root, 'public');
  }

  private plugins(): { name: string; dir: string }[] {
    try {
      const { plugins } = JSON.parse(
        readFileSync(join(this.claudeDir, 'plugins', 'installed_plugins.json'), 'utf8'),
      ) as { plugins: Record<string, { installPath?: unknown }[]> };
      return Object.entries(plugins).flatMap(([id, installs]) => {
        const dir = installs[0]?.installPath;
        return typeof dir === 'string' ? [{ name: id.split('@')[0]!, dir }] : [];
      });
    } catch {
      return [];
    }
  }

  /** Every folder with a `SKILL.md` below `base`. A skill has no skills inside. */
  private scan(base: string, id: string, source: string): FoundSkill[] {
    const found: FoundSkill[] = [];
    const walk = (dir: string, depth: number): void => {
      const skill = dir === base ? null : readSkill(dir, basename(dir).toLowerCase());
      if (skill !== null) {
        const path = relative(base, dir).split(sep).join('/');
        found.push({ id: `${id}/${path}`, ...skill, source, dir });
        return;
      }
      if (depth === MAX_DEPTH) return;
      for (const entry of entries(dir)) {
        if (entry.isDirectory() && !SKIPPED.has(entry.name)) {
          walk(join(dir, entry.name), depth + 1);
        }
      }
    };
    if (existsSync(base)) walk(base, 0);
    return found;
  }
}

/** What a folder has, or nothing when it cannot be read: one bad folder must not stop a search. */
function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

interface Technology {
  name: string;
  /** Packages that show the project uses it. */
  packages?: RegExp;
  /** Files at the top of the repo that show it. */
  files?: RegExp;
  /** How a skill about it mentions it. */
  mention: RegExp;
}

const UI_PACKAGES =
  /^(@angular\/core|react|vue|svelte|solid-js|next|nuxt|astro|preact|lit|react-native)$/;

const TECHNOLOGIES: readonly Technology[] = [
  { name: 'Angular', packages: /^@angular\/core$/, mention: /\bangular\b/i },
  { name: 'React', packages: /^react$/, mention: /\breact\b/i },
  { name: 'Next.js', packages: /^next$/, mention: /\bnext\.?js\b/i },
  { name: 'Vue', packages: /^(vue|nuxt)$/, mention: /\b(vue|nuxt)\b/i },
  { name: 'Svelte', packages: /^svelte$/, mention: /\bsvelte\b/i },
  { name: 'Tailwind', packages: /^tailwindcss$/, mention: /\btailwind\b/i },
  {
    name: 'Web interface',
    packages: UI_PACKAGES,
    files: /^index\.html$/,
    mention: /\bfront-?end\b|\bweb ?(apps?|applications?|pages?|interfaces?|components?)\b/i,
  },
  { name: 'Express', packages: /^express$/, mention: /\bexpress(\.js)?\b(?= |,|\.js)/ },
  { name: 'Fastify', packages: /^fastify$/, mention: /\bfastify\b/i },
  { name: 'NestJS', packages: /^@nestjs\/core$/, mention: /\bnest\.?js\b/i },
  { name: 'Drizzle', packages: /^drizzle-orm$/, mention: /\bdrizzle\b/i },
  { name: 'Prisma', packages: /^(@prisma\/client|prisma)$/, mention: /\bprisma\b/i },
  {
    name: 'SQLite',
    packages: /^(better-sqlite3|sqlite3|@libsql\/client)$/,
    mention: /\bsqlite\b/i,
  },
  { name: 'Postgres', packages: /^(pg|postgres)$/, mention: /\bpostgres(ql)?\b/i },
  { name: 'Supabase', packages: /^@supabase\//, mention: /\bsupabase\b/i },
  { name: 'Firebase', packages: /^firebase(-admin)?$/, mention: /\bfirebase\b/i },
  { name: 'Stripe', packages: /^(stripe|@stripe\/.+)$/, mention: /\bstripe\b/i },
  { name: 'Playwright', packages: /^(@playwright\/test|playwright)$/, mention: /\bplaywright\b/i },
  { name: 'Vitest', packages: /^vitest$/, mention: /\bvitest\b/i },
  { name: 'Jest', packages: /^jest$/, mention: /\bjest\b/i },
  { name: 'Electron', packages: /^electron$/, mention: /\belectron\b/i },
  { name: 'Claude API', packages: /^@anthropic-ai\//, mention: /\b(claude|anthropic) api\b/i },
  { name: 'MCP', packages: /^@modelcontextprotocol\//, mention: /\bMCP\b/ },
  { name: 'TypeScript', packages: /^typescript$/, mention: /\btypescript\b/i },
  {
    name: 'Python',
    files: /^(pyproject\.toml|requirements\.txt|setup\.py)$/,
    mention: /\bpython\b/i,
  },
  { name: 'Go', files: /^go\.mod$/, mention: /\bgolang\b/i },
  { name: 'Rust', files: /^cargo\.toml$/i, mention: /\brust\b/i },
  { name: 'PHP', files: /^composer\.json$/, mention: /\b(php|laravel)\b/i },
  { name: '.NET', files: /\.(sln|csproj)$/, mention: /\.net\b|\bc#/i },
  {
    name: 'Docker',
    files: /^(dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/i,
    mention: /\bdocker\b/i,
  },
];

/** Package names used in a repo: its `package.json` files, two folders deep at most. */
function packages(repo: string): Set<string> {
  const names = new Set<string>();
  const read = (dir: string, depth: number): void => {
    try {
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<
        string,
        unknown
      >;
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
        for (const name of Object.keys((manifest[field] ?? {}) as object)) names.add(name);
      }
    } catch {
      // No package.json here, or one that cannot be read.
    }
    if (depth === 2) return;
    for (const entry of entries(dir)) {
      if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
        read(join(dir, entry.name), depth + 1);
      }
    }
  };
  read(repo, 0);
  return names;
}

/** What the repos use, from their dependencies and top files. */
export function detectStack(repoPaths: readonly string[]): string[] {
  const found = new Set<string>();
  for (const repo of repoPaths) {
    const used = [...packages(repo)];
    const files = entries(repo).map((entry) => entry.name);
    for (const tech of TECHNOLOGIES) {
      if (
        used.some((name) => tech.packages?.test(name)) ||
        files.some((name) => tech.files?.test(name))
      ) {
        found.add(tech.name);
      }
    }
  }
  return TECHNOLOGIES.map(({ name }) => name).filter((name) => found.has(name));
}

/** The skills with what they share with the project, the closest first. */
export function rank(skills: readonly FoundSkill[], stack: readonly string[]): SkillCandidate[] {
  const used = TECHNOLOGIES.filter(({ name }) => stack.includes(name));
  return skills
    .map(({ id, name, description, source }) => ({
      id,
      name,
      description,
      source,
      matches: used
        .filter(({ mention }) => mention.test(`${name.replaceAll('-', ' ')} ${description}`))
        .map((tech) => tech.name),
    }))
    .sort((a, b) => b.matches.length - a.matches.length || a.name.localeCompare(b.name));
}
