# CF-1: Show inline code in QA checks

**Risk:** low      <!-- high = auth, payments, data deletion, migrations -->

## Goal
QA check titles, steps and expected results often contain commands and paths between backticks, such as `` `npm test` `` or `` `apps/web/src/main.ts` ``. The QA tab shows the backticks as plain text. This change shows those parts as inline code, in mono.
Only inline code is rendered. Other markdown and any HTML in the text are not. An unpaired backtick stays as it is. The edit form keeps the raw text.

## Context
- The checks are rendered in `apps/web/src/app/pages/update/qa-panel.ts`, in the `.qa-item` block of the template. Three fields are shown with plain interpolation:
  - the title (`.qa-item__title`)
  - each step (`.qa-item__steps li`)
  - the expected result (`.qa-item__expected`)
- The text comes from the `qa_gen` agent run or from the user (`QaItem` in `@factory/shared`). It is untrusted, so it must never go through `innerHTML`.
- `apps/web/src/app/shared/markdown.ts` (`marked` + `dompurify`) renders full markdown for specs. It is too much for this change: it would also render emphasis, links and so on. This change uses a small dedicated splitter and renders the parts with Angular interpolation, which escapes the text.
- Global styles: `apps/web/src/styles/base.css` already gives `code` the mono font at `0.92em` with ligatures off. For the chip look, follow `.md code` in `markdown.ts`: `--bg-hover` background, `--radius-sm`, small padding.
- Assumptions:
  - The splitter pairs backticks left to right. A backtick opens a span and the next backtick closes it.
  - If an odd backtick is left at the end, it and the text after it stay literal.
  - An empty pair (` `` `) stays literal text.
  - Double-backtick spans (` `` a`b `` `) are not supported. They follow the same single-backtick rule.
  - The failure note (`.qa-item__note`), the aria-labels, the delete confirmation target and the "send failures" dialog details keep the raw text. The idea only names titles, steps and expected results.

## Acceptance criteria
- [ ] Given a check titled `` Run `npm test` in the repo ``, when the QA tab renders, then the title holds a `<code>` element with the text `npm test`. The visible text has no backticks, and the words around the code stay plain text.
- [ ] Given a step `` Open `apps/web/src/main.ts` and `README.md` ``, when it renders, then that `li` holds exactly two `<code>` elements, with those two texts, in that order.
- [ ] Given an expected result with a backtick pair, when it renders, then the pair is shown as `<code>`, after the "Expect" label.
- [ ] Given the text `` Press ` then `x` `` (three backticks), when it renders, then `` ` then `` becomes code. The last backtick and the text after it stay literal.
- [ ] Given a text with one backtick only (``Use the ` key``), when it renders, then it shows exactly as written and has no `<code>` element.
- [ ] Given the text `` `<b>bold</b>` and <i>x</i> **y** ``, when it renders, then the panel has no `b` or `i` element. The code holds the literal text `<b>bold</b>`, and `<i>x</i> **y**` shows as literal text.
- [ ] Given a check with backticks in its title, steps and expected result, when the user opens the edit form, then the inputs and the textarea hold the raw text with the backticks.
- [ ] Given a check with backticks, when it renders, then the Edit and Delete buttons' `aria-label` holds the raw title.
- [ ] Manual: the code chips use only design tokens (no raw hex, no px font sizes) and are readable in dark and in light.
- [ ] Manual: at 1440 and at 390 wide, a long path in code wraps inside the item and the panel does not scroll sideways.

## Out of scope
- Bold, italic, links, lists, code blocks or any other markdown in QA checks.
- Inline code in the failure note, in confirm dialogs, in toasts or in the Run tab.
- Any change to the server, to the QA prompt or to the stored data.

## Test plan
- Unit (`apps/web/src/app/shared/inline-code.spec.ts`, Vitest): the splitter returns the parts for these inputs:
  - plain text
  - one pair
  - two pairs
  - a pair at the very start and at the very end
  - a single backtick
  - three backticks
  - an empty pair
  - text with HTML characters inside and outside a pair (the text comes back unchanged)
- Component (`qa-panel.spec.ts`):
  - `<code>` elements in the title, the steps and the expected result
  - an unpaired backtick stays literal
  - HTML in the text creates no elements
  - the edit form holds the raw text
  - the aria-labels hold the raw title
- Manual: `npm run dev:server` + `npm run dev:web`. Open an update in QA with checks that contain backticks, and check dark and light at 1440 and at 390.

## Notes for the agent
- Add a pure function to `apps/web/src/app/shared/inline-code.ts`: `inlineCode(text: string): { text: string; code: boolean }[]`. No regex with backtracking is needed: one left-to-right scan is enough.
- Render the parts in the template with `@for`, not `innerHTML`:
  ```
  @for (p of parts(field); track $index) {
    @if (p.code) { <code>{{ p.text }}</code> } @else { {{ p.text }} }
  }
  ```
  Use a small `ng-template` or a tiny presentational component, so the three fields share the markup.
  - Use a pure pipe or a tiny component input, so the split does not run again on every change detection.
  - Avoid extra whitespace around the parts in the template. It would add visible spaces next to the code.
- Style the code in the panel's `styles`, scoped to `.qa-item__main code`: `padding: 0.1em 0.35em; border-radius: var(--radius-sm); background: var(--bg-hover);`.
  - The font already comes from `base.css`.
  - `.qa-item__title` has no `overflow-wrap: anywhere`. Add it, so long paths wrap at 390.
- Keep `openForm` as it is: it already copies the raw `item.title`, `item.steps` and `item.expected`.
- Existing spec helpers to reuse: `open()`, `items()`, `text()` in `qa-panel.spec.ts`.
- Follow `apps/web/DESIGN.md`: mono is right here, because these are commands and paths. Color must not carry meaning.
