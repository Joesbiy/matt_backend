/**
 * Adapter over restaurant.config.ts. Nothing in src/ reads the config directly except
 * this file and render/template.ts, so the config's shape stays swappable.
 */

import { RESTAURANT } from '../restaurant.config';
import { getIdentity } from './identity';
import type { MenuItem } from './types';

export interface MenuCategory {
  category: string;
  items: MenuItem[];
  /** Optional per-category service window — lunch specials, combos. */
  availableDuring?: { open: string; close: string; days?: number[] };
}

export const MENU_CATEGORIES: MenuCategory[] = RESTAURANT.menu;

/** Flattened, for lookups and for the preview slip. */
export const MENU: MenuItem[] = MENU_CATEGORIES.flatMap((c) => c.items);

export const MODIFIER_OPTIONS: string[] = RESTAURANT.modifiers;

export const TAX_RATE: number = RESTAURANT.taxRate;

/**
 * Identity block served to the frontend. The site renders 100% of its branding from
 * this — no restaurant strings live in the HTML.
 *
 * A FUNCTION, not a constant, so a /setup override is reflected on the next request
 * rather than requiring a restart. Hours and lead time stay config-only.
 */
export function restaurantInfo() {
  const id = getIdentity();
  return {
    name: id.name,
    tagline: id.tagline,
    phone: id.phone,
    address: id.address,
    accent: id.accent,
    hours: RESTAURANT.hours,
    pickupLeadMinutes: RESTAURANT.pickupLeadMinutes,
  };
}

export function findItem(id: string): MenuItem | undefined {
  return MENU.find((m) => m.id === id);
}
