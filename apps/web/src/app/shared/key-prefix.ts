/**
 * Suggests an update-key prefix from a project name:
 * initials for several words ("Voice booking agent" → "VBA"), the first letters for one ("Callisto" → "CAL").
 */
export function suggestKeyPrefix(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => /[A-Za-z]/.test(word));
  if (words.length === 0) return '';
  const raw =
    words.length === 1 ? (words[0] ?? '').slice(0, 3) : words.map((word) => word[0] ?? '').join('');
  const letters = raw
    .toUpperCase()
    .replace(/^[^A-Z]+/, '')
    .slice(0, 10);
  return letters.length >= 2 ? letters : (words[0] ?? '').toUpperCase().slice(0, 3);
}
