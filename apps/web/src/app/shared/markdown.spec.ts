import { TestBed } from '@angular/core/testing';
import { Markdown, renderMarkdown } from './markdown';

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

describe('Markdown', () => {
  it('styles the rendered HTML, so ordered lists show their numbers', () => {
    const fixture = TestBed.createComponent(Markdown);
    fixture.componentRef.setInput('source', '1. Which days?\n2. What text?\n');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    document.body.append(el);
    expect(getComputedStyle(el.querySelector('ol')!).listStyleType).toBe('decimal');
    fixture.destroy();
  });
});
