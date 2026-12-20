import { inlineCode } from './inline-code';

const plain = (text: string) => ({ text, code: false });
const code = (text: string) => ({ text, code: true });

describe('inlineCode', () => {
  it.each([
    ['an empty text', '', []],
    ['plain text', 'Open the page', [plain('Open the page')]],
    [
      'one pair',
      'Run `npm test` in the repo',
      [plain('Run '), code('npm test'), plain(' in the repo')],
    ],
    [
      'two pairs',
      'Open `src/main.ts` and `README.md` now',
      [plain('Open '), code('src/main.ts'), plain(' and '), code('README.md'), plain(' now')],
    ],
    ['pairs at the start and the end', '`a` then `b`', [code('a'), plain(' then '), code('b')]],
    ['a single backtick', 'Use the ` key', [plain('Use the ` key')]],
    ['three backticks', 'Press ` then `x`', [plain('Press '), code(' then '), plain('x`')]],
    ['an empty pair', 'An `` empty pair', [plain('An `` empty pair')]],
    ['an empty pair before a pair', '`` and `x`', [plain('`` and '), code('x')]],
    [
      'HTML characters',
      '`<b>bold</b>` and <i>x</i> &amp; **y**',
      [code('<b>bold</b>'), plain(' and <i>x</i> &amp; **y**')],
    ],
  ])('splits %s', (_name, text, parts) => {
    expect(inlineCode(text)).toEqual(parts);
  });
});
