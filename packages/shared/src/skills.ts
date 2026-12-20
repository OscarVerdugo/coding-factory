import { z } from 'zod';

/** Folder name of a skill, and how Claude Code calls it. */
export const SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const SkillName = z
  .string()
  .regex(SKILL_NAME_PATTERN, 'Lowercase letters, digits and dashes, up to 64 characters');

/** Longest instructions of a skill, in characters. */
export const SKILL_MAX_LENGTH = 100_000;

/** A skill the project's agents can load. */
export const ProjectSkill = z.object({
  name: z.string(),
  /** In every session while the skill is on: it tells the agent when to load the rest. */
  description: z.string(),
  enabled: z.boolean(),
  /** `app`: kept by the app for this project. `repo`: a file of the repo, in `.claude/skills`. */
  origin: z.enum(['app', 'repo']),
  /** The repo it belongs to. Null with origin `app`: it works in every repo of the project. */
  repo: z.object({ id: z.number().int(), name: z.string() }).nullable(),
  /** Where it came from, for the user. */
  source: z.string(),
});
export type ProjectSkill = z.infer<typeof ProjectSkill>;

/** A skill that can be added to the project. */
export const SkillCandidate = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  source: z.string(),
  /** What the project uses that the skill is about, such as `Angular`. Empty = not suggested. */
  matches: z.array(z.string()),
});
export type SkillCandidate = z.infer<typeof SkillCandidate>;

/** Response of `GET /api/projects/:id/skills/candidates`, the suggested ones first. */
export const SkillCandidates = z.object({
  /** What the app found in the project's repos. */
  stack: z.array(z.string()),
  candidates: z.array(SkillCandidate),
  /** The copy of Anthropic's public skills. Null = never downloaded. */
  catalog: z.object({ sha: z.string(), fetchedAt: z.string() }).nullable(),
});
export type SkillCandidates = z.infer<typeof SkillCandidates>;

/** What a skill is, to read before it is added. */
export const SkillContent = z.object({
  name: z.string(),
  description: z.string(),
  source: z.string(),
  /** The whole `SKILL.md`. */
  content: z.string(),
  /** Its other files, relative to the skill. */
  files: z.array(z.string()),
  /** What to know before adding it, such as that it has scripts. */
  warnings: z.array(z.string()),
  /** Written for this project in the app: its text can be changed there. */
  editable: z.boolean(),
  /** Of every file. Adding it sends this back, so what is added is what was shown. */
  hash: z.string(),
});
export type SkillContent = z.infer<typeof SkillContent>;

/** Body of `POST /api/projects/:id/skills/add`. */
export const AddSkillRequest = z.object({ id: z.string().min(1).max(500), hash: z.string() });
export type AddSkillRequest = z.infer<typeof AddSkillRequest>;

/** Body of `PUT /api/projects/:id/skills/:name`: writes a skill of the project's own. */
export const WriteSkillRequest = z.object({
  /** True for a new skill: one with the same name is never replaced. */
  create: z.boolean(),
  description: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .transform((text) => text.replace(/\s+/g, ' ')),
  instructions: z.string().trim().min(1).max(SKILL_MAX_LENGTH),
});
export type WriteSkillRequest = z.infer<typeof WriteSkillRequest>;

/** Body of `PATCH /api/projects/:id/skills/:name`. `repoId` for a skill of a repo. */
export const ToggleSkillRequest = z.object({
  enabled: z.boolean(),
  repoId: z.number().int().positive().nullable().default(null),
});
export type ToggleSkillRequest = z.infer<typeof ToggleSkillRequest>;
