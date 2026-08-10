/**
 * Renders an Order into PNG bitmaps at the printer's native width.
 *
 * Why PNG at all: rasterising server-side gives us full layout control — a hero pickup
 * time, white-on-black bars for allergies, and an italic-weight description under each
 * item. None of that survives ESC/POS text without fighting the printer's onboard fonts.
 * The printer just prints dots.
 *
 * SPEC: image/png is a CloudPRNT-supported content media type, so we advertise
 * ["image/png"] in the poll response and serve these bytes with Content-Type: image/png.
 */

import { createCanvas, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import { RESTAURANT as CONFIG } from '../../restaurant.config';
import path from 'node:path';
import type { Order, SlipKind } from '../types';
import { encode1BitPng } from './png1bit';
import {
  FONTS,
  MARGIN,
  restaurantHeader,
  SPACE,
  TAIL_FEED,
  THRESHOLD,
  TYPE,
  WIDTH,
} from './template';

// Bundled so CJK never depends on whatever fonts the host machine happens to have.
const FONT_DIR = path.join(__dirname, '..', '..', 'fonts');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'NotoSansSC-Regular.otf'), FONTS.regular);
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'NotoSansSC-Bold.otf'), FONTS.bold);

const CONTENT_W = WIDTH - MARGIN * 2;

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const clockTime = (d: Date) =>
  d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/**
 * A tiny top-down layout cursor. Every draw call returns nothing and just advances `y`,
 * so slip layouts read like a document instead of coordinate math.
 */
class Slip {
  y = MARGIN;
  constructor(private ctx: SKRSContext2D) {}

  private setFont(size: number, bold = false) {
    this.ctx.font = `${size}px ${bold ? FONTS.bold : FONTS.regular}`;
  }

  /** Word-wraps, and falls back to per-character wrapping for CJK runs (no spaces). */
  private wrap(text: string, maxWidth: number): string[] {
    const out: string[] = [];
    for (const paragraph of text.split('\n')) {
      const words = paragraph.split(' ');
      let line = '';
      const push = () => {
        if (line) out.push(line);
        line = '';
      };
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (this.ctx.measureText(candidate).width <= maxWidth) {
          line = candidate;
          continue;
        }
        push();
        if (this.ctx.measureText(word).width <= maxWidth) {
          line = word;
          continue;
        }
        // Single token too wide (long CJK run) — break by character.
        let chunk = '';
        for (const ch of word) {
          if (this.ctx.measureText(chunk + ch).width > maxWidth) {
            out.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      }
      push();
    }
    return out.length ? out : [''];
  }

  text(
    content: string,
    opts: { size?: number; bold?: boolean; align?: 'left' | 'center' | 'right' } = {},
  ) {
    const size = opts.size ?? TYPE.body;
    const align = opts.align ?? 'left';
    this.setFont(size, opts.bold);
    this.ctx.fillStyle = '#000';
    for (const line of this.wrap(content, CONTENT_W)) {
      const w = this.ctx.measureText(line).width;
      const x =
        align === 'center' ? MARGIN + (CONTENT_W - w) / 2 : align === 'right' ? WIDTH - MARGIN - w : MARGIN;
      this.ctx.fillText(line, x, this.y + size);
      this.y += size + SPACE.line;
    }
  }

  /** Label left, value right, on one baseline. Used for money rows. */
  row(label: string, value: string, opts: { size?: number; bold?: boolean } = {}) {
    const size = opts.size ?? TYPE.body;
    this.setFont(size, opts.bold);
    this.ctx.fillStyle = '#000';
    const vw = this.ctx.measureText(value).width;
    this.ctx.fillText(label, MARGIN, this.y + size);
    this.ctx.fillText(value, WIDTH - MARGIN - vw, this.y + size);
    this.y += size + SPACE.line;
  }

  /** White-on-black bar. This is how a modifier becomes impossible to miss. */
  inverted(content: string, size = TYPE.modifier) {
    this.setFont(size, true);
    const padX = 10;
    const padY = 7;
    for (const line of this.wrap(content, CONTENT_W - padX * 2)) {
      const h = size + padY * 2;
      this.ctx.fillStyle = '#000';
      this.ctx.fillRect(MARGIN, this.y, CONTENT_W, h);
      this.ctx.fillStyle = '#fff';
      this.ctx.fillText(line, MARGIN + padX, this.y + padY + size * 0.82);
      this.y += h + 4;
    }
    this.ctx.fillStyle = '#000';
  }

  rule(weight = 3) {
    this.y += SPACE.ruleGap;
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(MARGIN, this.y, CONTENT_W, weight);
    this.y += weight + SPACE.ruleGap;
  }

  dashed() {
    this.y += SPACE.ruleGap;
    this.ctx.fillStyle = '#000';
    for (let x = MARGIN; x < WIDTH - MARGIN; x += 12) {
      this.ctx.fillRect(x, this.y, 7, 2);
    }
    this.y += 2 + SPACE.ruleGap;
  }

  gap(px: number) {
    this.y += px;
  }
}

// ------------------------------------------------------------------ layouts

/**
 * SLIP 1 — kitchen chit. No prices anywhere; the kitchen doesn't need them and
 * they only add noise. Pickup time is the largest element on the slip.
 */
function layoutKitchen(s: Slip, order: Order) {
  s.text('KITCHEN', { size: TYPE.h1, bold: true, align: 'center' });
  s.rule(4);

  s.text('PICKUP', { size: TYPE.heroLabel, bold: true, align: 'center' });
  s.text(order.pickupTime, { size: TYPE.hero, bold: true, align: 'center' });
  s.gap(SPACE.afterHero);
  s.rule(4);

  s.text(`Order #${order.orderNumber}`, { size: TYPE.h2, bold: true });
  s.text(order.customerFirstName, { size: TYPE.h2, bold: true });
  // The kitchen needs a way to reach the customer about a substitution without going
  // through the front of house.
  s.text(order.customerPhone, { size: TYPE.body });
  s.text(`Received ${clockTime(order.receivedAt)}`, { size: TYPE.small });
  s.dashed();

  for (const line of order.lines) {
    s.text(`${line.qty}x  ${line.item.name}`, { size: TYPE.item, bold: true });
    if (line.item.nameZh) {
      s.text(`     ${line.item.nameZh}`, { size: TYPE.itemDesc, bold: true });
    }

    // NOTE: the item description is deliberately NOT printed here. The cook knows what
    // "Pappardelle al Cinghiale" is; "hand-cut pasta, slow-braised wild boar, pecorino"
    // is menu copy for the customer. It wrapped to two lines per item — roughly an inch
    // of paper per ticket, which is real print time on a thermal head. It stays on the
    // receipt, where the customer actually reads it.

    // Combo components are what the cook actually plates, so they read as normal
    // instructions rather than exceptions.
    for (const c of line.choices) {
      s.text(`     > ${c.name}`, { size: TYPE.itemDesc, bold: true });
    }

    // Removals get the loudest treatment on the slip. Everything else on this ticket
    // being wrong costs a remake; a missed "no peanuts" can put someone in hospital.
    for (const r of line.removed) {
      s.inverted(`** NO ${r.toUpperCase()} **`);
    }

    // Additions are inverted too — an add-on silently dropped is a customer who paid
    // for something they didn't get.
    for (const a of line.added) {
      s.inverted(`** ADD ${a.name.toUpperCase()} **`);
    }

    for (const mod of line.modifiers) {
      s.inverted(`** ${mod.toUpperCase()} **`);
    }
    s.gap(SPACE.itemGap);
  }

  s.dashed();
  const count = order.lines.reduce((n, l) => n + l.qty, 0);
  s.text(`${count} item${count === 1 ? '' : 's'} total`, { size: TYPE.body, bold: true, align: 'center' });
}

/** SLIP 2 — customer receipt. Full pricing, restaurant details. */
function layoutReceipt(s: Slip, order: Order) {
  // Read per render, not at import — /setup can change this between orders.
  const R = restaurantHeader();
  s.text(R.name, { size: TYPE.h1, bold: true, align: 'center' });
  s.text(R.addressLine, { size: TYPE.small, align: 'center' });
  s.text(R.phone, { size: TYPE.small, align: 'center' });
  s.rule(3);

  s.text(`Order #${order.orderNumber}`, { size: TYPE.h2, bold: true });
  s.text(`${order.customerFirstName}  ·  ${order.customerPhone}`, { size: TYPE.body });
  s.text(`Pickup ${order.pickupTime}`, { size: TYPE.body, bold: true });
  s.text(order.receivedAt.toLocaleString('en-US'), { size: TYPE.small });
  s.dashed();

  for (const line of order.lines) {
    s.row(`${line.qty}x ${line.item.name}`, money(line.item.priceCents * line.qty), {
      size: TYPE.body,
      bold: true,
    });
    if (line.item.nameZh) {
      s.text(`   ${line.item.nameZh}`, { size: TYPE.small });
    }
    s.text(`   ${line.item.description}`, { size: TYPE.small });

    // Combo components that carry an upcharge must show it, or the line total won't
    // reconcile against the base price printed above and the customer is left doing
    // arithmetic that doesn't work.
    for (const c of line.choices) {
      if (c.priceCents) {
        s.row(`   > ${c.name}`, money(c.priceCents * line.qty), { size: TYPE.small });
      } else {
        s.text(`   > ${c.name}`, { size: TYPE.small });
      }
    }
    for (const r of line.removed) {
      s.text(`   - no ${r}`, { size: TYPE.small });
    }
    // Paid extras show their price, so the total reconciles line by line — a customer
    // checking the maths should never find an unexplained amount.
    for (const a of line.added) {
      s.row(`   + ${a.name}`, money(a.priceCents * line.qty), { size: TYPE.small });
    }
    for (const mod of line.modifiers) {
      s.text(`   + ${mod}`, { size: TYPE.small });
    }
    s.gap(SPACE.line);
  }

  s.dashed();
  s.row('Subtotal', money(order.subtotalCents), { size: TYPE.body });
  s.row('Tax', money(order.taxCents), { size: TYPE.body });
  s.gap(4);
  s.row('TOTAL', money(order.totalCents), { size: TYPE.h2, bold: true });
  s.gap(SPACE.afterBlock);
  // No payments in this harness — never print a fabricated card charge.
  s.text('Pay at pickup', { size: TYPE.small });
  s.dashed();
  s.text('Thank you — see you soon!', { size: TYPE.body, bold: true, align: 'center' });
}

// ------------------------------------------------------------------ raster

function renderSlip(order: Order, kind: SlipKind): Buffer {
  const layout = kind === 'kitchen' ? layoutKitchen : layoutReceipt;

  // Pass 1: lay out on a throwaway tall canvas purely to measure the real height.
  const probe = createCanvas(WIDTH, 4000);
  const probeSlip = new Slip(probe.getContext('2d'));
  layout(probeSlip, order);
  const height = Math.ceil(probeSlip.y + TAIL_FEED);

  // Pass 2: render for real at the exact height.
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, WIDTH, height);
  layout(new Slip(ctx), order);

  // Thermal heads are 1-bit: a dot is burned or it isn't. We threshold and emit a
  // 1-bit grayscale PNG rather than canvas's 8-bit RGBA — see png1bit.ts for why
  // (a TSP100IV rejects the RGBA form with "511 Media Decoding Error").
  const { data } = ctx.getImageData(0, 0, WIDTH, height);
  return encode1BitPng(data, WIDTH, height, THRESHOLD);
}

export interface RenderedSlip {
  slip: SlipKind;
  png: Buffer;
}

/**
 * Produces the two slips for an order.
 *
 * SPEC: The original plan was "two slips in one job separated by a cut". That is not
 * expressible on the PNG path — an image/png job carries pixels only, with no room for
 * an embedded cut command, and CloudPRNT cuts at end-of-job. So each slip is its own
 * job: the printer cuts natively after each one, and we get a separate print
 * confirmation per slip. The order is only "confirmed" once BOTH slips confirm.
 * (Embedding a mid-job cut would mean switching to application/vnd.star.starprnt,
 * which drops us back into command-level formatting for no real benefit here.)
 */
export function renderTicket(order: Order): RenderedSlip[] {
  // Driven by restaurant.config.ts. The slips print sequentially — the printer holds one
  // job at a time — so dropping the receipt roughly halves time-to-confirmed.
  const wanted = CONFIG.slips?.length ? CONFIG.slips : (['kitchen', 'receipt'] as SlipKind[]);
  return wanted.map((slip) => ({ slip, png: renderSlip(order, slip) }));
}
