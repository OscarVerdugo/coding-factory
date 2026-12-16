---
version: 1
slug: "src-app-app-ts"
primary_target: "src/app/app.ts"
related_targets: ["src/app/pages"]
---

# Surface brief: app shell and all working screens

Scope: the whole coding-factory web app (shell, Projects, Project, Settings, connection states) and every screen added later. Mode: Operate.
Audience and job: one developer, all day, beside the editor; see repo and update state at a glance, act on decisions, never fire a destructive action by accident.
Constraints: Angular 22 + CDK (headless), Lucide icons, Geist and Geist Mono self-hosted, dark by default, light theme available. No hosted assets.

## Direction contract

THESIS: A dark-first working surface where graphite panels divide on one-pixel seams and color appears only to carry state. It refuses the default card grid of soft shadowed boxes and the grey-plus-one-blue look with no state language.

OWN-WORLD: Graphite ground (#0d1117 family), panel and elevated steps one notch apart, 1px seams (#262c36). Syntax-derived accents used only for state: keyword blue for primary and focus, string green for clean and success, warning amber for changes, number violet for counts in flight, destructive red for conflicts and delete. Geist for UI text; Geist Mono for keys, branches, paths, SHAs and every figure, tabular. Section labels in small uppercase tracked mono.

STORY: The developer sees which repo needs attention, what branch each is on and what changed, then acts: add a repo, review, remove with a deliberate confirmation.

FIRST VIEWPORT: Left sidebar 232px (brand, workspace nav, project list with mono keys, connection footer, collapsible to icons). Main: 56px header bar with breadcrumb, title and actions right; repos tiled as seam-divided panels with key-value state rows; updates panel below; toasts bottom-right.

FORM: Dark-first developer console (catalog challenger, chosen by Oscar over the assigned Swiss grid). seed:556533fc9d624a98. Signature move: destructive actions are outline-only, isolated by space, and filled red only on focus or hover; confirmation dialogs name the exact target in mono.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
