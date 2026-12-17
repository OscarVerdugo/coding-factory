import { z } from 'zod';

export const FsEntry = z.object({
  name: z.string(),
  path: z.string(),
  isGitRepo: z.boolean(),
});
export type FsEntry = z.infer<typeof FsEntry>;

/**
 * Response of `GET /api/fs/list`. Without a path it lists the allowed roots.
 * The server never lists anything outside them.
 */
export const FsListResponse = z.object({
  path: z.string().nullable(),
  /** Null at the top of an allowed root (go back to the roots list). */
  parent: z.string().nullable(),
  isGitRepo: z.boolean(),
  entries: z.array(FsEntry),
  truncated: z.boolean(),
});
export type FsListResponse = z.infer<typeof FsListResponse>;

/** What the Settings screen shows about the local `claude` CLI. Never includes account details. */
export const ClaudeCliStatus = z.object({
  installed: z.boolean(),
  version: z.string().nullable(),
  loggedIn: z.boolean().nullable(),
  authMethod: z.string().nullable(),
  plan: z.string().nullable(),
  /** The version the engine was tested against; a different installed version may still work. */
  testedVersion: z.string(),
});
export type ClaudeCliStatus = z.infer<typeof ClaudeCliStatus>;
