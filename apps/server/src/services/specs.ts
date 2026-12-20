import { Risk } from '@factory/shared';
import { createHash } from 'node:crypto';

export function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Branch-safe slug of a title: ASCII letters and digits joined by dashes, at most 40 characters.
 * "Añadir log-in con Google" becomes "anadir-log-in-con-google".
 */
export function slugify(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= 40) return slug;
  const cut = slug.slice(0, 40);
  const lastDash = cut.lastIndexOf('-');
  return (lastDash > 20 ? cut.slice(0, lastDash) : cut).replace(/-+$/, '');
}

/** `factory/<KEY>-<slug>`, or `factory/<KEY>` when the title has no usable characters. */
export function branchName(key: string, title: string): string {
  const slug = slugify(title);
  return slug.length > 0 ? `factory/${key}-${slug}` : `factory/${key}`;
}

/**
 * The spec skeleton written when the user starts a spec. Same sections as
 * `seeds/repo-template/specs/TEMPLATE.md`; the idea's notes seed the goal.
 */
export function specTemplate(
  key: string,
  title: string,
  notes: string,
  risk: string | null = null,
): string {
  const goal =
    notes.trim().length > 0 ? notes.trim() : 'One or two sentences: what changes for the user.';
  return [
    `# ${key}: ${title}`,
    '',
    `**Risk:** ${risk ?? 'low | medium | high'}      <!-- high = auth, payments, data deletion, migrations -->`,
    '',
    '## Goal',
    goal,
    '',
    '## Context',
    'Links to code, related specs, screenshots, customer request.',
    '',
    '## Acceptance criteria',
    '<!-- Each one must be checkable by a test or a precise manual step. -->',
    '- [ ] Given ..., when ..., then ...',
    '',
    '## Out of scope',
    '- ...',
    '',
    '## Test plan',
    '- Unit: ...',
    '- Integration: ...',
    '',
    '## Notes for the agent',
    'Files likely involved, gotchas, patterns to copy.',
    '',
  ].join('\n');
}

/**
 * The risk in the first line that starts with `**Risk:**`, or null when it is not exactly one
 * valid value. HTML comments are ignored: the template's own comment contains the word "high".
 */
export function riskFromSpec(content: string): Risk | null {
  const line = /^\*\*Risk:\*\*(.*)$/m.exec(content.replace(/<!--[\s\S]*?-->/g, ''));
  const risk = Risk.safeParse(line?.[1]?.trim().toLowerCase());
  return risk.success ? risk.data : null;
}
