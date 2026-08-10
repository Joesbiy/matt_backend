# Remaining work after the redesign merge

**Date:** 2026-07-26
**Context:** PR #1 ("Redesigned config-driven ordering site", by `Joesbiy`) merged into `main`
at `6acc960`. It replaced most of what `docs/superpowers/plans/2026-07-25-canterro-demo-site.md`
(Tasks 5–7) was going to build, with a more polished result — desktop two-column layout,
mobile bottom-sheet cart, scroll-spy category nav, printer-honest status overlay. **That plan
is now superseded.** This document replaces Tasks 2–9 of it with what's actually still needed,
verified against the live app rather than assumed from the PR description.

Four branches exist, cut from `main` post-merge, one per task group below:

- `feat/hours-enforcement`
- `feat/phone-capture`
- `feat/hardware-verification`
- `feat/receipt-cleanup`

Each is independent — no task depends on another's code, though two touch the same files
(see conflict notes). Work them in parallel, PR each back to `main` separately.

---

## Why these four and not others

Everything else in the original design spec shipped in the merge and was verified working in
the browser: branding from config, menu/cart/checkout flow, modifier chips, the printer-honest
status overlay (confirmed only after both slips print), the failure state, `/debug` restyle,
and the "Pay at pickup" receipt fix. Full verification notes are in
`docs/PROJECT-LOG.md` §15 (appended after this plan was written).

The four gaps below were found by actually running the app, not by reading code:

---

## Task A — Hours enforcement (branch: `feat/hours-enforcement`)

**Severity: high — this is a demo-breaking gap, not a polish item.**

**The bug, reproduced:** the server clock is 1:43 AM Sunday. Canterro's Sunday hours are
16:00–21:00 (4–9 PM) — the restaurant is closed. The site's hero pill correctly says
"Opens today at 4 PM". But:

1. The checkout `<select id="pt">` still populates with times like "2:15 AM" — `pickupOptions()`
   in `public/index.html` (around line 747) generates 10 slots at `now + pickupLeadMinutes`,
   rounded to the next quarter hour, with **zero reference to `RESTAURANT.hours`**.
2. Nothing blocks adding items or checking out while closed. The "Closed" pill is decorative.
3. **The server accepts it.** Verified live:
   ```
   curl -X POST localhost:3000/api/order -d '{"firstName":"Test","pickupTime":"3:45 AM","lines":[{"id":"brs","qty":1}]}'
   → {"orderNumber":"101","status":"pending"}
   ```
   `src/index.ts`'s `POST /api/order` only checks `pickupTime` is non-empty — it never
   validates the value against current hours. A print job gets queued for a kitchen that's
   closed.

**Files:**
- Modify: `src/index.ts` — `POST /api/order` handler (~line 62 area, wherever it lands after
  the merge; search for `pickupTime required`)
- Modify: `public/index.html` — `pickupOptions()` function and the checkout submit handler
- Reference only, do not modify: `restaurant.config.ts` (`RESTAURANT.hours`,
  `RESTAURANT.pickupLeadMinutes`)

**What "done" looks like:**

1. **Server-side**, add a pure function (co-located in `src/index.ts` or a new `src/hours.ts`
   if you want it unit-testable — recommended) that:
   - Takes `RESTAURANT.hours` + a `Date`, returns whether that moment is open.
   - Given "now", generates the valid pickup slots: 15-minute increments from
     `now + pickupLeadMinutes` (rounded up to the next quarter hour) through the day's
     closing time. Empty array if closed, or if the lead time already runs past close.
   - `POST /api/order` calls this and rejects with 400 if the submitted `pickupTime` isn't
     in that set — same pattern as the existing `unknown item` / `cart is empty` checks.
     Error message: `"That pickup time is no longer available. Please pick another."`

2. **Client-side**, `pickupOptions()` must produce the *same* slots the server will accept
   (don't let client and server drift — consider whether the client can just fetch them from
   `/api/menu` alongside the rest of the config, which is the more robust fix: have
   `GET /api/menu` include `slots: [...]` and `isOpen: boolean`, computed fresh per request).

3. **When closed:** the "Add" buttons and checkout should still let people browse (so a
   prospect can look at the menu after hours), but the cart/checkout path must clearly block
   ordering — e.g. the `place` button disabled with the pickup-time field replaced by the
   closed message, matching the pill's copy ("Closed · Opens Tuesday at 5 PM").

4. **Verify:**
   - With the server clock outside all configured hours, confirm the checkout button is
     disabled or the pickup selector shows no valid options, and that `curl`-ing
     `POST /api/order` with any pickup time returns 400.
   - Temporarily widen today's hours in `restaurant.config.ts`, restart, confirm slots appear
     and stop exactly at closing time (not one slot past it).
   - Confirm a submitted slot that expires *while the customer is on the checkout screen*
     (clock ticks past it) is still rejected server-side, not just hidden client-side.

**Conflict note:** touches `POST /api/order` in `src/index.ts`, same handler
`feat/phone-capture` touches. Whoever merges second should expect to resolve a small diff —
both add validation lines to the same function.

---

## Task B — Phone capture (branch: `feat/phone-capture`)

**Severity: medium — this was an explicit, stated requirement that didn't make it into the
merge.** You asked for "hours and phone capture" two turns ago. Hours got attempted (badly,
see Task A); phone capture isn't in the code at all — checkout only has "First name" and
"Pickup time".

**Files:**
- Modify: `public/index.html` — checkout form (`#checkout`, around line 653) and the submit
  handler (~line 962)
- Modify: `src/index.ts` — `POST /api/order` body parsing and validation
- Modify: `src/types.ts` — `Order` interface
- Modify: `src/render/renderTicket.ts` — `layoutKitchen` and `layoutReceipt`

**What "done" looks like:**

1. Add a phone `<input type="tel">` field to the checkout form, between first name and
   pickup time. Format live as the user types: `7045550100` → `(704) 555-0100`. Reject
   anything that isn't 10 digits (11 with a leading `1` is fine, strip the 1) before allowing
   submit — mirror the existing first-name inline-invalid pattern (`.invalid` class already
   exists in the CSS).
2. Server: add `customerPhone: string` to the `Order` type, parse `phone` from the request
   body, validate to 10 digits server-side too (never trust the client), return 400 with
   `"Please enter a 10-digit phone number."` if invalid.
3. Print it on **both** slips:
   - Kitchen chit: under the customer's first name (so the kitchen can call about a
     substitution).
   - Receipt: in the header block, near the order number.
4. **Verify:** place an order through the browser with a malformed phone (`704555`) and
   confirm it's rejected before the request fires. Place a valid order and pull
   `/api/preview/kitchen` and `/api/preview/receipt` — confirm the phone number appears on
   both, correctly formatted.

**Conflict note:** same `POST /api/order` handler as Task A. Also touches
`renderTicket.ts`, which Task D (`feat/receipt-cleanup`) also touches — coordinate or expect
a merge conflict in that file.

---

## Task C — Hardware verification (branch: `feat/hardware-verification`)

**Severity: high — this is the single biggest risk to the actual pitch meeting, and it's
pure verification, no feature work.** No code changes are anticipated unless the test fails.

**Background:** `src/render/png1bit.ts` was written weeks ago to fix a
`511 Media Decoding Error` that happened on the **receipt** slip on real hardware — the
kitchen slip printed fine, the receipt (taller, more bytes as RGBA) didn't. The fix switched
both slips from 8-bit RGBA to 1-bit grayscale PNG encoding. **It has never been confirmed on
the physical printer.** Every change since then (config-driven identity, phone capture in
Task B, note field if added) makes the receipt slip *taller*, which is the same direction
that caused the original failure.

**This is not something to defer to "whoever demos it live."** If it fails, you want to know
several days before a prospect meeting, not during one.

**Steps:**

1. Get the TSP143IVUE powered on and pointed at this machine (see
   `docs/PROJECT-LOG.md` §3 for the printer's IP/MAC and the CloudPRNT server URL config
   steps — should already be set from prior testing, just confirm).
2. Run `npm run dev`, confirm `POLL` lines appear in the terminal.
3. Place one full order through the actual browser UI — not curl — with every field filled:
   real-looking name, a modifier that triggers the inverted allergy bar, multiple items so
   the receipt is long.
4. Watch the terminal for both `CONFIRM` lines (`kitchen` and `receipt`). Watch the browser
   status overlay — it must show "Order confirmed" only after both.
5. **If the receipt slip fails again** (`511 Media Decoding Error` or anything else): stop,
   do not try to patch it blind. The next lever is splitting the receipt into two shorter
   print jobs to find the actual height/byte-size threshold — that's a real design change
   (two jobs instead of one, which affects the `printed`/`confirmed` state machine in
   `src/queue.ts`) and needs a decision, not a guess. Report back with the exact error code
   and the receipt's byte size at failure.
6. If both slips succeed, note the final receipt byte size and pixel height in this doc (or
   the PR description) for future reference — that's your first real data point on the
   safety margin.
7. Also verify the printer-offline case: unplug/power off the printer mid-checkout (or don't
   run the simulator/hardware at all) and confirm the UI doesn't hang forever or falsely
   report success — check what currently happens when no printer has polled recently. If
   there's no warning to the customer before they commit, that's worth flagging back to this
   plan as a follow-up (the original design spec had a "printer unresponsive" warning at
   checkout that isn't confirmed present in the merged code — check `public/index.html` for
   it before assuming it's missing).

**Files:** none anticipated. If the receipt fails, the fix belongs in
`src/render/renderTicket.ts` / `src/render/png1bit.ts`, but don't touch them speculatively —
only after a real failure with a real error code in hand.

---

## Task D — Receipt cleanup and small fixes (branch: `feat/receipt-cleanup`)

**Severity: low — cosmetic, but visible to a prospect and cheap to fix.**

1. **Wrapped description lines lose their indent.** In `src/render/renderTicket.ts`,
   `layoutKitchen`, the description line is printed with a leading `'     '` (spaces) for
   indent, but `Slip.text()`'s word-wrap doesn't preserve that indent on wrapped lines —
   only the first line is indented. Long descriptions ("hand-cut pasta, slow-braised wild
   boar, pecorino") will wrap on some items. Either shorten menu descriptions to reliably
   fit one line at the current width/font size, or fix the wrap to re-apply the indent per
   line.
2. **Confirm the "Paid VISA \*\*\*\*4242" placeholder is fully gone.** It was replaced with
   "Pay at pickup" in the merge (verified in `renderTicket.ts`) — just double check no other
   reference to a fake card number survived anywhere (grep `4242` across the repo).
3. **Stale artifact in `/debug`.** A printer entry `E` may appear in the printers table —
   leftover from a `printerMAC: "TEST"` curl during earlier testing (`normaliseMac` strips
   non-hex, leaving `E`). It clears on server restart, so this is likely a non-issue, but
   confirm `/debug` is clean on a fresh boot before a demo.
4. **Grep for any remaining `nameZh` demo content.** The merge reintroduced an *optional*
   `nameZh` field on `ConfigMenuItem` for bilingual restaurants. Canterro doesn't set it
   anywhere, which is correct — but if any team member starts adding demo content and
   accidentally sets it (e.g. testing the field), it'll print Chinese on Canterro's Italian
   menu. Not a bug, just worth a sanity check before the actual pitch meeting: confirm
   `restaurant.config.ts` has no `nameZh` values set.

**Files:**
- Modify: `src/render/renderTicket.ts` (indent fix)
- Read-only check: `restaurant.config.ts`, `public/debug.html`

**Conflict note:** touches `renderTicket.ts`, same file as Task B. Small, mechanical changes
in both — should merge cleanly if done close in time, but coordinate.

---

## Suggested order

Task C (hardware verification) has no code dependencies and the highest cost of being wrong
late — run it first or in parallel with everything else, today if possible. Tasks A and B
both touch `POST /api/order`; whoever starts second should pull `main` before opening their
PR to minimize conflict surface. Task D is small enough to slot in whenever.
