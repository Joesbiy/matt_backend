# Task E — Frontend design polish (branch: `feat/frontend-design`)

**Severity: polish, not a functional gap.** Unlike Tasks A–D in
`2026-07-26-remaining-work.md`, nothing here is broken — this is refinement.

**Scope, per Sam: polish the current design, not a from-scratch redesign.** Keep the
structure the merged redesign shipped — sticky translucent header, serif hero with the
hours pill, sticky category-chip nav, two-column desktop layout with a sticky order
summary, mobile bottom-sheet cart, printer-honest status overlay. Refine within that
shape rather than replacing it.

Fair game:
- Spacing, rhythm, and visual hierarchy pass across the hero, menu cards, and cart panel
- Color balance — does the wine accent (`--accent`) get used consistently, any spots
  where it's too loud or too absent
- Typography weight/scale — the serif/sans pairing, whether sizes read well at a glance
- Animation/transition polish (`rise`, `feed`, `pop` keyframes in `public/index.html`)
- Mobile edge cases: very long item names/descriptions, small screens, the bottom-sheet
  cart's scroll behavior, safe-area insets on notched phones
- Desktop edge cases: very wide viewports, the two-column layout's balance at various
  widths

Out of scope for this branch: changing which screens exist, changing the printer-honest
status logic, changing the API shape. If a design idea requires a new screen or a new
API field, flag it back to the team rather than building it here.

**Conflict warning — read before starting:** `public/index.html` is the single file every
other active branch touches:
- `feat/hours-enforcement` (already merged into this branch's history via `main`... no —
  **not yet merged**, still open) touches the checkout form's pickup-time area and the
  hours pill.
- `feat/phone-capture` will add a phone field to the same checkout form.
- `feat/receipt-cleanup` doesn't touch this file (server-side only).

Because this is one 1100+ line HTML file with no component boundaries, a visual pass
here and the functional fixes in the other branches **will conflict** if worked
simultaneously without coordination. Two ways to handle it:
1. Let `feat/hours-enforcement` and `feat/phone-capture` merge to `main` first, then
   rebase this branch on top before doing heavy CSS/markup work — smallest conflict
   surface.
2. If working in parallel is unavoidable, keep changes scoped to the `<style>` block and
   avoid touching the checkout `<form>` markup (id="checkout", the `#pt` select, `#fn`
   input) — that's the area the other two branches are actively changing.

Recommend (1). Check with the team before starting a large visual pass.
