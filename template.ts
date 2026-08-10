/**
 * TICKET TEMPLATE — tweak everything here. No print logic in this file.
 *
 * Sizes are in pixels at the printer's native resolution.
 * SPEC: TSP143IV is an 80mm / 203dpi head with a 576-dot printable width.
 * If you swap to a 58mm printer, change WIDTH to 384 and the rest reflows.
 */

import { getIdentity } from '../identity';

export const WIDTH = 576;

/** Thermal paper is unforgiving — keep a real margin or edge text gets clipped. */
export const MARGIN = 20;

/**
 * The header block printed on the receipt.
 *
 * A FUNCTION, not a constant: `/setup` can change the restaurant's identity at runtime,
 * and a module-level constant would freeze whatever was in the config at import time —
 * so the site would say the prospect's name while the ticket still said Canterro.
 */
export function restaurantHeader() {
  const id = getIdentity();
  return {
    name: id.name,
    addressLine: `${id.address.line1}, ${id.address.city}`,
    phone: id.phone,
  };
}

/**
 * Type scale. Thermal output has no anti-alias forgiveness at small sizes —
 * nothing below ~20px stays legible after the threshold pass.
 */
export const TYPE = {
  hero: 76,      // pickup time — the single largest thing on the kitchen chit
  heroLabel: 26,
  h1: 40,        // slip titles
  h2: 32,        // order number
  item: 36,      // English item name — must be readable at arm's length
  itemDesc: 26,  // item description — supporting text under the name
  modifier: 30,  // modifiers — loud
  body: 24,
  small: 21,
};

export const SPACE = {
  afterHero: 14,
  afterBlock: 12,
  line: 6,
  itemGap: 14,
  ruleGap: 10,
};

/**
 * Feed past the cut bar. Without trailing whitespace the last line ends up
 * inside the cut and you lose it.
 */
export const TAIL_FEED = 70;

export const FONTS = {
  regular: 'NotoSC',
  bold: 'NotoSCBold',
};

/** Pixels darker than this become pure black; everything else pure white. */
export const THRESHOLD = 176;
