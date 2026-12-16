import { KEY_PREFIX_PATTERN } from '@factory/shared';
import { suggestKeyPrefix } from './key-prefix';

describe('suggestKeyPrefix', () => {
  it.each([
    ['Voice booking agent', 'VBA'],
    ['coding-factory', 'CF'],
    ['Callisto', 'CAL'],
    ['  my   API v2 ', 'MAV'],
    ['Señales y más', 'SYM'],
  ])('suggests a valid prefix for %j', (name, expected) => {
    const prefix = suggestKeyPrefix(name);
    expect(prefix).toBe(expected);
    expect(KEY_PREFIX_PATTERN.test(prefix)).toBe(true);
  });

  it('returns an empty prefix when there are no letters', () => {
    expect(suggestKeyPrefix('123 !!')).toBe('');
  });
});
