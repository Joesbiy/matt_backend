/**
 * The restaurant's identity, and the live override layer on top of it.
 *
 * `restaurant.config.ts` is the baseline. `/setup` writes overrides here so a prospect
 * can watch their own restaurant's name appear on the site AND on the ticket coming out
 * of the printer, without a code edit or a restart. That moment is the pitch.
 *
 * Overrides are IN MEMORY ONLY and deliberately not persisted. A restart reverts to the
 * config, which is the behaviour you want: the next prospect must never open the demo and
 * find the last prospect's restaurant name on it.
 *
 * Everything that renders identity — the site, the kitchen chit, the receipt — reads
 * through `getIdentity()`. Nothing caches it at module scope, or an override would not
 * take effect until the process restarted, which is the whole point of this file.
 */

import { RESTAURANT } from '../restaurant.config';
import { log } from './log';

export interface Identity {
  name: string;
  tagline: string;
  phone: string;
  address: { line1: string; city: string };
  /** Hex colour. Drives the entire site palette via a CSS custom property. */
  accent: string;
}

/** What `/setup` may change. Menu, hours, and tax stay config-only. */
export type IdentityPatch = Partial<{
  name: string;
  tagline: string;
  phone: string;
  addressLine1: string;
  addressCity: string;
  accent: string;
}>;

const BASE: Identity = {
  name: RESTAURANT.name,
  tagline: RESTAURANT.tagline,
  phone: RESTAURANT.phone,
  address: { line1: RESTAURANT.address.line1, city: RESTAURANT.address.city },
  accent: RESTAURANT.accent,
};

let overrides: Partial<Identity> = {};

/** When the current overrides were last applied. Null when running on the config. */
let overriddenAt: number | null = null;

/**
 * How long a re-skin lasts before reverting on its own.
 *
 * A demo left as the last prospect's restaurant is a small embarrassment waiting to
 * happen — a collaborator opens the link an hour later and finds someone else's name on
 * it. Expiring means forgetting to hit Reset costs nothing. Set SETUP_TTL_MINUTES to 0
 * to disable.
 */
const TTL_MINUTES = Number(process.env.SETUP_TTL_MINUTES ?? 120);
const TTL_MS = Number.isFinite(TTL_MINUTES) && TTL_MINUTES > 0 ? TTL_MINUTES * 60_000 : 0;

/**
 * Expire on read rather than on a timer.
 *
 * A timer would keep firing on an idle free-tier instance and would not survive the
 * process sleeping and waking. Checking when someone actually asks for the identity is
 * both simpler and correct in those cases — the first request after the window closes
 * sees the default.
 */
function expireIfStale(): void {
  if (overriddenAt === null || TTL_MS === 0) return;
  if (Date.now() - overriddenAt < TTL_MS) return;
  overrides = {};
  overriddenAt = null;
  log.info(`Identity override expired after ${TTL_MINUTES}m — back to "${BASE.name}"`);
}

/** The effective identity: config with any live overrides applied. */
export function getIdentity(): Identity {
  expireIfStale();
  return {
    ...BASE,
    ...overrides,
    // Spread the address explicitly — a shallow spread would replace the whole object
    // and drop `city` when only `line1` was overridden.
    address: { ...BASE.address, ...(overrides.address ?? {}) },
  };
}

export function isOverridden(): boolean {
  expireIfStale();
  return Object.keys(overrides).length > 0;
}

/** Milliseconds until the current override reverts. Null when nothing will expire. */
export function overrideExpiresInMs(): number | null {
  expireIfStale();
  if (overriddenAt === null || TTL_MS === 0) return null;
  return Math.max(0, overriddenAt + TTL_MS - Date.now());
}

export const overrideTtlMinutes = TTL_MINUTES;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Trim, cap length, and drop empties so a blank field means "leave it alone". */
function clean(value: string | undefined, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().slice(0, max);
  return v.length ? v : undefined;
}

/**
 * Apply a patch. Returns the new effective identity, plus anything rejected so `/setup`
 * can say why rather than silently ignoring a field.
 */
export function applyPatch(patch: IdentityPatch): { identity: Identity; rejected: string[] } {
  const rejected: string[] = [];
  const next: Partial<Identity> = { ...overrides };

  const name = clean(patch.name, 40);
  if (name) next.name = name;

  const tagline = clean(patch.tagline, 60);
  if (tagline) next.tagline = tagline;

  const phone = clean(patch.phone, 24);
  if (phone) next.phone = phone;

  const line1 = clean(patch.addressLine1, 60);
  const city = clean(patch.addressCity, 60);
  if (line1 || city) {
    const current = getIdentity().address;
    next.address = { line1: line1 ?? current.line1, city: city ?? current.city };
  }

  const accent = clean(patch.accent, 7);
  if (accent) {
    // The accent is injected straight into a CSS custom property and into the favicon
    // SVG. Anything but a plain hex colour could break the page or smuggle markup in,
    // so reject rather than sanitise.
    if (HEX.test(accent)) next.accent = accent;
    else rejected.push('accent must be a hex colour like #7A1F2B');
  }

  overrides = next;
  // Sliding window: every apply restarts the clock, so a long meeting can't expire
  // out from under a demo that's still being adjusted.
  overriddenAt = Date.now();
  const identity = getIdentity();
  log.info(`Identity updated via /setup -> "${identity.name}" (${identity.accent})`);
  return { identity, rejected };
}

/** Back to whatever `restaurant.config.ts` says. */
export function resetIdentity(): Identity {
  overrides = {};
  overriddenAt = null;
  log.info(`Identity reset to config default -> "${BASE.name}"`);
  return getIdentity();
}
