import type { FsEntry, FsListResponse } from '@factory/shared';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HttpError } from '../http/errors';
import { existingRoots, isInside, resolveInsideRoots } from './paths';

export const MAX_ENTRIES = 500;

/** Folders that are never useful to browse into when looking for repos. */
const SKIPPED = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information']);

export function isGitRepo(path: string): boolean {
  return existsSync(join(path, '.git'));
}

/**
 * Names of the folders directly inside `folder`, sorted: no files, hidden folders, symlinks
 * or skipped folders. Only this level is read. `folder` must be checked by the caller.
 */
export function childFolders(folder: string): string[] {
  let dirents;
  try {
    dirents = readdirSync(folder, { withFileTypes: true });
  } catch {
    throw new HttpError('forbidden', `Cannot read folder: ${folder}`);
  }
  return dirents
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !SKIPPED.has(d.name))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/**
 * Lists folders for the repo picker. Without a path it returns the allowed roots.
 * Only directories are listed; files, hidden folders and symlinks are skipped.
 */
export function listFolders(path: string | undefined, roots: readonly string[]): FsListResponse {
  if (path === undefined) {
    const entries = existingRoots(roots).map((root): FsEntry => ({
      name: root,
      path: root,
      isGitRepo: isGitRepo(root),
    }));
    return { path: null, parent: null, isGitRepo: false, entries, truncated: false };
  }

  const current = resolveInsideRoots(path, roots);
  const folders = childFolders(current);

  const entries = folders.slice(0, MAX_ENTRIES).map((name): FsEntry => {
    const child = join(current, name);
    return { name, path: child, isGitRepo: isGitRepo(child) };
  });

  const isRoot = existingRoots(roots).some((root) => root === current);
  const up = dirname(current);
  const parent =
    !isRoot && up !== current && existingRoots(roots).some((root) => isInside(up, root))
      ? up
      : null;

  return {
    path: current,
    parent,
    isGitRepo: isGitRepo(current),
    entries,
    truncated: folders.length > MAX_ENTRIES,
  };
}
