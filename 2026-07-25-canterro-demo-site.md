# Canterro Demo Ordering Site Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the CloudPRNT printer harness into a demo-ready customer ordering site for a fictional Italian trattoria, re-skinnable to any prospect by editing one config file.

**Architecture:** Extend the existing Express app. All restaurant identity, hours, and menu move into `restaurant.config.ts`. The front-end is a single HTML document with a vanilla-JS screen state machine — no bundler, no framework, nothing that needs the internet at demo time. The CloudPRNT protocol layer (`cloudprnt.ts`, `queue.ts`, `png1bit.ts`) is not modified.

**Tech Stack:** Node 20, TypeScript (CommonJS, strict), Express 4, `@napi-rs/canvas`, tsx, vitest (added in Task 2), vanilla JS + CSS custom properties on the front-end.

## Global Constraints

- **No network at runtime.** No CDN links, no Google Fonts, no remote images. Everything the page loads must come from `public/`.
- **No build step.** `npm run dev` is the only command needed to demo. Do not add a bundler, JSX, or a front-end framework.
- **Do not modify** `src/cloudprnt.ts`, `src/queue.ts`, `src/render/png1bit.ts`, or `public/debug.html`. They work against real hardware and are out of scope.
- **Never report an order as confirmed until the printer confirms it.** The UI advances to "confirmed" only on `status === 'confirmed'` from `GET /api/order/:orderNumber/status`.
- **Pickup only.** No delivery, no address capture, no payments.
- **House brand is fictional.** Restaurant name `Canterro`, phone `(704) 555-0100`, address `1200 Central Ave, Charlotte, NC 28204`. Do not reintroduce "Jin Jin" or any real business's name.
- **Currency is integer cents** everywhere in TypeScript. Format to dollars only at the edge (display or print).
- Run `npm run typecheck` before every commit. It must pass.
- Commit messages end with:
  `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`

## File Structure

| File | Responsibility |
| --- | --- |
| `restaurant.config.ts` | **New.** Sole re-skin surface: identity, accent, hours, tax, lead time, modifiers, menu. |
| `src/types.ts` | Modify. `MenuItem.nameZh` → `description`; `Order` gains `customerPhone`, `note`. |
| `src/menu.ts` | Modify. Becomes a thin adapter over `restaurant.config.ts` (flatten categories, `findItem`). |
| `src/hours.ts` | **New.** Pure time logic: open/closed, next opening, pickup slot generation and validation. |
| `src/hours.test.ts` | **New.** Vitest unit tests for `hours.ts`. |
| `src/format.ts` | **New.** Shared formatters: phone digits → `(704) 555-0100`, cents → `$12.00`. |
| `src/render/template.ts` | Modify. Reads identity from `restaurant.config.ts`. |
| `src/render/renderTicket.ts` | Modify. Description line instead of Chinese; phone on both slips; English footer. |
| `src/index.ts` | Modify. Adds `GET /api/config`; removes `/api/menu`; `POST /api/order` takes phone + note and validates. |
| `public/index.html` | Rewrite. Five screens in one document. |
| `public/styles.css` | **New.** Design system driven by CSS custom properties. |
| `public/app.js` | **New.** Screen state machine, cart, submit, status polling. |

---

### Task 1: Config file, type rename, and template rewiring

Everything downstream reads from `restaurant.config.ts`, so it lands first. This task also
performs the `nameZh` → `description` rename across the codebase in one sweep — a partial
rename does not typecheck, so it cannot be split.

**Files:**
- Create: `restaurant.config.ts`
- Modify: `src/types.ts`
- Modify: `src/menu.ts`
- Modify: `src/render/template.ts` (lines 15-19, the `RESTAURANT` block)
- Modify: `src/render/renderTicket.ts` (lines 176-177, 202-206 — the `nameZh` reads)
- Modify: `src/index.ts` (the `/api/preview/:slip` demo order, modifier strings)

**Interfaces:**
- Consumes: nothing (first task).
- Produces:
  - `RESTAURANT` from `restaurant.config.ts` with the exact shape shown below.
  - `MenuItem { id: string; name: string; description: string; priceCents: number }`
  - `MENU: MenuItem[]` (flattened), `MENU_CATEGORIES: MenuCategory[]`, `MODIFIER_OPTIONS: string[]`, `TAX_RATE: number`, `findItem(id): MenuItem | undefined` from `src/menu.ts`.

- [ ] **Step 1: Create `restaurant.config.ts`**

Note `hours` is keyed by JS weekday (`0` = Sunday). A day with no key is closed —
Monday is deliberately absent, which is both realistic for a trattoria and exercises
the closed-day path.

```ts
/**
 * THE RE-SKIN SURFACE.
 *
 * Edit this file, restart, and the ordering site AND both printed slips carry the new
 * restaurant's identity. Nothing else needs to change to demo for a different prospect.
 *
 * Canterro is fictional. Replace it with the prospect's real details before a meeting.
 */

export interface ConfigMenuItem {
  id: string;
  name: string;
  /** One line in the restaurant's own voice. Prints under the name on both slips. */
  description: string;
  priceCents: number;
}

export interface ConfigMenuCategory {
  category: string;
  items: ConfigMenuItem[];
}

/** 24-hour "HH:MM". `close` must be later than `open` on the same day. */
export interface ServiceWindow {
  open: string;
  close: string;
}

export const RESTAURANT = {
  name: 'Canterro',
  tagline: 'Trattoria · Pasta made daily',
  phone: '(704) 555-0100',
  address: { line1: '1200 Central Ave', city: 'Charlotte, NC 28204' },

  /** Drives the site's entire color system via a CSS custom property. */
  accent: '#7A1F2B',

  /** Keyed by JS weekday: 0 = Sunday. A missing day is closed. */
  hours: {
    0: [{ open: '16:00', close: '21:00' }],
    // 1 (Monday) omitted — closed.
    2: [{ open: '17:00', close: '22:00' }],
    3: [{ open: '17:00', close: '22:00' }],
    4: [{ open: '17:00', close: '22:00' }],
    5: [{ open: '17:00', close: '23:00' }],
    6: [{ open: '16:00', close: '23:00' }],
  } as Record<number, ServiceWindow[]>,

  /** Mecklenburg County, NC prepared-food rate. */
  taxRate: 0.0725,

  /** Earliest pickup is this many minutes from now, rounded up to a quarter hour. */
  pickupLeadMinutes: 25,

  modifiers: ['gluten-free pasta', 'no cheese', 'nut allergy', 'sauce on the side'],

  menu: [
    {
      category: 'Antipasti',
      items: [
        {
          id: 'brs',
          name: 'Bruschetta al Pomodoro',
          description: 'grilled country bread, marinated tomato, basil',
          priceCents: 1000,
        },
        {
          id: 'arn',
          name: 'Arancini di Riso',
          description: 'saffron risotto, mozzarella, spicy tomato',
          priceCents: 1200,
        },
      ],
    },
    {
      category: 'Paste',
      items: [
        {
          id: 'cgh',
          name: 'Pappardelle al Cinghiale',
          description: 'hand-cut pasta, slow-braised wild boar, pecorino',
          priceCents: 2600,
        },
        {
          id: 'cbn',
          name: 'Rigatoni alla Carbonara',
          description: 'guanciale, egg yolk, black pepper, pecorino romano',
          priceCents: 2200,
        },
        {
          id: 'cci',
          name: 'Cacio e Pepe',
          description: 'tonnarelli, pecorino romano, cracked pepper',
          priceCents: 1900,
        },
      ],
    },
    {
      category: 'Secondi',
      items: [
        {
          id: 'plo',
          name: 'Pollo al Mattone',
          description: 'brick-pressed half chicken, rosemary, lemon',
          priceCents: 2800,
        },
        {
          id: 'brz',
          name: 'Branzino al Forno',
          description: 'whole roasted sea bass, fennel, castelvetrano olives',
          priceCents: 3200,
        },
      ],
    },
    {
      category: 'Dolci',
      items: [
        {
          id: 'tir',
          name: 'Tiramisù',
          description: 'espresso-soaked savoiardi, mascarpone, cocoa',
          priceCents: 1100,
        },
      ],
    },
  ] as ConfigMenuCategory[],
};
```

- [ ] **Step 2: Rename `nameZh` → `description` in `src/types.ts`**

Replace the `MenuItem` interface. Leave `OrderLine`, `PrintJob`, and `PrinterRecord` alone
for now — `Order` changes in Task 3.

```ts
export interface MenuItem {
  id: string;
  name: string;
  /** One line in the restaurant's own voice. Printed under the name on both slips. */
  description: string;
  priceCents: number;
}
```

- [ ] **Step 3: Rewrite `src/menu.ts` as an adapter over the config**

```ts
/**
 * Adapter over restaurant.config.ts. Nothing in src/ reads the config directly except
 * this file and render/template.ts, so the config's shape stays swappable.
 */

import { RESTAURANT } from '../restaurant.config';
import type { MenuItem } from './types';

export interface MenuCategory {
  category: string;
  items: MenuItem[];
}

export const MENU_CATEGORIES: MenuCategory[] = RESTAURANT.menu;

/** Flattened, for lookups and for the preview slip. */
export const MENU: MenuItem[] = MENU_CATEGORIES.flatMap((c) => c.items);

export const MODIFIER_OPTIONS: string[] = RESTAURANT.modifiers;

export const TAX_RATE: number = RESTAURANT.taxRate;

export function findItem(id: string): MenuItem | undefined {
  return MENU.find((m) => m.id === id);
}
```

- [ ] **Step 4: Point `template.ts` at the config**

In `src/render/template.ts`, replace the hardcoded `RESTAURANT` block (currently lines
15-19) with a derivation from the config. Add the import at the top of the file.

```ts
import { RESTAURANT as CONFIG } from '../../restaurant.config';

export const RESTAURANT = {
  name: CONFIG.name,
  addressLine: `${CONFIG.address.line1}, ${CONFIG.address.city}`,
  phone: CONFIG.phone,
};
```

- [ ] **Step 5: Update the two `nameZh` reads in `renderTicket.ts`**

In `layoutKitchen` (currently line 177), replace the Chinese name line:

```ts
    s.text(`     ${line.item.description}`, { size: TYPE.itemDesc });
```

In `layoutReceipt` (currently lines 202-206), replace the row and the Chinese line:

```ts
    s.row(`${line.qty}x ${line.item.name}`, money(line.item.priceCents * line.qty), {
      size: TYPE.body,
      bold: true,
    });
    s.text(`   ${line.item.description}`, { size: TYPE.small });
```

Also in `layoutKitchen` (line 176), the English name read changes:

```ts
    s.text(`${line.qty}x  ${line.item.name}`, { size: TYPE.item, bold: true });
```

And the receipt footer (currently line 221):

```ts
  s.text('Thank you — see you soon!', { size: TYPE.body, bold: true, align: 'center' });
```

- [ ] **Step 6: Rename the type scale key**

In `src/render/template.ts`, rename `itemZh` to `itemDesc` and drop its size — a
description is supporting text, not a co-equal name.

```ts
  itemDesc: 26,  // item description — supporting text under the name
```

- [ ] **Step 7: Fix the preview demo order in `index.ts`**

The `/api/preview/:slip` handler hardcodes Chinese-menu modifiers. Replace the `lines`
array (currently lines 141-145) with Italian-appropriate ones:

```ts
    lines: [
      { item: MENU[2], qty: 2, modifiers: ['nut allergy'] },
      { item: MENU[3], qty: 1, modifiers: [] },
      { item: MENU[5], qty: 1, modifiers: ['no cheese', 'sauce on the side'] },
    ],
```

- [ ] **Step 8: Typecheck**

Run: `npm run typecheck`
Expected: PASS with no errors. If anything still references `nameZh`, fix it now — the
compiler is the checklist for this rename.

- [ ] **Step 9: Verify both slips render**

Run: `npm run dev` in one terminal, then in another:

```bash
curl -s -o /tmp/kitchen.png -w '%{http_code} %{size_download}\n' http://localhost:3000/api/preview/kitchen
curl -s -o /tmp/receipt.png -w '%{http_code} %{size_download}\n' http://localhost:3000/api/preview/receipt
file /tmp/kitchen.png /tmp/receipt.png
```

Expected: both `200` with a non-zero size, and `file` reports
`PNG image data, 576 x NNN, 1-bit grayscale, non-interlaced` for each. Open both in
Preview.app and confirm: Canterro's name, address, and phone on the receipt; Italian item
names with description lines beneath; no Chinese characters anywhere.

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "$(cat <<'EOF'
feat: move restaurant identity into restaurant.config.ts

Renames MenuItem.nameZh to description — Canterro is not bilingual, so the
second line becomes a menu-voice description instead of a translation.
Slips keep the PNG path for the logo, inverted modifier bars, and hero pickup time.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Hours and pickup-slot logic (test-first)

The one piece of this build with real edge cases: closed days, rounding, slots that run
past close, and "next opening" wrapping across the week. It gets actual unit tests.

**Files:**
- Create: `src/hours.ts`
- Test: `src/hours.test.ts`
- Modify: `package.json` (add vitest + `test` script)
- Modify: `tsconfig.json` (include the test file — already covered by `src/**/*.ts`, verify only)

**Interfaces:**
- Consumes: `RESTAURANT.hours`, `RESTAURANT.pickupLeadMinutes` from Task 1.
- Produces:
  - `isOpenAt(now: Date): boolean`
  - `nextOpening(now: Date): Date | null`
  - `closingTimeOn(now: Date): Date | null`
  - `pickupSlots(now: Date): PickupSlot[]` where `PickupSlot = { value: string; label: string }` — `value` is `"HH:MM"` 24-hour, `label` is `"6:45 PM"`.
  - `isValidPickupSlot(value: string, now: Date): boolean`
  - `describeStatus(now: Date): string` — e.g. `"Open until 10 PM"` / `"Closed · Opens Tuesday at 5 PM"`

- [ ] **Step 1: Add vitest**

```bash
npm install --save-dev vitest@^2.0.0
```

Then add to `package.json` scripts:

```json
    "test": "vitest run",
```

- [ ] **Step 2: Write the failing tests**

Create `src/hours.test.ts`. These dates are deliberate: 2026-07-25 is a **Saturday**
(config: 16:00–23:00), 2026-07-27 is a **Monday** (closed), 2026-07-28 is a **Tuesday**
(17:00–22:00).

```ts
import { describe, expect, it } from 'vitest';
import {
  describeStatus,
  isOpenAt,
  isValidPickupSlot,
  nextOpening,
  pickupSlots,
} from './hours';

// Local-time constructor — the harness runs in one timezone on one laptop.
const at = (iso: string) => new Date(iso);

describe('isOpenAt', () => {
  it('is open during a service window', () => {
    expect(isOpenAt(at('2026-07-25T18:00:00'))).toBe(true); // Saturday 6 PM
  });

  it('is closed before opening', () => {
    expect(isOpenAt(at('2026-07-25T10:00:00'))).toBe(false); // Saturday 10 AM
  });

  it('is closed on a day with no window', () => {
    expect(isOpenAt(at('2026-07-27T19:00:00'))).toBe(false); // Monday
  });

  it('is closed exactly at close', () => {
    expect(isOpenAt(at('2026-07-25T23:00:00'))).toBe(false);
  });
});

describe('nextOpening', () => {
  it('returns today when still before opening', () => {
    const next = nextOpening(at('2026-07-25T10:00:00'));
    expect(next?.getDate()).toBe(25);
    expect(next?.getHours()).toBe(16);
  });

  it('skips a closed day', () => {
    // Sunday night after close -> Monday is closed -> Tuesday 17:00
    const next = nextOpening(at('2026-07-26T22:00:00'));
    expect(next?.getDate()).toBe(28);
    expect(next?.getHours()).toBe(17);
  });
});

describe('pickupSlots', () => {
  it('starts at lead time rounded up to the next quarter hour', () => {
    // 18:10 + 25min lead = 18:35 -> rounds up to 18:45
    const slots = pickupSlots(at('2026-07-25T18:10:00'));
    expect(slots[0]).toEqual({ value: '18:45', label: '6:45 PM' });
  });

  it('spaces slots 15 minutes apart', () => {
    const slots = pickupSlots(at('2026-07-25T18:10:00'));
    expect(slots[1].value).toBe('19:00');
  });

  it('stops at closing time', () => {
    const slots = pickupSlots(at('2026-07-25T18:10:00'));
    expect(slots[slots.length - 1].value).toBe('23:00');
  });

  it('is empty when closed', () => {
    expect(pickupSlots(at('2026-07-27T19:00:00'))).toEqual([]);
  });

  it('is empty when too close to closing for the lead time', () => {
    expect(pickupSlots(at('2026-07-25T22:50:00'))).toEqual([]);
  });
});

describe('isValidPickupSlot', () => {
  it('accepts a slot the generator produced', () => {
    expect(isValidPickupSlot('18:45', at('2026-07-25T18:10:00'))).toBe(true);
  });

  it('rejects a time in the past', () => {
    expect(isValidPickupSlot('17:00', at('2026-07-25T18:10:00'))).toBe(false);
  });

  it('rejects a slot after closing', () => {
    expect(isValidPickupSlot('23:30', at('2026-07-25T18:10:00'))).toBe(false);
  });

  it('rejects garbage', () => {
    expect(isValidPickupSlot('whenever', at('2026-07-25T18:10:00'))).toBe(false);
  });
});

describe('describeStatus', () => {
  it('reports the closing time when open', () => {
    expect(describeStatus(at('2026-07-25T18:00:00'))).toBe('Open until 11 PM');
  });

  it('names the next opening when closed', () => {
    expect(describeStatus(at('2026-07-27T19:00:00'))).toBe('Closed · Opens Tuesday at 5 PM');
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL — `Failed to resolve import "./hours"`. That is the correct failure; the
module does not exist yet.

- [ ] **Step 4: Implement `src/hours.ts`**

```ts
/**
 * Service hours and pickup-slot generation.
 *
 * Pure functions of a `now` Date so they can be unit-tested without faking the clock.
 * All times are local — the harness runs on one laptop in one timezone, and a demo has
 * no reason to reason about UTC.
 */

import { RESTAURANT } from '../restaurant.config';

export interface PickupSlot {
  /** 24-hour "HH:MM". What the client submits and the server validates. */
  value: string;
  /** "6:45 PM". What a human reads. */
  label: string;
}

const SLOT_MINUTES = 15;
const DAY_NAMES = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
];

/** "17:30" -> 1050 minutes past midnight. Returns null for anything malformed. */
function parseHHMM(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function minutesInto(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

function toHHMM(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** 1125 -> "6:45 PM". Drops ":00" so a whole hour reads "10 PM", not "10:00 PM". */
function toLabel(minutes: number): string {
  const h24 = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** The window covering `now`, or null if closed. */
function activeWindow(now: Date): { open: number; close: number } | null {
  const windows = RESTAURANT.hours[now.getDay()] ?? [];
  const mins = minutesInto(now);
  for (const w of windows) {
    const open = parseHHMM(w.open);
    const close = parseHHMM(w.close);
    if (open === null || close === null) continue;
    if (mins >= open && mins < close) return { open, close };
  }
  return null;
}

export function isOpenAt(now: Date): boolean {
  return activeWindow(now) !== null;
}

/** Closing time of the window covering `now`, or null if closed. */
export function closingTimeOn(now: Date): Date | null {
  const w = activeWindow(now);
  if (!w) return null;
  const d = new Date(now);
  d.setHours(0, w.close, 0, 0);
  return d;
}

/**
 * Next moment the restaurant opens, searching today first and then forward a full week.
 * Returns null if the config has no open windows at all.
 */
export function nextOpening(now: Date): Date | null {
  for (let offset = 0; offset < 8; offset++) {
    const day = new Date(now);
    day.setDate(day.getDate() + offset);
    const windows = RESTAURANT.hours[day.getDay()] ?? [];
    for (const w of windows) {
      const open = parseHHMM(w.open);
      if (open === null) continue;
      if (offset === 0 && open <= minutesInto(now)) continue; // already passed today
      const d = new Date(day);
      d.setHours(0, open, 0, 0);
      return d;
    }
  }
  return null;
}

/**
 * Bookable pickup times: every 15 minutes from `now + pickupLeadMinutes` (rounded up to
 * the next quarter hour) through closing. Empty when closed, or when the lead time
 * already runs past close.
 */
export function pickupSlots(now: Date): PickupSlot[] {
  const w = activeWindow(now);
  if (!w) return [];

  const earliest = minutesInto(now) + RESTAURANT.pickupLeadMinutes;
  const first = Math.ceil(earliest / SLOT_MINUTES) * SLOT_MINUTES;

  const slots: PickupSlot[] = [];
  for (let m = first; m <= w.close; m += SLOT_MINUTES) {
    slots.push({ value: toHHMM(m), label: toLabel(m) });
  }
  return slots;
}

/**
 * Server-side gate. The client is not trusted even in a demo — a rejected order beats a
 * ticket printing for a kitchen that has gone home.
 */
export function isValidPickupSlot(value: string, now: Date): boolean {
  return pickupSlots(now).some((s) => s.value === value);
}

/** "Open until 11 PM" / "Closed · Opens Tuesday at 5 PM" */
export function describeStatus(now: Date): string {
  const w = activeWindow(now);
  if (w) return `Open until ${toLabel(w.close)}`;

  const next = nextOpening(now);
  if (!next) return 'Closed';

  const sameDay = next.toDateString() === now.toDateString();
  const when = sameDay ? 'today' : DAY_NAMES[next.getDay()];
  return `Closed · Opens ${when} at ${toLabel(minutesInto(next))}`;
}

/** Human-readable label for a submitted slot value. Falls back to the raw value. */
export function labelForSlot(value: string): string {
  const m = parseHHMM(value);
  return m === null ? value : toLabel(m);
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test`
Expected: PASS, 15 tests.

If `pickupSlots` "stops at closing time" fails by producing `23:15`, the loop bound is
wrong — it must be `m <= w.close`, not `m < w.close + SLOT_MINUTES`.

- [ ] **Step 6: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "$(cat <<'EOF'
feat: add service hours and pickup slot generation

Pure functions over a `now` Date, unit-tested with vitest. Slots run every
15 minutes from lead time through close; the server validates submitted slots
so a closed kitchen can never receive a ticket.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Phone formatting and the API layer

**Files:**
- Create: `src/format.ts`
- Modify: `src/types.ts` (`Order` gains `customerPhone`, `note`)
- Modify: `src/index.ts` (add `GET /api/config`, remove `/api/menu`, extend `POST /api/order`)

**Interfaces:**
- Consumes: `MENU_CATEGORIES`, `MODIFIER_OPTIONS`, `TAX_RATE`, `findItem` (Task 1); `pickupSlots`, `isValidPickupSlot`, `describeStatus`, `isOpenAt`, `labelForSlot` (Task 2).
- Produces:
  - `src/format.ts`: `digitsOnly(raw: string): string`, `isValidPhone(raw: string): boolean`, `formatPhone(raw: string): string`
  - `GET /api/config` returning `{ name, tagline, phone, address, accent, taxRate, modifiers, categories, status, isOpen, slots }`
  - `POST /api/order` accepting `{ firstName, phone, pickupTime, note?, lines }`

- [ ] **Step 1: Create `src/format.ts`**

```ts
/**
 * Formatters shared by the server and the printed slips.
 * The browser has its own copy of the phone formatter in public/app.js — this file is
 * CommonJS TypeScript and cannot be loaded by a <script> tag without a build step.
 */

export function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, '');
}

/** US 10-digit. A leading country-code 1 is tolerated and dropped. */
export function isValidPhone(raw: string): boolean {
  const d = digitsOnly(raw);
  return d.length === 10 || (d.length === 11 && d.startsWith('1'));
}

/** "7045550100" -> "(704) 555-0100". Returns the input unchanged if it isn't 10 digits. */
export function formatPhone(raw: string): string {
  let d = digitsOnly(raw);
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  if (d.length !== 10) return raw;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

export function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
```

- [ ] **Step 2: Extend `Order` in `src/types.ts`**

Add two fields to the existing `Order` interface, after `customerFirstName`:

```ts
  /** Formatted "(704) 555-0100". Prints on both slips so the kitchen can call. */
  customerPhone: string;
  /** Optional free-text note from the customer. Prints on the kitchen chit only. */
  note: string;
```

- [ ] **Step 3: Add `GET /api/config` to `src/index.ts`**

Replace the entire `/api/menu` handler (currently lines 39-41) with this. Add the imports
`MENU_CATEGORIES` from `./menu`, `RESTAURANT` from `../restaurant.config`, and
`describeStatus, isOpenAt, pickupSlots` from `./hours`.

```ts
/**
 * Everything the front-end needs in one request: identity, menu, and the current
 * open/closed state. Recomputed per request so the status pill and pickup slots stay
 * live without the client doing any time math.
 */
app.get('/api/config', (_req, res) => {
  const now = new Date();
  res.json({
    name: RESTAURANT.name,
    tagline: RESTAURANT.tagline,
    phone: RESTAURANT.phone,
    address: RESTAURANT.address,
    accent: RESTAURANT.accent,
    taxRate: TAX_RATE,
    modifiers: MODIFIER_OPTIONS,
    categories: MENU_CATEGORIES,
    isOpen: isOpenAt(now),
    status: describeStatus(now),
    slots: pickupSlots(now),
  });
});
```

- [ ] **Step 4: Extend `POST /api/order` validation**

In `src/index.ts`, replace the body destructuring and the three validation lines
(currently lines 46-56) with the version below. Add `formatPhone, isValidPhone` to the
imports from `./format`, and `isValidPickupSlot, labelForSlot` from `./hours`.

```ts
    const body = req.body as {
      firstName?: string;
      phone?: string;
      pickupTime?: string;
      note?: string;
      lines?: { id: string; qty: number; modifiers?: string[] }[];
    };

    const firstName = (body.firstName ?? '').trim();
    const phone = (body.phone ?? '').trim();
    const pickupTime = (body.pickupTime ?? '').trim();
    const note = (body.note ?? '').trim().slice(0, 120);

    if (!firstName) return res.status(400).json({ error: 'Please enter your first name.' });
    if (!isValidPhone(phone)) {
      return res.status(400).json({ error: 'Please enter a 10-digit phone number.' });
    }
    if (!body.lines?.length) return res.status(400).json({ error: 'Your cart is empty.' });

    // The client is not trusted: re-derive the valid slots and check membership.
    // A stale browser tab must not be able to send a ticket to a closed kitchen.
    if (!isValidPickupSlot(pickupTime, new Date())) {
      return res.status(400).json({
        error: 'That pickup time is no longer available. Please pick another.',
      });
    }
```

- [ ] **Step 5: Populate the new `Order` fields**

In the same handler, add to the `Order` literal (after `customerFirstName`):

```ts
      customerPhone: formatPhone(phone),
      note,
```

and change `pickupTime` to render the human label rather than the raw 24-hour value:

```ts
      pickupTime: labelForSlot(pickupTime),
```

- [ ] **Step 6: Fix the preview demo order**

The `/api/preview/:slip` handler builds an `Order` literal that now misses two required
fields. Add them (after `customerFirstName: 'Sam'`):

```ts
    customerPhone: '(704) 555-0148',
    note: 'Celebrating an anniversary',
```

- [ ] **Step 7: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 8: Verify the API by hand**

With `npm run dev` running:

```bash
curl -s http://localhost:3000/api/config | head -c 400; echo
curl -s -X POST http://localhost:3000/api/order -H 'Content-Type: application/json' \
  -d '{"firstName":"Sam","phone":"704555","pickupTime":"18:45","lines":[{"id":"cgh","qty":1}]}'
echo
curl -s -X POST http://localhost:3000/api/order -H 'Content-Type: application/json' \
  -d '{"firstName":"Sam","phone":"7045550148","pickupTime":"03:00","lines":[{"id":"cgh","qty":1}]}'
echo
```

Expected:
1. Config JSON with `name: "Canterro"`, a `categories` array, and `status`.
2. `{"error":"Please enter a 10-digit phone number."}`
3. `{"error":"That pickup time is no longer available. Please pick another."}`

Then place one valid order, using a slot value copied from the `slots` array in the config
response. Expected: `{"orderNumber":"101","status":"pending"}` and two `QUEUE` lines in the
server terminal.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "$(cat <<'EOF'
feat: add /api/config and phone + pickup-slot validation on orders

One request gives the front-end identity, menu, and live open/closed state.
Orders now carry a validated phone number and a server-checked pickup slot.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Phone and note on the printed slips

**Files:**
- Modify: `src/render/renderTicket.ts` (`layoutKitchen`, `layoutReceipt`)

**Interfaces:**
- Consumes: `Order.customerPhone`, `Order.note` (Task 3).
- Produces: nothing new — layout change only.

- [ ] **Step 1: Add phone and note to the kitchen chit**

In `layoutKitchen`, after the customer name line and before `Received`:

```ts
  s.text(order.customerFirstName, { size: TYPE.h2, bold: true });
  s.text(order.customerPhone, { size: TYPE.body });
  s.text(`Received ${clockTime(order.receivedAt)}`, { size: TYPE.small });
```

Then after the modifier loop closes and before the final `s.dashed()`, add the note. It
gets an inverted bar because an unread note is the same class of failure as an unread
allergy — both mean remaking the dish.

```ts
  if (order.note) {
    s.gap(SPACE.itemGap);
    s.inverted(`NOTE: ${order.note.toUpperCase()}`);
  }
```

- [ ] **Step 2: Add phone to the receipt header**

In `layoutReceipt`, extend the customer line (currently line 197):

```ts
  s.text(`${order.customerFirstName}  ·  ${order.customerPhone}`, { size: TYPE.body });
  s.text(`Pickup ${order.pickupTime}`, { size: TYPE.body, bold: true });
```

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 4: Eyeball both slips**

```bash
curl -s -o /tmp/kitchen.png http://localhost:3000/api/preview/kitchen
curl -s -o /tmp/receipt.png http://localhost:3000/api/preview/receipt
open /tmp/kitchen.png /tmp/receipt.png
```

Expected: kitchen chit shows the phone under "Sam" and an inverted `NOTE:` bar near the
bottom; receipt shows `Sam · (704) 555-0148`. Nothing clipped at the right margin.

- [ ] **Step 5: Print both slips on real hardware**

**This step exists because of a known open risk.** `src/render/png1bit.ts` was written to
fix a `511 Media Decoding Error` on the receipt slip and has never been confirmed on the
physical printer. This task makes the receipt *taller*, which is the direction that
originally failed.

With the printer powered on and polling, place one order through `curl` (see Task 3
Step 8), then watch the terminal.

Expected: two `CONFIRM` lines, `PRINTED order NNN kitchen slip` and
`PRINTED order NNN receipt slip`, and two pieces of paper.

**If the receipt logs `PRINT FAILED ... code="511 Media Decoding Error"`: stop and report
it.** Do not continue to Task 5. The fix is to split the receipt into two shorter jobs to
find the height threshold, which is a design change and needs a decision, not a guess.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "$(cat <<'EOF'
feat: print customer phone on both slips and notes on the kitchen chit

Notes get an inverted bar for the same reason allergies do — missing one
means remaking the dish.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Design system stylesheet

No markup yet — this task establishes the visual language the next two tasks consume.

**Files:**
- Create: `public/styles.css`

**Interfaces:**
- Consumes: `accent` from `GET /api/config` (Task 3), injected at runtime as `--accent`.
- Produces: CSS custom properties `--accent`, `--ink`, `--paper`, `--muted`, `--line`, `--serif`, `--sans`; class names `.screen`, `.screen.active`, `.item`, `.cart-bar`, `.btn`, `.field`, `.chip`, `.pill`.

**Font decision:** system stacks, not bundled webfonts. The demo runs offline on a Mac,
and `Iowan Old Style` / `Palatino` are already installed there and are genuinely handsome
for a trattoria. Bundling a webfont means downloading and committing binaries for a
marginal gain. If the demo ever needs to run on a non-Mac, revisit this.

- [ ] **Step 1: Create `public/styles.css`**

```css
/*
 * Canterro — typography-led, no photography.
 * Every color derives from --accent, which app.js injects from restaurant.config.ts.
 * Re-skinning to a prospect means changing one hex value.
 */

:root {
  --accent: #7a1f2b;          /* overwritten at runtime from /api/config */
  --paper: #faf7f2;
  --ink: #1c1917;
  --muted: #78716c;
  --line: #e5e0d8;
  --serif: 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif;
  --sans: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
  --radius: 10px;
  --max: 620px;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--sans);
  -webkit-font-smoothing: antialiased;
}

/* ---------------------------------------------------------------- screens */

.screen {
  display: none;
  max-width: var(--max);
  margin: 0 auto;
  padding: 0 20px 140px;
}

.screen.active {
  display: block;
  animation: rise 0.32s cubic-bezier(0.2, 0.8, 0.3, 1);
}

@keyframes rise {
  from { opacity: 0; transform: translateY(14px); }
  to   { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .screen.active { animation: none; }
}

/* ---------------------------------------------------------------- masthead */

.masthead {
  text-align: center;
  padding: 52px 0 28px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 30px;
}

.wordmark {
  font-family: var(--serif);
  font-size: 52px;
  letter-spacing: 0.06em;
  margin: 0;
  color: var(--accent);
}

.tagline {
  font-size: 13px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--muted);
  margin: 10px 0 18px;
}

.pill {
  display: inline-block;
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--line);
  color: var(--muted);
  background: #fff;
}

.pill.open { color: #14532d; border-color: #bbf7d0; background: #f0fdf4; }
.pill.closed { color: #7f1d1d; border-color: #fecaca; background: #fef2f2; }

/* ---------------------------------------------------------------- menu */

.category {
  font-family: var(--serif);
  font-size: 15px;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: var(--accent);
  margin: 38px 0 6px;
}

.item {
  width: 100%;
  text-align: left;
  background: none;
  border: none;
  border-bottom: 1px solid var(--line);
  padding: 18px 0;
  cursor: pointer;
  display: flex;
  gap: 18px;
  align-items: baseline;
  font: inherit;
  color: inherit;
}

.item:hover { background: rgba(0, 0, 0, 0.02); }

.item-name {
  font-family: var(--serif);
  font-size: 20px;
  flex: 1;
}

.item-desc {
  display: block;
  font-family: var(--sans);
  font-size: 13px;
  font-style: italic;
  color: var(--muted);
  margin-top: 4px;
  line-height: 1.45;
}

.item-price {
  font-family: var(--serif);
  font-size: 17px;
  color: var(--muted);
  white-space: nowrap;
}

/* ---------------------------------------------------------------- controls */

.btn {
  font: inherit;
  font-size: 16px;
  border: none;
  border-radius: var(--radius);
  padding: 15px 22px;
  background: var(--accent);
  color: #fff;
  cursor: pointer;
  width: 100%;
}

.btn:disabled { opacity: 0.45; cursor: not-allowed; }

.btn.ghost {
  background: none;
  color: var(--muted);
  border: 1px solid var(--line);
}

.cart-bar {
  position: fixed;
  left: 0; right: 0; bottom: 0;
  background: #fff;
  border-top: 1px solid var(--line);
  padding: 14px 20px calc(14px + env(safe-area-inset-bottom));
  transform: translateY(110%);
  transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.3, 1);
}

.cart-bar.show { transform: none; }

.cart-bar .inner { max-width: var(--max); margin: 0 auto; }

.field { margin-bottom: 18px; }

.field label {
  display: block;
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  margin-bottom: 7px;
}

.field input, .field select, .field textarea {
  width: 100%;
  font: inherit;
  font-size: 16px;               /* 16px prevents iOS zoom-on-focus */
  padding: 13px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: #fff;
  color: var(--ink);
}

.field input:focus, .field select:focus, .field textarea:focus {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}

.field .error { color: #b91c1c; font-size: 13px; margin-top: 6px; display: none; }
.field.invalid .error { display: block; }
.field.invalid input { border-color: #b91c1c; }

.chips { display: flex; flex-wrap: wrap; gap: 8px; }

.chip {
  font: inherit;
  font-size: 14px;
  padding: 9px 15px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--muted);
  cursor: pointer;
}

.chip[aria-pressed='true'] {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

/* ---------------------------------------------------------------- sheet */

.sheet-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(28, 25, 23, 0.45);
  display: none;
  align-items: flex-end;
  justify-content: center;
  z-index: 20;
}

.sheet-backdrop.show { display: flex; }

.sheet {
  background: var(--paper);
  width: 100%;
  max-width: var(--max);
  border-radius: 18px 18px 0 0;
  padding: 28px 22px calc(22px + env(safe-area-inset-bottom));
  animation: rise 0.3s cubic-bezier(0.2, 0.8, 0.3, 1);
}

/* ---------------------------------------------------------------- cart rows */

.line {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 0;
  border-bottom: 1px solid var(--line);
}

.line-name { flex: 1; font-family: var(--serif); font-size: 17px; }
.line-mods { display: block; font-family: var(--sans); font-size: 12px; color: var(--muted); }

.stepper { display: flex; align-items: center; gap: 10px; }

.stepper button {
  width: 32px; height: 32px;
  border-radius: 50%;
  border: 1px solid var(--line);
  background: #fff;
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
  color: var(--ink);
}

.totals { margin-top: 22px; }
.totals .row { display: flex; justify-content: space-between; padding: 7px 0; color: var(--muted); }
.totals .row.grand {
  color: var(--ink);
  font-family: var(--serif);
  font-size: 22px;
  border-top: 1px solid var(--line);
  margin-top: 10px;
  padding-top: 16px;
}

/* ---------------------------------------------------------------- status screens */

.status-wrap { text-align: center; padding: 90px 0 40px; }

.status-title {
  font-family: var(--serif);
  font-size: 30px;
  margin: 26px 0 10px;
}

.status-sub { color: var(--muted); line-height: 1.6; }

/* The animated ticket: a slip easing out of a printer while we wait for confirmation. */
.ticket {
  width: 108px;
  height: 132px;
  margin: 0 auto;
  border: 2px solid var(--accent);
  border-radius: 4px;
  position: relative;
  overflow: hidden;
  background: #fff;
}

.ticket::after {
  content: '';
  position: absolute;
  left: 0; right: 0;
  height: 34%;
  background: repeating-linear-gradient(
    to bottom,
    var(--accent) 0 2px,
    transparent 2px 8px
  );
  animation: feed 1.7s ease-in-out infinite;
}

@keyframes feed {
  0%   { top: -34%; opacity: 0; }
  25%  { opacity: 1; }
  100% { top: 100%; opacity: 0; }
}

.status-wrap.failed .ticket { border-color: #b91c1c; }
.status-wrap.failed .ticket::after { animation: none; opacity: 0; }

.big-number {
  font-family: var(--serif);
  font-size: 62px;
  color: var(--accent);
  margin: 8px 0;
}

.recap {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: #fff;
  padding: 22px;
  margin: 30px 0;
  text-align: left;
}

.recap dt {
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  margin-top: 14px;
}

.recap dt:first-child { margin-top: 0; }
.recap dd { margin: 4px 0 0; font-size: 17px; }
```

- [ ] **Step 2: Verify it parses**

There is no CSS build step, so the check is that the browser accepts it. Start the server
and load the file directly:

```bash
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' http://localhost:3000/styles.css
```

Expected: `200 text/css; charset=UTF-8`.

- [ ] **Step 3: Commit**

```bash
git add public/styles.css
git commit -m "$(cat <<'EOF'
feat: add the Canterro design system stylesheet

Typography-led, no imagery. Every color derives from --accent so re-skinning
is a single hex change. System serif stack keeps the demo fully offline.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Markup and the menu + cart screens

**Files:**
- Rewrite: `public/index.html`
- Create: `public/app.js`

**Interfaces:**
- Consumes: `GET /api/config` (Task 3), the class names from Task 5.
- Produces (used by Task 7): the global `state` object `{ config, cart, order }`, and the functions `show(screenId)`, `renderCart()`, `money(cents)`, `totals()`.

- [ ] **Step 1: Write `public/index.html`**

All five screens ship in one document; `app.js` toggles `.active`. Screens 4 and 5 are
stubbed here and filled in by Task 7.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Canterro</title>
<link rel="stylesheet" href="/styles.css">
</head>
<body>

<!-- 1 ------------------------------------------------------------- menu -->
<section id="screen-menu" class="screen active">
  <header class="masthead">
    <h1 class="wordmark" id="wordmark">&nbsp;</h1>
    <p class="tagline" id="tagline"></p>
    <span class="pill" id="status-pill"></span>
  </header>
  <div id="menu-list"></div>
</section>

<!-- 2 ------------------------------------------------------------- cart -->
<section id="screen-cart" class="screen">
  <header class="masthead">
    <h1 class="wordmark">Your Order</h1>
  </header>
  <div id="cart-lines"></div>
  <div class="totals" id="cart-totals"></div>
  <p style="margin-top:26px">
    <button class="btn ghost" id="back-to-menu">Add something else</button>
  </p>
</section>

<!-- 3 ------------------------------------------------------------ checkout -->
<section id="screen-checkout" class="screen">
  <header class="masthead">
    <h1 class="wordmark">Pickup Details</h1>
  </header>

  <div class="field" id="field-name">
    <label for="in-name">First name</label>
    <input id="in-name" autocomplete="given-name" maxlength="24">
    <div class="error">Please enter your first name.</div>
  </div>

  <div class="field" id="field-phone">
    <label for="in-phone">Mobile number</label>
    <input id="in-phone" type="tel" inputmode="numeric" autocomplete="tel"
           placeholder="(704) 555-0100">
    <div class="error">Please enter a 10-digit phone number.</div>
  </div>

  <div class="field" id="field-time">
    <label for="in-time">Pickup time</label>
    <select id="in-time"></select>
    <div class="error">Please choose a pickup time.</div>
  </div>

  <div class="field">
    <label for="in-note">Anything we should know? (optional)</label>
    <textarea id="in-note" rows="2" maxlength="120"></textarea>
  </div>

  <p id="submit-error" style="color:#b91c1c;font-size:14px"></p>
  <button class="btn" id="place-order">Place order</button>
  <p style="margin-top:12px">
    <button class="btn ghost" id="back-to-cart">Back to order</button>
  </p>
</section>

<!-- 4 ------------------------------------------------------- sending -->
<section id="screen-sending" class="screen">
  <div class="status-wrap" id="sending-wrap">
    <div class="ticket"></div>
    <h2 class="status-title" id="sending-title">Sending to the kitchen…</h2>
    <p class="status-sub" id="sending-sub">
      We'll confirm as soon as the kitchen printer has your ticket.
    </p>
    <p id="sending-actions"></p>
  </div>
</section>

<!-- 5 ------------------------------------------------------ confirmed -->
<section id="screen-done" class="screen">
  <div class="status-wrap">
    <p class="tagline">Order confirmed</p>
    <div class="big-number" id="done-number"></div>
    <h2 class="status-title" id="done-title"></h2>
    <p class="status-sub">Your ticket is printing in the kitchen right now.</p>
    <dl class="recap" id="done-recap"></dl>
    <button class="btn ghost" id="start-over">Start another order</button>
  </div>
</section>

<!-- item sheet -->
<div class="sheet-backdrop" id="sheet">
  <div class="sheet">
    <h2 class="status-title" id="sheet-name" style="margin-top:0"></h2>
    <p class="item-desc" id="sheet-desc" style="margin-bottom:22px"></p>

    <div class="field">
      <label>Quantity</label>
      <div class="stepper">
        <button id="qty-down" aria-label="Decrease quantity">−</button>
        <span id="qty-value" style="min-width:24px;text-align:center">1</span>
        <button id="qty-up" aria-label="Increase quantity">+</button>
      </div>
    </div>

    <div class="field">
      <label>Preferences</label>
      <div class="chips" id="sheet-chips"></div>
    </div>

    <button class="btn" id="sheet-add"></button>
    <p style="margin-top:10px">
      <button class="btn ghost" id="sheet-cancel">Cancel</button>
    </p>
  </div>
</div>

<!-- cart bar -->
<div class="cart-bar" id="cart-bar">
  <div class="inner">
    <button class="btn" id="cart-cta"></button>
  </div>
</div>

<script src="/app.js"></script>
</body>
</html>
```

- [ ] **Step 2: Write `public/app.js` — config load, menu, sheet, cart**

Task 7 appends to this same file. Everything here is plain ES2020; no modules, no build.

```js
/*
 * Canterro ordering site.
 * One document, five screens, no framework. State lives in `state`; every render
 * function reads from it and rewrites its own subtree.
 */

const state = {
  config: null,
  cart: [],        // { id, name, description, priceCents, qty, modifiers: [] }
  order: null,     // { orderNumber, pickupLabel }
  sheet: null,     // { item, qty, modifiers: Set }
};

const $ = (id) => document.getElementById(id);
const money = (cents) => `$${(cents / 100).toFixed(2)}`;

function show(screenId) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  $(screenId).classList.add('active');
  window.scrollTo(0, 0);
}

/* ------------------------------------------------------------------ boot */

async function boot() {
  const res = await fetch('/api/config');
  state.config = await res.json();
  const c = state.config;

  document.documentElement.style.setProperty('--accent', c.accent);
  document.title = c.name;
  $('wordmark').textContent = c.name;
  $('tagline').textContent = c.tagline;

  const pill = $('status-pill');
  pill.textContent = c.status;
  pill.classList.add(c.isOpen ? 'open' : 'closed');

  renderMenu();
  renderTimeOptions();
  renderCart();
}

/* ------------------------------------------------------------------ menu */

function renderMenu() {
  const host = $('menu-list');
  host.innerHTML = '';

  for (const cat of state.config.categories) {
    const h = document.createElement('h2');
    h.className = 'category';
    h.textContent = cat.category;
    host.appendChild(h);

    for (const item of cat.items) {
      const btn = document.createElement('button');
      btn.className = 'item';
      btn.type = 'button';
      btn.innerHTML =
        `<span class="item-name">${escapeHtml(item.name)}` +
        `<span class="item-desc">${escapeHtml(item.description)}</span></span>` +
        `<span class="item-price">${money(item.priceCents)}</span>`;
      btn.addEventListener('click', () => openSheet(item));
      host.appendChild(btn);
    }
  }
}

/** Menu text comes from a config file we control, but escaping costs nothing. */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

/* ------------------------------------------------------------------ sheet */

function openSheet(item) {
  state.sheet = { item, qty: 1, modifiers: new Set() };
  $('sheet-name').textContent = item.name;
  $('sheet-desc').textContent = item.description;
  $('qty-value').textContent = '1';

  const chips = $('sheet-chips');
  chips.innerHTML = '';
  for (const mod of state.config.modifiers) {
    const chip = document.createElement('button');
    chip.className = 'chip';
    chip.type = 'button';
    chip.textContent = mod;
    chip.setAttribute('aria-pressed', 'false');
    chip.addEventListener('click', () => {
      const on = chip.getAttribute('aria-pressed') === 'true';
      chip.setAttribute('aria-pressed', String(!on));
      if (on) state.sheet.modifiers.delete(mod);
      else state.sheet.modifiers.add(mod);
    });
    chips.appendChild(chip);
  }

  updateSheetButton();
  $('sheet').classList.add('show');
}

function updateSheetButton() {
  const { item, qty } = state.sheet;
  $('sheet-add').textContent = `Add ${qty} · ${money(item.priceCents * qty)}`;
}

function closeSheet() {
  $('sheet').classList.remove('show');
  state.sheet = null;
}

$('qty-up').addEventListener('click', () => {
  state.sheet.qty = Math.min(20, state.sheet.qty + 1);
  $('qty-value').textContent = String(state.sheet.qty);
  updateSheetButton();
});

$('qty-down').addEventListener('click', () => {
  state.sheet.qty = Math.max(1, state.sheet.qty - 1);
  $('qty-value').textContent = String(state.sheet.qty);
  updateSheetButton();
});

$('sheet-cancel').addEventListener('click', closeSheet);

$('sheet').addEventListener('click', (e) => {
  if (e.target === $('sheet')) closeSheet();   // backdrop click
});

$('sheet-add').addEventListener('click', () => {
  const { item, qty, modifiers } = state.sheet;
  state.cart.push({
    id: item.id,
    name: item.name,
    description: item.description,
    priceCents: item.priceCents,
    qty,
    modifiers: [...modifiers],
  });
  closeSheet();
  renderCart();
});

/* ------------------------------------------------------------------ cart */

function totals() {
  const subtotalCents = state.cart.reduce((n, l) => n + l.priceCents * l.qty, 0);
  const taxCents = Math.round(subtotalCents * state.config.taxRate);
  return { subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}

function itemCount() {
  return state.cart.reduce((n, l) => n + l.qty, 0);
}

function renderCart() {
  const bar = $('cart-bar');
  const cta = $('cart-cta');

  if (state.cart.length === 0) {
    bar.classList.remove('show');
  } else if (!state.config.isOpen) {
    // Browsing while closed is fine; ordering is not.
    bar.classList.add('show');
    cta.textContent = state.config.status;
    cta.disabled = true;
  } else {
    bar.classList.add('show');
    cta.disabled = false;
    cta.textContent = `View order · ${itemCount()} item${itemCount() === 1 ? '' : 's'} · ${money(totals().totalCents)}`;
  }

  const host = $('cart-lines');
  host.innerHTML = '';

  state.cart.forEach((line, index) => {
    const row = document.createElement('div');
    row.className = 'line';

    const name = document.createElement('span');
    name.className = 'line-name';
    name.innerHTML =
      escapeHtml(line.name) +
      (line.modifiers.length
        ? `<span class="line-mods">${escapeHtml(line.modifiers.join(' · '))}</span>`
        : '');

    const stepper = document.createElement('div');
    stepper.className = 'stepper';

    const minus = document.createElement('button');
    minus.textContent = '−';
    minus.setAttribute('aria-label', `Remove one ${line.name}`);
    minus.addEventListener('click', () => {
      line.qty -= 1;
      if (line.qty <= 0) state.cart.splice(index, 1);
      renderCart();
      if (state.cart.length === 0) show('screen-menu');
    });

    const count = document.createElement('span');
    count.textContent = String(line.qty);

    const plus = document.createElement('button');
    plus.textContent = '+';
    plus.setAttribute('aria-label', `Add one ${line.name}`);
    plus.addEventListener('click', () => {
      line.qty = Math.min(20, line.qty + 1);
      renderCart();
    });

    stepper.append(minus, count, plus);

    const price = document.createElement('span');
    price.className = 'item-price';
    price.textContent = money(line.priceCents * line.qty);

    row.append(name, stepper, price);
    host.appendChild(row);
  });

  const t = totals();
  $('cart-totals').innerHTML =
    `<div class="row"><span>Subtotal</span><span>${money(t.subtotalCents)}</span></div>` +
    `<div class="row"><span>Tax</span><span>${money(t.taxCents)}</span></div>` +
    `<div class="row grand"><span>Total</span><span>${money(t.totalCents)}</span></div>`;
}

/* --------------------------------------------------------- navigation */

$('cart-cta').addEventListener('click', () => {
  if (!state.config.isOpen) return;
  if ($('screen-cart').classList.contains('active')) show('screen-checkout');
  else show('screen-cart');
});

$('back-to-menu').addEventListener('click', () => show('screen-menu'));
$('back-to-cart').addEventListener('click', () => show('screen-cart'));

boot();
```

- [ ] **Step 3: Verify in the browser**

Start the dev server and open `http://localhost:3000/`. Check, in order:

1. The wordmark reads **Canterro** in the serif, with the tagline beneath.
2. The status pill is green *Open until …* or red *Closed · Opens …*, matching the real
   clock against the config's hours.
3. Four categories render with Italian names, descriptions in grey italic, prices right.
4. Clicking an item opens the sheet from the bottom; the modifier chips toggle to the
   wine accent; the add button's price tracks the quantity stepper.
5. Adding an item slides the cart bar up from the bottom.
6. Tapping the cart bar transitions to the cart screen; the steppers change quantities and
   the totals recompute; dropping the last item returns to the menu.

Check the console for errors:

```bash
# in the browser devtools console, or via the preview tooling
```

Expected: no errors, no failed requests.

- [ ] **Step 4: Commit**

```bash
git add public/index.html public/app.js
git commit -m "$(cat <<'EOF'
feat: add the menu and cart screens

Single-document screen machine — no framework, no build step, so there is
nothing to fail offline during a pitch.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: Checkout, submission, and printer-confirmed status

The screen that sells the product. It must never claim success ahead of the printer.

**Files:**
- Modify: `public/app.js` (append)

**Interfaces:**
- Consumes: `state`, `show`, `money`, `totals`, `renderCart`, `escapeHtml` (Task 6); `POST /api/order` and `GET /api/order/:orderNumber/status` (Task 3).
- Produces: nothing consumed downstream.

- [ ] **Step 1: Append the checkout logic to `public/app.js`**

```js
/* ------------------------------------------------------------- checkout */

function renderTimeOptions() {
  const sel = $('in-time');
  sel.innerHTML = '';
  for (const slot of state.config.slots) {
    const opt = document.createElement('option');
    opt.value = slot.value;
    opt.textContent = slot.label;
    sel.appendChild(opt);
  }
  if (state.config.slots.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No pickup times available';
    sel.appendChild(opt);
  }
}

/** Mirrors src/format.ts. Two copies because CommonJS TS can't be <script>-loaded. */
function formatPhoneInput(raw) {
  const d = raw.replace(/\D/g, '').slice(0, 10);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

$('in-phone').addEventListener('input', (e) => {
  e.target.value = formatPhoneInput(e.target.value);
  $('field-phone').classList.remove('invalid');
});

$('in-name').addEventListener('input', () => $('field-name').classList.remove('invalid'));

function validateCheckout() {
  let ok = true;

  if (!$('in-name').value.trim()) {
    $('field-name').classList.add('invalid');
    ok = false;
  }
  if ($('in-phone').value.replace(/\D/g, '').length !== 10) {
    $('field-phone').classList.add('invalid');
    ok = false;
  }
  if (!$('in-time').value) {
    $('field-time').classList.add('invalid');
    ok = false;
  }
  return ok;
}

$('place-order').addEventListener('click', async () => {
  $('submit-error').textContent = '';
  if (!validateCheckout()) return;

  const btn = $('place-order');
  btn.disabled = true;
  btn.textContent = 'Sending…';

  try {
    const res = await fetch('/api/order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        firstName: $('in-name').value.trim(),
        phone: $('in-phone').value,
        pickupTime: $('in-time').value,
        note: $('in-note').value.trim(),
        lines: state.cart.map((l) => ({
          id: l.id,
          qty: l.qty,
          modifiers: l.modifiers,
        })),
      }),
    });

    const data = await res.json();

    if (!res.ok) {
      // Server rejected it — most likely the pickup slot expired while they typed.
      $('submit-error').textContent = data.error || 'Something went wrong. Please try again.';
      if (/pickup time/i.test(data.error || '')) await refreshSlots();
      return;
    }

    state.order = {
      orderNumber: data.orderNumber,
      pickupLabel: $('in-time').selectedOptions[0].textContent,
    };
    show('screen-sending');
    resetSendingScreen();
    watchOrder(data.orderNumber);
  } catch (err) {
    $('submit-error').textContent = 'Could not reach the restaurant. Please try again.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Place order';
  }
});

/** Pull fresh slots after a rejection — the clock moved while they were filling the form. */
async function refreshSlots() {
  const res = await fetch('/api/config');
  const fresh = await res.json();
  state.config.slots = fresh.slots;
  state.config.isOpen = fresh.isOpen;
  state.config.status = fresh.status;
  renderTimeOptions();
}

/* ------------------------------------------------- printer confirmation */

function resetSendingScreen() {
  $('sending-wrap').classList.remove('failed');
  $('sending-title').textContent = 'Sending to the kitchen…';
  $('sending-sub').textContent =
    "We'll confirm as soon as the kitchen printer has your ticket.";
  $('sending-actions').innerHTML = '';
}

/**
 * Polls until the PRINTER confirms. This is the whole point of the product:
 * "confirmed" means paper physically came out, not that a server accepted a POST.
 */
function watchOrder(orderNumber) {
  let elapsed = 0;
  let failures = 0;

  const tick = async () => {
    try {
      const res = await fetch(`/api/order/${orderNumber}/status`);
      const data = await res.json();
      failures = 0;

      if (data.status === 'confirmed') return showConfirmed();
      if (data.status === 'failed') return showPrintFailure(data);
    } catch (err) {
      // Server unreachable. Back off rather than hammering, and never claim success.
      failures += 1;
      if (failures >= 5) {
        return showPrintFailure(null, 'We lost contact with the restaurant.');
      }
    }

    elapsed += 1;
    if (elapsed === 20) {
      $('sending-sub').textContent =
        'Still waiting on the kitchen printer. Hang tight — we will not confirm until it prints.';
    }
    setTimeout(tick, failures ? 1000 * (failures + 1) : 1000);
  };

  tick();
}

function showConfirmed() {
  const c = state.config;
  const t = totals();

  $('done-number').textContent = `#${state.order.orderNumber}`;
  $('done-title').textContent = `Ready at ${state.order.pickupLabel}`;

  $('done-recap').innerHTML =
    `<dt>Pick up from</dt><dd>${escapeHtml(c.name)}<br>` +
    `${escapeHtml(c.address.line1)}<br>${escapeHtml(c.address.city)}</dd>` +
    `<dt>Questions?</dt><dd>${escapeHtml(c.phone)}</dd>` +
    `<dt>Total</dt><dd>${money(t.totalCents)}</dd>`;

  show('screen-done');
}

function showPrintFailure(data, message) {
  const wrap = $('sending-wrap');
  wrap.classList.add('failed');
  $('sending-title').textContent = 'We could not reach the kitchen';
  $('sending-sub').textContent =
    (message || 'The kitchen printer reported a problem, so your order was not sent.') +
    ` Please call ${state.config.phone} to place it by phone.`;

  const detail = data && data.slips
    ? data.slips.map((s) => `${s.slip}: ${s.state}`).join(' · ')
    : '';

  $('sending-actions').innerHTML =
    `<p class="status-sub" style="font-size:13px;margin-top:14px">` +
    `Order #${escapeHtml(state.order.orderNumber)}${detail ? ' — ' + escapeHtml(detail) : ''}</p>`;
}

$('start-over').addEventListener('click', () => {
  state.cart = [];
  state.order = null;
  $('in-note').value = '';
  renderCart();
  show('screen-menu');
});
```

- [ ] **Step 2: Verify the happy path against the simulator**

Terminal 1: `npm run dev`
Terminal 2: `npm run fake-printer`

In the browser, add two items, go to checkout, enter `Sam` and `7045550148`, pick a time,
add a note, and place the order.

Expected:
- The sending screen appears with the ticket animation running.
- The simulator terminal walks poll → JOB READY → fetched → confirmed, twice.
- Only after the **second** confirmation does the screen flip to "Order confirmed" with
  the order number, pickup time, address, and total.

Time the gap. The screen must not advance early — if it flips before both `CONFIRM` lines
appear in the server terminal, `orderStatus` is being misread and the bug is critical.

- [ ] **Step 3: Verify the failure path**

Stop the simulator and restart it in fail mode:

```bash
npm run fake-printer -- --fail
```

Place another order.

Expected: the sending screen turns into "We could not reach the kitchen", the ticket
border goes red and stops animating, the copy names the restaurant's phone number, and the
screen **never** advances to confirmed.

- [ ] **Step 4: Verify the server-unreachable path**

Place an order, then immediately stop the dev server (Ctrl-C) while the sending screen is
polling.

Expected: after roughly five failed polls the screen shows "We lost contact with the
restaurant" — not a spinner forever, and not a false confirmation.

Restart the server afterwards.

- [ ] **Step 5: Verify phone validation**

On the checkout screen, type `704555` and press Place order.

Expected: the phone field turns red with "Please enter a 10-digit phone number." and no
request is sent. Typing `7045550148` formats live to `(704) 555-0148`.

- [ ] **Step 6: Commit**

```bash
git add public/app.js
git commit -m "$(cat <<'EOF'
feat: add checkout, submission, and printer-confirmed status

The sending screen advances only when the printer confirms both slips.
Failure, timeout, and server-unreachable all resolve to a visible state that
names the restaurant's phone number — never a false confirmation.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: Closed-hours behavior and the offline-printer warning

Two states a prospect will absolutely stumble into. Handling them gracefully is what
separates a demo from a prototype.

**Files:**
- Modify: `src/index.ts` (add printer freshness to `/api/config`)
- Modify: `public/app.js` (closed-state checkout block, printer warning)
- Modify: `public/index.html` (warning element on the checkout screen)

**Interfaces:**
- Consumes: `listPrinters()` from `src/queue.ts` (read-only; do not modify that file).
- Produces: `GET /api/config` gains `printerOnline: boolean`.

- [ ] **Step 1: Report printer freshness from `/api/config`**

In `src/index.ts`, add `listPrinters` to the existing import from `./queue`, then add this
field to the `/api/config` response object:

```ts
    /**
     * True when some printer has polled within the last 60s. The printer polls every
     * 5-30s, so a 60s window means "it is plugged in and talking to us right now".
     * Lets the UI warn BEFORE the customer commits, instead of hanging on the
     * sending screen afterwards.
     */
    printerOnline: listPrinters().some(
      (p) => Date.now() - p.lastPollAt.getTime() < 60_000,
    ),
```

- [ ] **Step 2: Add the warning element to the checkout screen**

In `public/index.html`, insert directly above the `<p id="submit-error">` line:

```html
  <p id="printer-warning" class="status-sub"
     style="display:none;color:#92400e;background:#fffbeb;border:1px solid #fde68a;
            border-radius:10px;padding:12px 14px;font-size:14px">
    The kitchen printer isn't responding right now. Your order may not go through.
  </p>
```

- [ ] **Step 3: Block checkout when closed and surface the printer warning**

In `public/app.js`, replace the `cart-cta` click handler from Task 6 with this version,
and add the `showCheckout` helper beneath it:

```js
$('cart-cta').addEventListener('click', () => {
  if (!state.config.isOpen) return;
  if ($('screen-cart').classList.contains('active')) showCheckout();
  else show('screen-cart');
});

/**
 * Re-read config on the way into checkout. Time has passed since page load: slots may
 * have expired, the restaurant may have closed, the printer may have gone quiet.
 * Better to find out here than on the sending screen.
 */
async function showCheckout() {
  await refreshSlots();

  if (!state.config.isOpen || state.config.slots.length === 0) {
    renderCart();                  // repaints the bar into its closed state
    show('screen-cart');
    return;
  }

  $('printer-warning').style.display = state.config.printerOnline ? 'none' : 'block';
  show('screen-checkout');
}
```

Then extend `refreshSlots` to carry the new field — replace its body's assignment block:

```js
  state.config.slots = fresh.slots;
  state.config.isOpen = fresh.isOpen;
  state.config.status = fresh.status;
  state.config.printerOnline = fresh.printerOnline;
```

- [ ] **Step 4: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Verify the closed state**

Temporarily comment out today's entry in `restaurant.config.ts`'s `hours` block, restart
the dev server, and reload the page.

Expected: the status pill is red and reads *Closed · Opens …* with the correct next day
and time; items can still be browsed and added; the cart bar shows the closed message and
its button is disabled; tapping it does nothing.

Restore the hours entry and restart.

- [ ] **Step 6: Verify the printer warning**

With no printer and no simulator running, wait 60 seconds, then walk to the checkout
screen.

Expected: the amber warning appears above the Place order button. Start
`npm run fake-printer`, go back to the cart and forward again — the warning is gone.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "$(cat <<'EOF'
feat: handle closed hours and an unresponsive printer

Checkout re-reads config on entry, so an expired slot or a printer that went
quiet surfaces before the customer commits rather than after.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: README, re-skin rehearsal, and hardware verification

The re-skin is the feature Sam actually uses before every pitch. It gets rehearsed, not
assumed.

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: everything above.
- Produces: nothing.

- [ ] **Step 1: Rewrite the README's opening and add a re-skin section**

Replace the first six lines of `README.md` with:

```markdown
# Canterro — demo ordering site + CloudPRNT printer harness

A customer ordering site that prints real tickets on a **Star TSP143IVUE** over
**Star CloudPRNT**. Built to demo for restaurant owners: place an order on the laptop,
watch the kitchen chit and receipt come out of the printer on the table.

Runs fully offline. No database, no auth, no payments. Restarting the server clears the
queue — that is expected.
```

Then insert this section immediately after the "Run it" section:

````markdown
## Re-skinning for a prospect

`restaurant.config.ts` is the only file you edit. Change it, restart, and the site **and
both printed slips** carry the prospect's identity.

```ts
export const RESTAURANT = {
  name: 'Their Restaurant',
  tagline: 'Their cuisine · Their city',
  phone: '(704) 555-0100',
  address: { line1: '...', city: 'Charlotte, NC 28204' },
  accent: '#7A1F2B',        // their brand color — recolors the entire site
  hours: { 2: [{ open: '17:00', close: '22:00' }] },   // 0 = Sunday; omit a day = closed
  taxRate: 0.0725,
  pickupLeadMinutes: 25,
  modifiers: ['gluten-free pasta', 'no cheese', 'nut allergy'],
  menu: [{ category: 'Paste', items: [{ id: 'cgh', name: '...', description: '...', priceCents: 2600 }] }],
};
```

**Rehearse it before the meeting.** Change the name and accent, restart, load the site,
and pull `/api/preview/receipt` — the prospect's name must appear in both places. Item
`id`s must be unique; everything else is free text.

The default identity, **Canterro**, is a fictional trattoria. Do not ship a demo carrying
a real restaurant's name attached to invented contact details.
````

- [ ] **Step 2: Update the stale bilingual sections**

The README still explains PNG rendering as a Chinese-font workaround. Replace the body of
the "Why PNG instead of text or ESC/POS" section with:

```markdown
Rendering server-side to PNG gives us full layout control: a hero pickup time, white-on-black
modifier bars for allergies, and item descriptions — none of which ESC/POS text gives you
without fighting the printer's onboard fonts. The printer just prints dots.

Slips render at **576 px wide**, the native printable width of an 80mm / 203dpi head.
Change `WIDTH` in `src/render/template.ts` for a 58mm printer (384 px).
```

Also delete the "Chinese prints as boxes" troubleshooting entry — it no longer applies.

- [ ] **Step 3: Document the test command**

In the "Test without a printer" section, add above the existing block:

```markdown
```bash
npm test          # unit tests for hours + pickup slot logic
npm run typecheck # must pass before every commit
```
```

- [ ] **Step 4: Run the full verification sweep**

```bash
npm run typecheck && npm test
```

Expected: both PASS.

- [ ] **Step 5: Rehearse the re-skin**

Edit `restaurant.config.ts`: change `name` to `Bellwether`, `accent` to `#1E4D3B`, and one
item's `name`. Restart the dev server.

Expected:
1. The site's wordmark reads **Bellwether** and every accent surface is green.
2. `open http://localhost:3000/api/preview/receipt` shows **Bellwether** in the header.
3. The renamed item appears on both the site and the receipt.

Revert to Canterro afterwards and confirm the revert took.

- [ ] **Step 6: Full end-to-end on real hardware**

Printer powered on and pointed at this machine. Place one complete order through the
browser — real name, real phone, a note, and a modifier.

Expected:
- The sending screen holds until both slips confirm.
- The kitchen chit shows the pickup time as the largest element, the phone under the name,
  an inverted bar for the modifier, and an inverted `NOTE:` bar.
- The receipt shows Canterro's name/address/phone, per-item pricing with descriptions,
  and the total.
- The browser reaches "Order confirmed" only after both `CONFIRM` lines appear in the
  terminal.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "$(cat <<'EOF'
docs: document the re-skin workflow and drop stale bilingual sections

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
EOF
)"
```

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
| --- | --- |
| Architecture / file structure | 1, 5, 6 |
| `restaurant.config.ts` shape | 1 |
| House brand (Canterro, fictional) | 1, 9 |
| `nameZh` → `description` | 1 |
| Fonts | 5 (system stack — see deviation below) |
| Screens 1–5 | 6, 7 |
| Hours + pickup slots + closed behavior | 2, 8 |
| Phone capture, validation, printed on both slips | 3, 4 |
| API changes | 3, 8 |
| Error handling (print failure, printer offline, unconfirmed, invalid input) | 7, 8 |
| Testing | 2, 6, 7, 8, 9 |
| Open risk: unverified 1-bit PNG | 4 Step 5 (blocking) |

**Deviation from the spec:** the spec calls for a self-hosted display serif in
`public/fonts/`. Task 5 uses a macOS system serif stack instead. Bundling a webfont means
downloading and committing binaries for a marginal gain on a demo that runs on one known
Mac. The tradeoff is documented in Task 5 and is reversible — it is one `@font-face` block
and a `--serif` change if the demo ever needs to run elsewhere.

**Type consistency:** `MenuItem` is `{ id, name, description, priceCents }` in Task 1 and
is read with those exact names in Tasks 1, 3, 4, and 6. `PickupSlot` is
`{ value, label }` in Task 2 and consumed with those names in Tasks 3 and 7. `Order` gains
`customerPhone` and `note` in Task 3 and is read with those names in Task 4.
`TYPE.itemZh` is renamed to `TYPE.itemDesc` in Task 1 Step 6 and used under that name in
Task 1 Step 5.
