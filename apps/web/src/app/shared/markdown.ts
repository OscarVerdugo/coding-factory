import {
  ChangeDetectionStrategy,
  Component,
  ViewEncapsulation,
  computed,
  inject,
  input,
} from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import DOMPurify from 'dompurify';
import { marked } from 'marked';

/**
 * Markdown to safe HTML. DOMPurify removes scripts, event handlers and dangerous URLs;
 * only its output is trusted, so Angular keeps the GFM task-list checkboxes it would drop.
 */
export function renderMarkdown(source: string): string {
  const html = marked.parse(source, { async: false, gfm: true });
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

/** Renders a markdown document (a spec) with the app's typography. */
@Component({
  selector: 'app-markdown',
  // Scoped styles do not reach HTML set with innerHTML: every rule starts with `.md` instead.
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="md" [innerHTML]="html()"></div>`,
  styles: `
    .md {
      max-width: 80ch;
      font-size: var(--text-md);
      line-height: 1.6;
      overflow-wrap: anywhere;
    }
    .md :is(h1, h2, h3, h4) {
      margin: var(--space-6) 0 var(--space-2);
      font-weight: 600;
      line-height: 1.3;
      letter-spacing: -0.01em;
    }
    .md > :first-child {
      margin-top: 0;
    }
    .md h1 {
      font-size: var(--text-xl);
    }
    .md h2 {
      font-size: var(--text-lg);
      padding-bottom: var(--space-1);
      border-bottom: 1px solid var(--border);
    }
    .md h3 {
      font-size: var(--text-md);
    }
    .md :is(p, ul, ol, pre, table, blockquote) {
      margin: 0 0 var(--space-3);
    }
    .md :is(ul, ol) {
      padding-left: var(--space-6);
    }
    .md ul {
      list-style: disc;
    }
    .md ol {
      list-style: decimal;
    }
    .md li + li {
      margin-top: var(--space-1);
    }
    .md li:has(> input[type='checkbox']) {
      list-style: none;
      margin-left: calc(-1 * var(--space-5));
    }
    .md input[type='checkbox'] {
      margin-right: var(--space-2);
      accent-color: var(--accent);
    }
    .md code {
      padding: 0.1em 0.35em;
      border-radius: var(--radius-sm);
      background: var(--bg-hover);
      font-family: var(--font-mono);
      font-size: 0.9em;
    }
    .md pre {
      padding: var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--bg-inset);
      overflow-x: auto;
    }
    .md pre code {
      padding: 0;
      background: none;
      font-size: var(--text-xs);
    }
    .md blockquote {
      padding-left: var(--space-3);
      border-left: 2px solid var(--border-strong);
      color: var(--text-muted);
    }
    .md table {
      border-collapse: collapse;
      font-size: var(--text-sm);
    }
    .md :is(th, td) {
      padding: var(--space-1) var(--space-3);
      border: 1px solid var(--border);
      text-align: left;
    }
    .md a {
      color: var(--accent-text);
    }
    .md hr {
      border: 0;
      border-top: 1px solid var(--border);
      margin: var(--space-4) 0;
    }
  `,
})
export class Markdown {
  private readonly sanitizer = inject(DomSanitizer);
  readonly source = input.required<string>();

  protected readonly html = computed<SafeHtml>(() =>
    // Safe: the string is DOMPurify's output.
    this.sanitizer.bypassSecurityTrustHtml(renderMarkdown(this.source())),
  );
}
