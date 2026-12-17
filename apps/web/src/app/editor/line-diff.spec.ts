import { lineDiff } from './line-diff';

/** Applies the changes to `a`; a correct diff gives back `b`. */
function apply(a: string, b: string): string {
  let out = '';
  let pos = 0;
  for (const c of lineDiff(a, b)) {
    expect(c.fromA).toBeGreaterThanOrEqual(pos);
    out += a.slice(pos, c.fromA) + b.slice(c.fromB, c.toB);
    pos = c.toA;
  }
  return out + a.slice(pos);
}

describe('lineDiff', () => {
  it('turns the old text into the new one, at the end of a file without a newline too', () => {
    const cases: [string, string][] = [
      ['', ''],
      ['', 'x\ny\n'],
      ['x\ny\n', ''],
      ['a\nb', 'a\nb\nc'],
      ['a\nb\n', 'a\nb'],
      ['mon 8-18\ntue 8-18\n', 'mon 8-18\ntue 9-17\nsat 9-14\n'],
    ];
    for (const [a, b] of cases) expect(apply(a, b)).toBe(b);
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    const text = () =>
      Array.from({ length: rand(12) }, () => ['x', 'y', 'z', ''][rand(4)]).join('\n');
    for (let i = 0; i < 500; i++) {
      const [a, b] = [text(), text()];
      expect(apply(a, b)).toBe(b);
    }
  });

  it('marks only the changed lines of a large file, quickly', () => {
    const lines = Array.from(
      { length: 11_000 },
      (_, i) => `    "node_modules/pkg-${i}": { "version": "1.0.${i % 97}" },`,
    );
    const a = lines.join('\n') + '\n';
    const b =
      [
        ...lines.slice(0, 5000),
        '    "node_modules/@codemirror/merge": { "version": "6.13.0" },',
        ...lines.slice(5000),
      ].join('\n') + '\n';
    const start = performance.now();
    const changes = lineDiff(a, b);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(changes).toHaveLength(1);
    const [c] = changes;
    expect(b.slice(c!.fromB, c!.toB)).toContain('@codemirror/merge');
    expect(c!.toB - c!.fromB).toBeLessThan(100);
    expect(apply(a, b)).toBe(b);
  });
});
