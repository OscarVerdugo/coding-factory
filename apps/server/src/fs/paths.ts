import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { HttpError } from '../http/errors';

/** Canonical form of an existing path: absolute, real casing, symlinks resolved. */
export function canonicalPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    throw new HttpError('not_found', `Path not found: ${path}`);
  }
}

/**
 * Validates a folder the user wants as an allowed root and returns its canonical form.
 * It must be absolute, exist and be a directory.
 */
export function canonicalRoot(path: string): string {
  if (!isAbsolute(path)) {
    throw new HttpError('bad_request', `Allowed roots must be absolute paths: ${path}`);
  }
  const canonical = canonicalPath(path);
  if (!statSync(canonical).isDirectory()) {
    throw new HttpError('bad_request', `Not a folder: ${path}`);
  }
  return canonical;
}

/** True when `child` is `root` itself or somewhere below it. Both must be canonical. */
export function isInside(child: string, root: string): boolean {
  const rel = relative(root, child);
  if (rel === '') return true;
  return !isAbsolute(rel) && rel.split(sep)[0] !== '..';
}

/** Canonical forms of the roots that still exist. Missing roots are ignored, not errors. */
export function existingRoots(roots: readonly string[]): string[] {
  const result: string[] = [];
  for (const root of roots) {
    try {
      result.push(realpathSync.native(root));
    } catch {
      // A root deleted after it was configured: skip it.
    }
  }
  return result;
}

/**
 * Resolves a user-supplied path and checks it is inside one of the allowed roots.
 * Every filesystem or git operation on a user path goes through this (design-v0.1 §11).
 */
export function resolveInsideRoots(path: string, roots: readonly string[]): string {
  if (!isAbsolute(path)) throw new HttpError('bad_request', `Expected an absolute path: ${path}`);
  const canonical = canonicalPath(path);
  if (!existingRoots(roots).some((root) => isInside(canonical, root))) {
    throw new HttpError(
      'forbidden',
      'Path is outside the allowed roots. Add its folder in Settings.',
    );
  }
  return canonical;
}
