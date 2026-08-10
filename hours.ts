/**
 * Service hours and pickup-slot generation — the single source of truth for whether the
 * restaurant is open and which pickup times are offerable right now.
 *
 * The merged redesign computed "is it open" and "what pickup times exist" independently
 * in the browser, purely for display — nothing enforced it. The server accepted any
 * non-empty pickupTime string at any hour. This module is imported by both the
 * `/api/availability` route (so the client renders real slots instead of computing its
 * own) and `POST /api/order` (so a stale or hand-crafted request can't queue a print job
 * for a closed kitchen). One computation, two consumers, nothing to drift out of sync.
 */

import { RESTAURANT } from '../restaurant.config';

const SLOT_MINUTES = 15;
const DAY_NAMES = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
];

/**
 * "17:30" -> 1050 minutes past midnight. Null for anything malformed.
 *
 * "24:00" (= 1440) is accepted as an explicit end-of-day marker. A venue that never
 * closes is `{ open: '00:00', close: '24:00' }`; writing "23:59" instead would leave a
 * one-minute dead zone before midnight where the restaurant reads as closed.
 */
function parseHHMM(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

/** Minutes in a day. A window closing at exactly this never closes. */
const DAY_MINUTES = 24 * 60;

/** How many slots to offer a 24-hour venue, which has no closing time to stop at. */
const ROLLING_SLOT_COUNT = 16; // 4 hours at 15-minute spacing

function minutesInto(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

/** `now`'s calendar date at a given minutes-past-midnight, for formatting. */
function atMinutes(now: Date, minutes: number): Date {
  const d = new Date(now);
  d.setHours(0, minutes, 0, 0);
  return d;
}

/**
 * Matches the client's existing `fmtClock` exactly (same locale, same options), so ticket
 * copy, the site's pill, and the pickup dropdown never disagree on format.
 */
/**
 * Pickup-slot label: always shows minutes ("6:00 PM"), matching the original client's
 * `pickupOptions()` formatting exactly, since this string is also what prints on the
 * kitchen chit and receipt as the pickup time — consistency there matters more than
 * dropping a redundant ":00".
 */
function formatSlotLabel(date: Date): string {
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/**
 * Status/pill label: drops ":00" so a whole hour reads "4 PM", matching the original
 * client's `fmtClock` (used for both the pill and the footer's weekly hours table).
 */
function formatClockLabel(date: Date): string {
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: date.getMinutes() === 0 ? undefined : '2-digit',
  });
}

function windowsFor(dayIdx: number) {
  return RESTAURANT.hours[dayIdx] ?? [];
}

/** A window spanning the whole day: the venue never closes. */
function isAllDay(w: { open: number; close: number }): boolean {
  return w.open === 0 && w.close >= DAY_MINUTES;
}

/** True when every configured day is a 24-hour window. */
export function isAlwaysOpen(): boolean {
  for (let d = 0; d < 7; d++) {
    const wins = windowsFor(d);
    if (wins.length !== 1) return false;
    const open = parseHHMM(wins[0].open);
    const close = parseHHMM(wins[0].close);
    if (open === null || close === null) return false;
    if (!isAllDay({ open, close })) return false;
  }
  return true;
}

/** The window covering `now` (start/end in minutes-past-midnight), or null if closed. */
function activeWindow(now: Date): { open: number; close: number } | null {
  const mins = minutesInto(now);
  for (const w of windowsFor(now.getDay())) {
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

/**
 * Bookable pickup times: every 15 minutes from `now + pickupLeadMinutes` (rounded up to
 * the next quarter hour) through closing. Empty when closed, or when the lead time alone
 * already runs past close. Returned as the same formatted strings the UI displays and
 * `pickupTime` carries end to end — there is no separate machine value vs. display label.
 */
export function pickupSlots(now: Date): string[] {
  const w = activeWindow(now);
  if (!w) return [];

  const lead = RESTAURANT.pickupLeadMinutes ?? 20;
  const earliest = minutesInto(now) + lead;
  const first = Math.ceil(earliest / SLOT_MINUTES) * SLOT_MINUTES;

  const slots: string[] = [];

  // A 24-hour venue has no closing time to stop at, so offer a rolling window that
  // wraps past midnight. Without this, ordering at 11:45 PM would round the lead time
  // past end-of-day and produce ZERO slots — the same "no pickup times available"
  // dead end that hours enforcement was built to prevent.
  // `atMinutes` delegates to Date#setHours, which normalises minute counts past 1440
  // into the following day, so the wrap needs no special date arithmetic here.
  if (isAllDay(w)) {
    for (let i = 0; i < ROLLING_SLOT_COUNT; i++) {
      slots.push(formatSlotLabel(atMinutes(now, first + i * SLOT_MINUTES)));
    }
    return slots;
  }

  for (let m = first; m <= w.close; m += SLOT_MINUTES) {
    slots.push(formatSlotLabel(atMinutes(now, m)));
  }
  return slots;
}

/**
 * Server-side gate for POST /api/order. The client is not trusted — a slot picked at
 * checkout can expire while the customer is filling out the form, and a hand-crafted
 * request must not be able to send a ticket to a closed kitchen.
 */
export function isValidPickupSlot(value: string, now: Date): boolean {
  return pickupSlots(now).includes(value);
}

/**
 * "Open until 11 PM" / "Opens today at 4 PM" / "Closed · Opens Tuesday at 5 PM" — ports
 * the copy the merged redesign's client-side `hoursStatus()` already showed, so the pill
 * text a prospect already saw and approved doesn't change, only where it's computed.
 */
export function describeStatus(now: Date): string {
  const mins = minutesInto(now);
  const today = windowsFor(now.getDay());

  // "Open until 12 AM" would be technically true but reads as closing-soon. A venue that
  // never closes should say so.
  const active = activeWindow(now);
  if (active && isAllDay(active)) return 'Open 24 hours';

  for (const w of today) {
    const open = parseHHMM(w.open);
    const close = parseHHMM(w.close);
    if (open === null || close === null) continue;
    if (mins >= open && mins < close) return `Open until ${formatClockLabel(atMinutes(now, close))}`;
  }

  const upcoming = today.find((w) => {
    const open = parseHHMM(w.open);
    return open !== null && open > mins;
  });
  if (upcoming) {
    const open = parseHHMM(upcoming.open)!;
    return `Opens today at ${formatClockLabel(atMinutes(now, open))}`;
  }

  for (let i = 1; i <= 7; i++) {
    const d = (now.getDay() + i) % 7;
    const wins = windowsFor(d);
    if (wins.length) {
      const open = parseHHMM(wins[0].open);
      if (open === null) continue;
      const day = i === 1 ? 'tomorrow' : DAY_NAMES[d];
      return `Closed · Opens ${day} at ${formatClockLabel(atMinutes(now, open))}`;
    }
  }

  return 'Closed';
}

/**
 * Whether a menu category can be ordered right now, and the window either way.
 *
 * Categories carry their own window independent of the restaurant's opening hours —
 * lunch specials at lunch, combos until close. Enforced on the server as well as shown
 * in the UI, so a stale browser tab can't slip a lunch price past the kitchen at 9pm.
 */
export function categoryAvailability(
  cat: { availableDuring?: { open: string; close: string; days?: number[] } },
  now: Date,
): { available: boolean; note: string | null } {
  const w = cat.availableDuring;
  if (!w) return { available: true, note: null };

  const open = parseHHMM(w.open);
  const close = parseHHMM(w.close);
  // A malformed window should not silently hide a whole section of the menu.
  if (open === null || close === null) return { available: true, note: null };

  // A window covering the whole day carries no information — "Available 12 AM–12 AM"
  // is worse than saying nothing. Treat it as no restriction at all.
  if (isAllDay({ open, close }) && !w.days) return { available: true, note: null };

  const dayOk = !w.days || w.days.includes(now.getDay());
  const mins = minutesInto(now);
  const timeOk = mins >= open && mins < close;

  const days = w.days ? w.days.map((d) => DAY_NAMES[d].slice(0, 3)).join(', ') + ' ' : '';
  const note =
    `Available ${days}${formatClockLabel(atMinutes(now, open))}` +
    `–${formatClockLabel(atMinutes(now, close))}`;

  return { available: dayOk && timeOk, note };
}
