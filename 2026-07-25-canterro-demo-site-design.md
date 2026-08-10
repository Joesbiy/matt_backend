# Canterro demo ordering site — design

**Date:** 2026-07-25
**Status:** approved, ready for implementation planning

## Purpose

A customer-facing ordering site used to **pitch restaurants**. Sam opens a laptop in a
prospect's dining room, places an order on the site, and a ticket comes out of the Star
TSP143IVUE sitting on the table. The site's job is to make that moment feel like a finished
product rather than a test rig.

It is a demo, not a production system. Success is "the prospect asks how much it costs,"
not "this could take real orders tomorrow."

### Explicitly out of scope

- Kitchen dashboard, owner admin, marketing pages
- Auth, real payments, persistence, deployment config
- Delivery (pickup only — delivery implies address capture, fees, and a driver story
  the demo cannot back up)
- Multi-restaurant support at runtime (re-skinning is a config edit + restart)

## Constraints

| Constraint | Consequence |
| --- | --- |
| Runs on a laptop with **no internet** | No CDNs. Fonts self-hosted. No build step at demo time. |
| Must not break in front of a prospect | One process, no bundler, no framework. |
| Re-skinnable per prospect | All identity + menu in one config file. |
| Typography-led, no food photos | No image assets to source or ship. |

## Architecture

Extend the existing Express harness. The CloudPRNT layer is untouched — it works, and the
demo's punchline depends on it.

```
jsm-printer-harness/
  restaurant.config.ts        NEW — the only file edited to re-skin
  src/
    cloudprnt.ts  queue.ts    unchanged
    types.ts                  MenuItem.nameZh -> description
    menu.ts                   re-exports from restaurant.config.ts
    hours.ts                  NEW — open/closed + pickup slot generation
    render/template.ts        reads identity from restaurant.config.ts
    render/renderTicket.ts    description instead of Chinese; phone on both slips
    index.ts                  adds GET /api/config
  public/
    index.html                the demo site (single document)
    app.js                    screen state machine, cart, submit, poll
    styles.css                design system driven by CSS custom properties
    fonts/                    self-hosted display serif + text sans
    debug.html                unchanged
```

The site is one HTML document. `app.js` swaps screens by toggling a class, so
menu → cart → checkout → confirmation animates instead of reloading. Vanilla JS, no
bundler, nothing to fail offline.

### Why not Next.js

It matches Sam's other projects and would grow better, but it means two processes and a
build step during a live pitch. Wrong risk profile for a demo. Deployment is a problem to
solve when someone signs.

## The config file

`restaurant.config.ts` is the entire re-skin surface. Edit it, restart, and the site **and
both printed slips** carry the prospect's identity.

```ts
export const RESTAURANT = {
  name: 'Canterro',
  tagline: 'Trattoria · Pasta made daily',
  phone: '(704) 555-0100',
  address: { line1: '1200 Central Ave', city: 'Charlotte, NC 28204' },
  accent: '#7A1F2B',                    // drives the site's color system
  hours: {                              // 0 = Sunday; omit a day = closed
    2: [{ open: '17:00', close: '22:00' }],
    // ...
  },
  taxRate: 0.0725,
  pickupLeadMinutes: 25,
  modifiers: ['gluten-free pasta', 'no cheese', 'nut allergy', 'sauce on the side'],
  menu: [
    { category: 'Antipasti', items: [
      { id: 'brs', name: 'Bruschetta al Pomodoro',
        description: 'grilled country bread, marinated tomato, basil',
        priceCents: 1000 },
    ]},
    // Paste, Secondi, Dolci
  ],
};
```

`accent` is injected into the page as a CSS custom property at load, so one hex value
re-colors the whole site.

### House brand

The default identity is **Canterro**, a fictional Italian trattoria. The harness previously
hardcoded "Jin Jin Chinese Restaurant" with an address and phone number that were invented.
Jin Jin appears to be a real business; shipping a real restaurant's name attached to
fabricated contact details to other restaurant owners is not acceptable. Canterro is
fictional by design and its details are obviously placeholder.

## Data model change: bilingual → description

The original harness rendered PNG because tickets were bilingual (English + 中文) and the
printer's onboard fonts would have mangled Simplified Chinese. Canterro is not bilingual, so
that justification is gone — but the PNG path stays. It is what makes the logo, the
white-on-black modifier bars, and the 76px pickup time possible, none of which plain text
gives us.

`MenuItem.nameZh` becomes `MenuItem.description`: a short menu-voice line
("hand-cut pasta, slow-braised wild boar, pecorino"). More useful than a translation on a
real receipt, keeps the two-line item layout the slips are already tuned for, and demos
better — a prospect reads their own menu's voice on the chit.

Knock-on edits: `layoutKitchen` and `layoutReceipt` second lines; the receipt footer
`Thank you! 谢谢惠顾!` becomes plain English.

### Fonts

The site self-hosts a display serif (headings, wordmark, prices) and a text sans, both in
`public/fonts/`. No Google Fonts — the demo has no internet.

**The slips keep Noto Sans SC.** Its Latin coverage is fine and it is already proven to
survive the 1-bit threshold pass on this specific printer. Changing print fonts means
re-testing hardware, which is risk spent for no demo value.

## Screens

Five states in one document.

**1 · Menu.** Wordmark, tagline, and a live status pill — *Open until 10 PM* or
*Closed · Opens Tuesday at 5*. Categories as Italian headings; items beneath with name in
the serif, description in small grey italic, price right-aligned. No photos. Tapping an item
opens a sheet with quantity and modifier chips. A cart bar sticks to the bottom once
anything is in the cart.

**2 · Cart.** Lines with inline quantity steppers; subtotal, tax, total.

**3 · Checkout.** First name, phone, pickup time, optional note.

**4 · Sending to kitchen.** Animated ticket graphic while polling
`/api/order/:orderNumber/status`. **This screen does not advance until the printer
confirms.** It is the screen that sells the product and it stays honest.

**5 · Confirmed.** Order number, pickup time, address, and the phone number to call. Paper
is physically coming out of the printer at this moment.

## Hours and pickup times

`src/hours.ts` owns all time logic, exported as pure functions so it can be reasoned about
independently of Express:

- `isOpenAt(date): boolean`
- `nextOpening(date): Date | null`
- `pickupSlots(date): string[]` — 15-minute slots from `now + pickupLeadMinutes`, rounded up
  to the next quarter hour, ending at close.

Closed behavior: the menu still browses, but the cart bar reads *Closed — ordering opens
Tuesday at 5 PM* and checkout is blocked. Worth building because a prospect will try it at
the wrong hour, and a graceful answer looks like a finished product.

Server-side, `POST /api/order` re-validates that the submitted pickup time is a currently
valid slot. The client is not trusted, even in a demo — a rejected order is a better failure
than a ticket printing for a closed kitchen.

## Phone capture

Captured at checkout, formatted as typed, validated to 10 digits. Rejected inline before
submit, not after.

Printed on **both** slips: on the kitchen chit under the customer name (so the kitchen can
call about a substitution), and on the receipt header block. Stored on `Order` as
`customerPhone: string`.

## API

| Endpoint | Change |
| --- | --- |
| `GET /api/config` | NEW — identity, accent, hours, menu, modifiers, tax rate |
| `GET /api/menu` | superseded by `/api/config`; removed |
| `POST /api/order` | accepts `customerPhone` and `note`; validates phone + pickup slot |
| `GET /api/order/:n/status` | unchanged |
| `/cloudprnt`, `/api/debug`, `/debug`, `/api/preview/:slip` | unchanged |

## Error handling

| Failure | Behavior |
| --- | --- |
| Print job reports a non-2xx code | Screen 4 becomes a failure state naming the printer problem. Order is **not** shown as confirmed. |
| No printer has polled recently | Checkout warns before submit rather than hanging on screen 4. |
| Order unconfirmed past the timeout | Existing `sweepUnconfirmed` flag; UI shows "still waiting" with the order number and phone number. |
| Invalid phone / closed hours | Inline, before submit. |
| Server unreachable mid-poll | Retry with backoff; never silently claim success. |

The governing rule is unchanged: **never tell a customer "confirmed" until the printer
confirmed.**

## Testing

Manual, matching the tool's throwaway nature:

1. `npm run fake-printer` — full flow without hardware; the known-good baseline.
2. `npm run fake-printer -- --fail` — confirms screen 4 fails visibly instead of hanging.
3. `/api/preview/kitchen` and `/api/preview/receipt` — slip layout with no printer.
4. `npm run typecheck` — catches every `nameZh` → `description` site.
5. Real hardware — one full order, both slips.
6. Re-skin rehearsal: change `name`, `accent`, and one menu item; restart; confirm the
   change appears on the site *and* on the printed receipt.

## Open risk

The 1-bit PNG encoder (`src/render/png1bit.ts`) was written to fix a
`511 Media Decoding Error` on the receipt slip and **has not yet been confirmed on real
hardware**. Adding a description line and a phone number makes the receipt slip taller,
which is the same direction as the original failure. Verify a real receipt prints before
relying on this in front of a prospect. If it fails again, the next lever is splitting the
receipt into two shorter jobs to find the height threshold.
