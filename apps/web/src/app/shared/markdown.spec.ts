import { renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  it('renders spec markdown: headings, task lists and code', () => {
    const html = renderMarkdown(
      '# BAK-1: Hours\n\n## Acceptance criteria\n- [ ] `HOURS.sat` is `9-14`\n',
    );
    expect(html).toContain('<h1>BAK-1: Hours</h1>');
    expect(html).toContain('<h2>Acceptance criteria</h2>');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('<code>HOURS.sat</code>');
  });

  it('removes scripts, event handlers and javascript: links', () => {
    const html = renderMarkdown(
      '<script>alert(1)</script>\n\n<img src="x" onerror="alert(2)">\n\n[click](javascript:alert(3))',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:');
  });
});
