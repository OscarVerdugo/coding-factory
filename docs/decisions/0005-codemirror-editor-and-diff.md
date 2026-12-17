# 0005: CodeMirror 6 for the spec editor and the diff viewer, with our own Angular wrapper

Status: Accepted (2026-12-16). M6 (2026-12-17) built the diff viewer with `@codemirror/merge`; the spec editor is still a textarea.

Large-diff check (2026-12-17, `@codemirror/merge` 6.13.0, in Node with jsdom, on this repo's own files): the default diff (`scanLimit: 500`) marked all of `package-lock.json` (11 117 → 11 764 lines, a few added packages) as one changed block; without the limit it took 3.5 s. The viewer now passes a line-first diff through `diffConfig.override` (`apps/web/src/app/editor/line-diff.ts`): each distinct line becomes one symbol, then characters are compared only inside changed blocks. Building both views then took 30 to 76 ms for the lockfiles (7 and 15 changed blocks), 23 ms for a 571 → 845 line component, 360 ms for 11 000 lines with every third line changed and under 600 ms for a full rewrite. Rendering in a real browser is still to be seen.

## Context
The app needs:
- a markdown editor for specs;
- a diff viewer for agent changes: split and unified views, many files, large diffs, unchanged regions collapsed.

Later versions need custom features inside the diff:
- inline review comments, which feed "rules learned from feedback" in v0.3;
- links from QA items to hunks;
- agent notes on hunks.

The look must match the app's own design system. Requirements: open source, powerful, and open to our own features and styles.

## Options considered

| Option | Strengths | Weaknesses |
|---|---|---|
| **Monaco** (via `ngx-monaco-editor-v2`) | VS Code-grade editor and `DiffEditor`; inline and side-by-side modes; view zones and decorations | Heavy bundle and web-worker setup. Styling mostly through theme token JSON, not CSS. The Angular wrapper is a community fork. Monaco is built for VS Code first, so deep customization goes against its design |
| **CodeMirror 6** + `@codemirror/merge` (MIT) | Modular and small. Everything is an extension: decorations, widgets, gutters, panels, keymaps. Themed with plain CSS. `MergeView` (split) and `unifiedMergeView` (unified), with collapsing of unchanged regions. Actively maintained (`@codemirror/merge` 6.12.1, March 2026). `@codemirror/lang-markdown` covers the spec editor | No official Angular wrapper. Less "IDE" out of the box (no minimap) |
| **diff2html** (MIT) | Renders `git diff` output as HTML; side-by-side and file list | Read-only HTML rendering; adding interactive features means patching generated markup |

## Decision
- **CodeMirror 6** for both the spec editor and the diff viewer.
- **Our own thin Angular wrapper** (standalone component, signals for inputs, `EditorView` created and destroyed with the component) instead of a community wrapper.
  - It is small, and it keeps full control over the extensions we will add.
  - `@acrodata/code-editor` and `@fsegurai/ngx-codemirror` serve as reference implementations only.
- **Diff input:** the server sends the base and branch versions of each changed file (`git show <base>:<path>` and `git show <branch>:<path>`), plus the file list from `git diff --name-status`. The client builds the merge view per file. Binary and very large files show a summary instead.
- **Custom features are CodeMirror extensions** in `apps/web/src/app/editor/extensions/`: review comments (block widgets), QA links (gutter markers), and the app theme (CSS variables).

## Consequences
- One editor library to learn and theme for the whole app.
- No minimap or VS Code feel. Accepted: this is a review tool, not an IDE.
- Package versions are proposed at M6 and approved before install.

## Sources
- `@codemirror/merge`: https://github.com/codemirror/merge (changelog 6.12.1, 2026-03-11)
- `@acrodata/code-editor`: https://github.com/acrodata/code-editor
- `ngx-monaco-editor-v2`: https://www.npmjs.com/package/ngx-monaco-editor-v2
- `diff2html`: https://npmjs.com/package/diff2html
