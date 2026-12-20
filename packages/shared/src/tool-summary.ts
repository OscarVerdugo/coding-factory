const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Path relative to the run's folder, so tool cards show `src/app.ts`, not a long absolute path. */
function relative(path: string, cwd: string | null): string {
  if (cwd === null || cwd === '') return path;
  const norm = (p: string) => p.replace(/\\/g, '/');
  const base = norm(cwd).replace(/\/$/, '') + '/';
  const target = norm(path);
  return target.toLowerCase().startsWith(base.toLowerCase()) ? target.slice(base.length) : path;
}

/** One line that says what a tool call does: the command, the file or the pattern. */
export function toolSummary(name: string, input: unknown, cwd: string | null = null): string {
  if (!isObject(input)) return '';
  const str = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : null);
  const path = str('file_path') ?? str('notebook_path') ?? str('path');
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return str('command') ?? '';
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return path !== null ? relative(path, cwd) : '';
    case 'Grep':
    case 'Glob':
      return [str('pattern'), path !== null ? relative(path, cwd) : null]
        .filter(Boolean)
        .join('  in  ');
    case 'Task':
    case 'Agent':
      return str('description') ?? '';
    default: {
      const first = Object.values(input).find((v) => typeof v === 'string');
      return typeof first === 'string' ? first : '';
    }
  }
}
