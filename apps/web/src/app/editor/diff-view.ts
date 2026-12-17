import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';
import {
  HighlightStyle,
  LanguageDescription,
  syntaxHighlighting,
  type LanguageSupport,
} from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { MergeView, unifiedMergeView } from '@codemirror/merge';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { lineDiff } from './line-diff';
import { tags } from '@lezer/highlight';

export type DiffMode = 'unified' | 'split';

/** Syntax colors from the theme tokens, so dark and light work without code changes. */
const highlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.controlKeyword],
    color: 'var(--syntax-keyword)',
  },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--syntax-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--syntax-number)' },
  { tag: [tags.comment, tags.meta], color: 'var(--syntax-comment)', fontStyle: 'italic' },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.variableName),
    ],
    color: 'var(--syntax-name)',
  },
  {
    tag: [tags.typeName, tags.className, tags.tagName, tags.attributeName],
    color: 'var(--syntax-type)',
  },
  { tag: tags.heading, color: 'var(--syntax-heading)', fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.link, color: 'var(--accent-text)', textDecoration: 'underline' },
]);

/** The app's look for CodeMirror: tokens only (DESIGN.md). Added lines green, removed red. */
const theme = EditorView.theme({
  '&': {
    color: 'var(--text)',
    backgroundColor: 'var(--bg-panel)',
    fontSize: 'var(--text-xs)',
    height: '100%',
  },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'transparent' },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-panel)',
    color: 'var(--text-subtle)',
    border: 'none',
    borderRight: '1px solid var(--border)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'var(--accent-soft) !important',
  },
  '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': { backgroundColor: 'var(--ok-soft)' },
  '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': { backgroundColor: 'var(--danger-soft)' },
  '&.cm-merge-b .cm-changedText': {
    background: 'color-mix(in srgb, var(--ok) 28%, transparent)',
  },
  '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText': {
    background: 'color-mix(in srgb, var(--danger) 28%, transparent)',
  },
  '.cm-deletedChunk .cm-deletedText': { textDecoration: 'none' },
  '&.cm-merge-b .cm-changedLineGutter': { backgroundColor: 'var(--ok)' },
  '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': { backgroundColor: 'var(--danger)' },
  '.cm-changedLineGutter': { backgroundColor: 'var(--ok)' },
  '.cm-collapsedLines': {
    backgroundColor: 'var(--bg-inset)',
    color: 'var(--text-muted)',
    fontFamily: 'var(--font-sans)',
    padding: 'var(--space-1) var(--space-2)',
    cursor: 'pointer',
  },
  '.cm-collapsedLines:hover': { color: 'var(--text)' },
});

const COLLAPSE = { margin: 3, minSize: 6 };
/** Line-first diff: CodeMirror's default marks a whole large file as changed (see line-diff.ts). */
const DIFF_CONFIG = { override: lineDiff };

/** Loads the grammar for a file name on demand: each language is its own lazy chunk. */
async function languageFor(path: string): Promise<LanguageSupport | null> {
  const description = LanguageDescription.matchFilename(languages, path);
  return description ? description.load() : null;
}

/**
 * Read-only diff of one file with CodeMirror's merge view (ADR 0005). Unified shows
 * removed lines above the new ones; split shows the merge base left and the branch right.
 * Long unchanged stretches are collapsed.
 */
@Component({
  selector: 'app-diff-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
  styles: `
    :host {
      display: block;
      min-height: 0;
      overflow: hidden;
    }
    :host ::ng-deep .cm-mergeView,
    :host ::ng-deep .cm-editor {
      height: 100%;
    }
    :host ::ng-deep .cm-mergeViewEditors {
      min-height: 100%;
    }
  `,
})
export class DiffView {
  readonly path = input.required<string>();
  /** The merge base side; '' for an added file. */
  readonly oldContent = input.required<string>();
  /** The branch side; '' for a deleted file. */
  readonly newContent = input.required<string>();
  readonly mode = input<DiffMode>('unified');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private destroyView: (() => void) | null = null;
  private language = new Compartment();
  private version = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.destroyView?.());
    effect(() => {
      const path = this.path();
      const oldDoc = this.oldContent();
      const newDoc = this.newContent();
      const mode = this.mode();
      untracked(() => void this.render(path, oldDoc, newDoc, mode));
    });
  }

  private async render(
    path: string,
    oldDoc: string,
    newDoc: string,
    mode: DiffMode,
  ): Promise<void> {
    const version = ++this.version;
    this.destroyView?.();
    this.host.replaceChildren();
    this.language = new Compartment();

    const base: Extension[] = [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      lineNumbers(),
      EditorView.lineWrapping,
      theme,
      syntaxHighlighting(highlight),
      this.language.of([]),
    ];
    // In an added or deleted file every character changed: the line color says it all.
    const wordLevel = oldDoc !== '' && newDoc !== '';
    const views: EditorView[] = [];
    if (mode === 'split') {
      const merge = new MergeView({
        a: { doc: oldDoc, extensions: base },
        b: { doc: newDoc, extensions: base },
        parent: this.host,
        gutter: true,
        highlightChanges: wordLevel,
        collapseUnchanged: COLLAPSE,
        diffConfig: DIFF_CONFIG,
      });
      views.push(merge.a, merge.b);
      this.destroyView = () => merge.destroy();
    } else {
      const view = new EditorView({
        parent: this.host,
        doc: newDoc,
        extensions: [
          ...base,
          unifiedMergeView({
            original: oldDoc,
            mergeControls: false,
            gutter: true,
            highlightChanges: wordLevel,
            collapseUnchanged: COLLAPSE,
            diffConfig: DIFF_CONFIG,
          }),
        ],
      });
      views.push(view);
      this.destroyView = () => view.destroy();
    }

    const support = await languageFor(path).catch(() => null);
    // A newer file may have been rendered while the grammar loaded.
    if (support === null || version !== this.version) return;
    for (const view of views) {
      view.dispatch({ effects: this.language.reconfigure(support) });
    }
  }
}
