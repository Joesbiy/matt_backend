# Pitch-winning features — design

**Date:** 2026-07-26
**Status:** approved
**Goal:** features that make a restaurant owner say yes in a 15-minute meeting.

## Why these three

The demo's core moment already works and is hardware-verified: place an order, a ticket
prints. These features amplify that moment rather than adding capability around it.

Explicitly NOT building: the SMS/call escalation ladder, order history, payments. Those
are real-product concerns — nobody signs a contract because you have a retry ladder, and
each drags in Twilio, persistence, or PCI scope.

---

## 1. Live re-skin (`/setup`) — highest leverage

**Problem:** showing a prospect their own restaurant currently means editing
`restaurant.config.ts` and restarting. That's a between-meetings task, so during the
meeting they watch a fictional trattoria order pasta.

**Design:** a hidden page at `/setup`, not linked from the nav. Fields: restaurant name,
tagline, phone, address, accent colour. Apply → the site AND both printed slips carry
their identity within seconds.

**Storage:** an in-memory override layer on top of `restaurant.config.ts`. Not persisted
to disk — a Render restart reverts to Canterro, which is the correct default (the next
prospect should never see the last prospect's name). Menu items stay config-only; editing
a whole menu live is a different feature and not what wins the meeting.

**Interface:**
- `GET /api/config` → current effective identity (config + overrides)
- `POST /api/setup` → apply overrides; validates and returns the effective identity
- `POST /api/setup/reset` → back to `restaurant.config.ts`

Everything that reads identity already goes through one place (`RESTAURANT_INFO` in
`src/menu.ts` and `RESTAURANT` in `src/render/template.ts`), so the override layer slots
in under both without touching call sites.

**Risk:** `/setup` is unauthenticated on an open deploy, so anyone with the URL could
rename the restaurant. Acceptable — it is unlisted, the blast radius is cosmetic, and a
restart resets it. Noted rather than solved.

---

## 2. Kitchen view (`/kitchen`)

**Problem:** every owner asks "what does my staff actually do with this?" Right now the
only answer is `/debug`, which is a developer view.

**Design:** a live-updating screen of incoming orders — order number, name, pickup time,
items with their customisations, and per-slip print state. Auto-refreshes like `/debug`.

**Reprint button per order.** This answers the single most common objection: *"what if
the ticket gets lost?"* It re-enqueues the existing rendered PNG for that order — no
re-render, no new order number.

**Interface:**
- `GET /api/kitchen` → recent orders with their slip states
- `POST /api/kitchen/reprint/:orderNumber` → re-enqueue that order's slips

Reuses the existing queue and `getOrder`. Rate-limited like `/api/order`, because reprint
burns paper too.

---

## 3. Order confirmation improvements

**Phone capture** — requested earlier, never landed (`feat/phone-capture` is an empty
branch). Validated to 10 digits, formatted as typed, printed on both slips: on the chit
under the customer name so the kitchen can call about a substitution, on the receipt in
the header.

**Printer-offline warning at checkout** — flagged in PR #2 and still true: if no printer
has polled recently, a customer places an order and sits on "Sending to kitchen…"
forever. `GET /api/availability` gains `printerOnline` (true if any allowed printer polled
within 60s); checkout shows a warning before the customer commits.

Defensive rather than flashy, but a demo that hangs silently in front of a prospect is
worse than one missing a feature.

---

## Testing

Manual, matching the throwaway nature of the project:

1. `/setup` — change name and accent, confirm the site repaints and
   `/api/preview/receipt` shows the new name. Reset, confirm Canterro returns.
2. `/kitchen` — place an order, watch it appear and its slip states advance. Hit reprint,
   confirm a second ticket prints with the same order number.
3. Phone — reject `704555` inline; accept `7045550148`, confirm it appears on both slips.
4. Offline warning — with no printer polling, confirm checkout warns before submit.
5. `npm run typecheck` before each commit.
6. Real hardware for the reprint and phone paths, since both end in paper.
