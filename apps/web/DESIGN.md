---
name: coding-factory
description: Dark-first local control center for AI coding work; graphite panels on one-pixel seams, color only for state.
colors:
  graphite-ground: "#0d1117"
  graphite-panel: "#131922"
  graphite-elevated: "#1a212b"
  graphite-hover: "#1f2732"
  graphite-active: "#252e3a"
  graphite-inset: "#0a0d12"
  seam: "#262c36"
  seam-strong: "#353d49"
  text: "#e6edf3"
  text-muted: "#9aa4af"
  text-subtle: "#7d8792"
  text-on-accent: "#ffffff"
  keyword-blue: "#2766d6"
  keyword-blue-hover: "#3172e0"
  keyword-blue-text: "#79c0ff"
  string-green: "#56d364"
  warning-amber: "#e3b341"
  number-violet: "#c69cf4"
  conflict-red: "#f85149"
  conflict-red-strong: "#da3633"
  keyword-blue-soft: "rgb(56 139 253 / 14%)"
  string-green-soft: "rgb(86 211 100 / 12%)"
  warning-amber-soft: "rgb(227 179 65 / 13%)"
  number-violet-soft: "rgb(198 156 244 / 13%)"
  conflict-red-soft: "rgb(248 81 73 / 13%)"
typography:
  headline:
    fontFamily: "'Geist Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    letterSpacing: "-0.01em"
  title:
    fontFamily: "'Geist Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body:
    fontFamily: "'Geist Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "'cv11', 'ss01'"
  body-dense:
    fontFamily: "'Geist Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
  meta:
    fontFamily: "'Geist Variable', 'Segoe UI', system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
  mono-data:
    fontFamily: "'Geist Mono Variable', 'Cascadia Mono', Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    fontFeature: "'tnum'"
  label:
    fontFamily: "'Geist Mono Variable', 'Cascadia Mono', Consolas, monospace"
    fontSize: "0.6875rem"
    fontWeight: 500
    letterSpacing: "0.1em"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
components:
  button-secondary:
    backgroundColor: "{colors.graphite-elevated}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-secondary-hover:
    backgroundColor: "{colors.graphite-hover}"
  button-primary:
    backgroundColor: "{colors.keyword-blue}"
    textColor: "{colors.text-on-accent}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.keyword-blue-hover}"
  button-ghost:
    textColor: "{colors.text-muted}"
    rounded: "{rounded.md}"
    height: "32px"
  button-danger:
    textColor: "{colors.conflict-red}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-danger-hover:
    backgroundColor: "{colors.conflict-red-strong}"
    textColor: "{colors.text-on-accent}"
  button-sm:
    padding: "0 8px"
    height: "28px"
    typography: "{typography.meta}"
  input:
    backgroundColor: "{colors.graphite-inset}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  chip:
    backgroundColor: "{colors.graphite-hover}"
    textColor: "{colors.text-muted}"
    rounded: "{rounded.sm}"
    padding: "0 8px"
    height: "22px"
    typography: "{typography.meta}"
  chip-ok:
    backgroundColor: "{colors.string-green-soft}"
    textColor: "{colors.string-green}"
  chip-warn:
    backgroundColor: "{colors.warning-amber-soft}"
    textColor: "{colors.warning-amber}"
  chip-violet:
    backgroundColor: "{colors.number-violet-soft}"
    textColor: "{colors.number-violet}"
  chip-danger:
    backgroundColor: "{colors.conflict-red-soft}"
    textColor: "{colors.conflict-red}"
  key:
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    height: "22px"
    width: "36px"
    typography: "{typography.label}"
  panel:
    backgroundColor: "{colors.graphite-panel}"
    rounded: "{rounded.lg}"
  panel-body:
    padding: "16px"
  dialog:
    backgroundColor: "{colors.graphite-elevated}"
    rounded: "{rounded.lg}"
    width: "28rem"
  toast:
    backgroundColor: "{colors.graphite-elevated}"
    rounded: "{rounded.lg}"
    width: "22rem"
  nav-item:
    textColor: "{colors.text-muted}"
    rounded: "{rounded.md}"
    padding: "0 8px"
    height: "32px"
  nav-item-active:
    backgroundColor: "{colors.graphite-active}"
    textColor: "{colors.text}"
---

# Design System: coding-factory

## Overview

**Creative North Star: "The Graphite Console"**

A dark-first working surface for one developer who keeps it open all day beside the editor. Graphite panels sit one tonal notch above the ground and divide on one-pixel seams; nothing floats except overlays. Color is never decoration: every accent is borrowed from syntax highlighting and carries exactly one kind of state, so a glance at the project page answers "what needs me" before any text is read.

Density is high but calm. Controls are 32px, dense rows are 13px, and machine values (keys, paths, branches, SHAs, counts) sit in Geist Mono with tabular figures so columns of numbers line up without effort. Light theme exists as a full token remap, but dark is the design's home and the default.

The system rejects the default card grid of soft, shadowed boxes and the grey-plus-one-blue interface with no state language. Destructive actions are made deliberate by form, not by friction alone: they stay outlined until touched, and every confirmation names its exact target.

**Key Characteristics:**
- Dark by default (`:root`); light via `data-theme="light"` on `<html>`, chosen in Settings as Dark / Light / System and stored in localStorage (`factory.theme`), applied by an inline script in `index.html` before Angular boots.
- Tonal layering on 1px seams instead of shadows; shadows only on overlays.
- Five syntax-derived accents, each bound to one state role.
- Geist for UI language, Geist Mono for machine values, tabular figures everywhere numbers appear.
- Panel and section headings as 11px uppercase tracked mono labels.
- Angular CDK (Dialog, a11y) as the headless base; Lucide icons via `@lucide/angular` at 16px, stroke 1.75; fonts self-hosted from `@fontsource-variable`. UI copy in English.

## Colors

A graphite ramp of six surface steps plus five syntax accents, each with a translucent "soft" fill for chips and callouts.

### Primary
- **Keyword Blue** (`keyword-blue`): the filled primary button and the brand mark. Its lighter text form (`keyword-blue-text`) draws the focus ring, the focused input border, links, the info toast icon, and the icon or key of the active nav item. One primary button per view.

### Secondary
- **String Green** (`string-green`): clean repos, success toasts, "Ready" status, the connected dot in the sidebar footer.
- **Warning Amber** (`warning-amber`): uncommitted changes on a repo, warning chips and callouts ("Not signed in").

### Tertiary
- **Number Violet** (`number-violet`): git repositories and work in flight. Today it marks git folders in the folder picker (the `git` chip and the git-folder icon). Reserve it for future in-flight run states; it is not a second brand color.
- **Conflict Red** (`conflict-red`, `conflict-red-strong`): merge conflicts, errors, validation, and every destructive action. The strong step is the hover/focus fill of a destructive button.

### Neutral
- **Graphite Ground** (`graphite-ground`): page background.
- **Graphite Panel** (`graphite-panel`): sidebar, panels.
- **Graphite Elevated** (`graphite-elevated`): secondary buttons, dialogs, toasts, empty-state icon tiles.
- **Graphite Hover / Active** (`graphite-hover`, `graphite-active`): row and nav hover; active nav item and pressed segmented option.
- **Graphite Inset** (`graphite-inset`): inputs, the confirm target box, segmented-control track. Never action bars or footers. Inset is the one step darker than ground.
- **Seam / Seam Strong** (`seam`, `seam-strong`): 1px dividers between panels and rows; control and overlay outlines.
- **Text / Muted / Subtle** (`text`, `text-muted`, `text-subtle`): primary copy; labels and secondary copy; meta, placeholders, zero values.

The light theme remaps every token (ground `#f6f8fa`, panel `#ffffff`, seam `#d8dee4`, text `#1f2328`, accents darkened for AA on white: blue `#0969da`, green `#1a7f37`, amber `#9a6700`, violet `#8250df`, red `#cf222e`). Components never branch on theme; they read tokens.

### Named Rules
**The State-Only Color Rule.** An accent appears only to say something about state: blue acts or focuses, green is clean, amber has changes, violet is git or in flight, red conflicts or destroys. If a colored element carries no state, it is grey.

**The Soft Fill Rule.** Chips and callouts use the accent's soft fill (12-14% alpha) with the full accent as text. Never put a solid accent behind a chip.

## Typography

**Body Font:** Geist Variable (with Segoe UI, system-ui)
**Label/Mono Font:** Geist Mono Variable (with Cascadia Mono, Consolas)

**Character:** A neutral, technical sans for human language and a mono with ligatures off for anything a machine produced. The split itself is information: if it is in mono, you could paste it into a terminal.

### Hierarchy
- **Headline** (600, 1.25rem): connection-gate titles only.
- **Title** (600, 1rem, -0.01em): page title in the bar, dialog titles.
- **Body** (400, 0.875rem, 1.5): default copy, repo names, dialog messages. Empty-state text caps at 48ch.
- **Body dense** (400, 0.8125rem): controls, nav items, table cells, key-value rows, breadcrumbs.
- **Meta** (500, 0.75rem): field labels, hints, chips, small buttons.
- **Mono data** (Geist Mono, 0.75rem, tabular): paths, branches, upstreams, key-value values, toast detail.
- **Label** (Geist Mono 500, 0.6875rem, 0.1em, uppercase): panel titles, sidebar section labels, table headers, project keys.

### Named Rules
**The Machine Value Rule.** Keys, paths, branches, SHAs, counts and every figure are Geist Mono with tabular figures. Human sentences never are.

**The Label Is The Heading Rule.** A panel's 11px tracked mono label is that panel's heading, not a kicker above another heading. Do not stack a sans title under it.

## Layout

App shell is a two-column grid: a 232px sticky sidebar and a fluid main column. Every page opens with a sticky 56px page bar (breadcrumb, title, actions pushed right; translucent ground with 8px backdrop blur) and puts content in a page body: a grid with 24px gaps, 24px padding, max 90rem wide. Settings narrows to 52rem.

Spacing runs on 4px steps (4 to 48px). Panel bodies pad 16px; panel headers are at least 44px tall with 8px/16px padding. Lists are rows divided by 1px seams, one line each; the details open on demand.

Responsive behavior:
- Under 60rem the sidebar collapses to a 56px icon rail (brand name, section labels, nav labels and footer text hide; project keys remain). Users can also collapse it by hand; that choice is stored in `factory.sidebar-collapsed`.
- Under 56rem page bar and page body padding drop to 16px.
- Under 40rem the breadcrumb link and separator hide, button labels marked hide-narrow become visually hidden (icon only, still announced), and two-column form rows stack.

Long paths truncate from the start (rtl truncation with the text wrapped in `<bdi>`) so the folder name stays visible; the full path lives in `title`.

## Elevation & Depth

Flat by default. Depth on resting surfaces comes from tonal steps (inset, ground, panel, elevated) and 1px seams. Shadows appear only on things that float above the page: dialogs and toasts.

### Shadow Vocabulary
- **Overlay** (`box-shadow: 0 16px 48px rgb(1 4 9 / 55%), 0 2px 8px rgb(1 4 9 / 40%)`): dialogs and toasts only, over a `rgb(1 4 9 / 62%)` backdrop for dialogs.
- **Focus ring** (`box-shadow: 0 0 0 2px <ground>, 0 0 0 4px <keyword-blue-text>`): every focus-visible element. Inputs instead shift their border to blue text with a 3px soft blue halo.

### Named Rules
**The Seam Not Shadow Rule.** Resting panels, tiles and rows never cast shadows. If two surfaces need separating, add a 1px seam or step the tone.

## Shapes

Gently rounded, never pill-shaped except dots: 4px for chips, keys and small marks; 6px for buttons, inputs, nav items and callouts; 8px for panels, dialogs, toasts and empty-state icon tiles. Status dots are 8px circles. Borders are always 1px. Panels clip their content so seam-divided tiles meet the panel border cleanly.

## Components

### Buttons
Quiet, compact, one obvious primary.
- **Shape:** 6px radius, 32px tall (28px small), 12px horizontal padding, 13px/500 label, icon and label 8px apart.
- **Primary:** filled keyword blue, white 600 label. One per view, the main forward action.
- **Secondary (default):** elevated graphite with a strong seam outline.
- **Ghost:** transparent, muted text; used for icon-only toolbar actions (sidebar toggle, rename, row remove). Icon-only buttons are square and always carry an `aria-label`.
- **Danger:** outlined in red at 55% with red text at rest; fills solid strong red with white text only on hover or keyboard focus. Ghost remove icons follow the same idea: red text on a soft red fill only on hover or focus.
- **Loading:** a spinning Lucide loader before the label, `aria-busy`. Disabled is 50% opacity.

### Chips
- **Style:** 22px tall, 4px radius, 12px/500 text, soft accent fill with full accent text (ok, warn, violet, danger, accent) or neutral hover-grey.
- **Use:** repo state (Clean, Changes, Conflicts), CLI status, the `git` marker in the folder picker.

### Project Key
A 22px outlined mono badge (11px, 600, 0.04em tracking), minimum 36px wide, for project prefixes such as `CF`. Appears in the sidebar list, the breadcrumb and the projects table. In the active nav item the key turns blue.

### Cards / Containers (Panels)
- **Corner Style:** 8px.
- **Background:** graphite panel, footers included. A footer or action bar keeps the panel's background and is separated only by its 1px top seam; inset is reserved for inputs, so a footer on inset reads like a field.
- **Shadow Strategy:** none (see Elevation).
- **Border:** 1px seam; header and footer separated by seams. The danger zone panel tints its border toward red (30%).
- **Internal Padding:** 16px body; header 8px/16px with title label, a mono count, and actions right.

### Project page (signature)
The page answers "what now". **Now** shows one update: key, title, the stages as a stepper (done stages with a check, the current one in blue) and one primary button with the next step. **Next** and **Done** are one-line rows: key, title, then cost and date in subtle mono at the right. Done shows 5. Repos are rows too: git-folder icon, name, branch in mono, counts, state chip, a chevron for the details.

### Tabs
Ghost small buttons with `role="tab"` inside `.tabs`, seam below; the open one has the active background. Arrow keys move between them. The project page keeps the tab in the URL.

### Conversation
One column of 50rem inside a panel with its own scroll. The user's message is a block at the right on the hover background; the agent's answer is plain markdown without a bubble. Tool calls fold under "N steps". Suggested updates are seam-divided rows with their button at the right; in a project with more repos, the other repos it touches are checkboxes under the notes (the same picker as the new-update dialog and an idea on the update page). Cost closes each answer in subtle mono.

### Switch
`role="switch"`, 36 by 20px, blue when on. Only for settings that apply at once; it never replaces a button that starts work.

### Inputs / Fields
- **Style:** inset graphite, strong seam, 6px radius, 32px tall, 13px text. A mono variant (12px) for paths and keys.
- **Focus:** border becomes blue text plus a 3px soft blue halo.
- **Error / Disabled:** red border (and soft red halo on focus); the field's message line swaps hint for a red error with a circle-alert icon, `role="alert"`, wired through `aria-describedby`. Disabled is 55% opacity.
- **Field:** 12px/500 muted label above, 4px gaps, subtle hint below.

### Dialogs
CDK Dialog with shared defaults: themed backdrop, focus trapped and restored. Elevated graphite, strong seam, 8px radius, overlay shadow, enters with a 180ms 6px rise. Header and body pad 20px; footer is seam-topped with actions right.

**Confirmation dialog:** `role="alertdialog"`, 28rem. Destructive tone adds a red triangle-alert icon on a soft red tile. The exact target (path or name) is shown in its own inset mono box. Buttons: Cancel then the danger action; focus starts on Cancel so Enter never destroys.

### Toasts
Bottom-right stack, 22rem, at most four (oldest drops). Elevated graphite, strong seam, overlay shadow, 8px radius, 180ms rise. Tone shows only in the icon (green check, red x, blue info); detail line in mono. Success 4s, info 5s, error 9s and `role="alert"`; hover or focus pauses the timer. For short feedback after an action only; form validation stays inline.

### Empty State
Centered: 40px outlined icon tile, 14px/600 title, muted description at 48ch, actions. A compact variant is one left-aligned quiet line in a panel body.

### Segmented Control
Inset track with 2px padding and strong seam; 28px options at 12px/500; the pressed option takes graphite active. Used for the theme choice (Dark / Light / System), the spec's Edit / Preview switch and the diff's Unified / Split switch. The styles live in `src/styles/components.css` (`.segmented`, `.segmented__item`, `aria-pressed`).

### Diff Viewer
CodeMirror 6 through `src/app/editor/diff-view.ts` (ADR 0005), read-only, mono at 12px on the panel background. Added lines take ok-soft, removed lines danger-soft, changed text a stronger mix of the same color; unchanged stretches collapse into an inset bar. Syntax colors come from the `--syntax-*` tokens, defined for dark and light: code is content, so these colors are the one place where hue does not carry UI state. They are never used outside the editor. File rows show a mono status letter (A green, M amber, D red, R violet), the path cut from the start, an amber dot for uncommitted changes and +/- counts.

### Confirmations with details
Push and merge confirmations list exactly what they affect (ADR 0004): the target in the mono box, then a scrolling mono list of commits under a muted label.

### Navigation
Sidebar on graphite panel with a right seam: brand row (blue mark, name, collapse toggle) at bar height; a Projects link; a mono "PROJECTS" section label; one row per project with its key; New project; Settings pinned low; a footer with a green connection dot and user. Nav items are 32px, 13px muted text, 6px radius; hover takes graphite hover; active takes graphite active, text color, 500 weight and a blue icon or key.

## Do's and Don'ts

### Do:
- **Do** read every color, size and radius from the tokens in `src/styles/tokens.css`, so the light theme works without component changes.
- **Do** bind each accent to its single state role: blue primary/focus/active nav, green clean/success, amber changes/warning, violet git repos and work in flight, red conflicts/destructive.
- **Do** put keys, paths, branches, SHAs and every figure in Geist Mono with tabular figures.
- **Do** head panels and sections with the 11px uppercase tracked mono label (0.1em).
- **Do** divide panels, rows and tiles with 1px seams; let tiled grids divide with borders, not gaps.
- **Do** keep destructive buttons outlined at rest, filled only on hover or focus, and confirm every destructive action in a dialog that names the target in mono with focus on Cancel.
- **Do** truncate long paths from the start with `<bdi>` and keep the full value in `title`.
- **Do** use Lucide icons at 16px, stroke 1.75, `aria-hidden` when decorative.
- **Do** build overlays and focus management on Angular CDK (Dialog, a11y) through the shared `ui/` components.

### Don't:
- **Don't** use shadows on resting panels, tiles or cards; shadows are for dialogs and toasts.
- **Don't** use an accent where nothing about state is being said, and don't introduce a sixth accent.
- **Don't** fill a destructive button at rest or put focus on the destructive action when a confirmation opens.
- **Don't** put a sans headline or a kicker/eyebrow above or below a panel label; the label is the heading.
- **Don't** set human sentences in mono, or machine values in the sans.
- **Don't** load fonts, icons or assets from a CDN; everything is self-hosted.
- **Don't** use emoji or text glyphs as icons; use Lucide.
