/**
 * Shared shapes for the harness. Deliberately small — this is a test rig, not a domain model.
 */

export interface MenuItem {
  id: string;
  name: string;
  /** Optional Chinese name for bilingual restaurants. Shown on the site and both slips. */
  nameZh?: string;
  /** One line in the restaurant's own voice. Printed under the name on both slips. */
  description: string;
  priceCents: number;
  /** Ingredients that may be left out, free. See restaurant.config.ts. */
  removable?: string[];
  /** Paid extras. */
  addOns?: { name: string; priceCents?: number }[];
  /** Present = combo; every group must be resolved before ordering. */
  choices?: { group: string; options: { name: string; priceCents?: number }[] }[];
}

/** A resolved combo component, or a paid add-on, as ordered. */
export interface OrderOption {
  /** Only set for combo components — which question this answers. */
  group?: string;
  name: string;
  priceCents: number;
}

export interface OrderLine {
  item: MenuItem;
  qty: number;
  /**
   * Ingredients the customer asked to leave out. These get the LOUD inverted treatment
   * on the kitchen chit — a missed removal means an allergic reaction or a remade dish.
   */
  removed: string[];
  /** Paid extras, already priced into the line. */
  added: OrderOption[];
  /** Resolved combo components. Empty for a normal à la carte item. */
  choices: OrderOption[];
  /** Free-text modifiers, e.g. ["extra spicy"]. Printed LOUD on the kitchen chit. */
  modifiers: string[];
}

export interface Order {
  orderNumber: string;
  customerFirstName: string;
  /** Formatted "(704) 555-0100". Prints on both slips so the kitchen can call. */
  customerPhone: string;
  /** Human-readable pickup time, e.g. "6:45 PM". Biggest element on the kitchen chit. */
  pickupTime: string;
  receivedAt: Date;
  lines: OrderLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

export type JobState = 'queued' | 'fetched' | 'printed' | 'failed';

export type SlipKind = 'kitchen' | 'receipt';

export interface PrintJob {
  /** Doubles as the CloudPRNT `jobToken`. */
  id: string;
  /** Groups the two slips belonging to one order. */
  orderNumber: string;
  slip: SlipKind;
  /** Normalised MAC this job is for, or null = any printer may take it. */
  targetMac: string | null;
  mediaType: 'image/png';
  data: Buffer;
  state: JobState;
  createdAt: Date;
  fetchedAt: Date | null;
  printedAt: Date | null;
  /** The `code` the printer sent on the confirm step, e.g. "200 OK". */
  confirmCode: string | null;
  lastError: string | null;
  /** Set once we've logged the "unconfirmed too long" warning, so we only nag once. */
  escalated: boolean;
}

export interface PrinterRecord {
  mac: string;
  lastPollAt: Date;
  lastStatusCode: string | null;
  printingInProgress: boolean;
  pollCount: number;
}
