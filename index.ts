/**
 * JSM printer test harness.
 * Single service: CloudPRNT endpoint + ticket renderer + a toy ordering page.
 */

import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { cloudprnt } from './cloudprnt';
import {
  categoryAvailability,
  describeStatus,
  isOpenAt,
  isValidPickupSlot,
  pickupSlots,
} from './hours';
import { formatPhone, isValidPhone } from './format';
import {
  applyPatch,
  getIdentity,
  isOverridden,
  overrideExpiresInMs,
  overrideTtlMinutes,
  resetIdentity,
  type IdentityPatch,
} from './identity';
import { log } from './log';
import {
  findItem,
  MENU,
  MENU_CATEGORIES,
  MODIFIER_OPTIONS,
  restaurantInfo,
  TAX_RATE,
} from './menu';
import {
  allowlistSummary,
  enqueue,
  isPrinterOnline,
  listJobs,
  listOrders,
  listPrinters,
  normaliseMac,
  orderStatus,
  reprintOrder,
  sweepUnconfirmed,
} from './queue';
import { renderTicket } from './render/renderTicket';
import { basicAuth, forceHttps, rateLimit, securityHeaders } from './security';
import type { Order, OrderLine } from './types';

const app = express();
const PORT = Number(process.env.PORT ?? 3000);

// Render/Fly/etc terminate TLS and forward the real client IP in X-Forwarded-For.
// Without this, req.ip is the proxy's address and the rate limiter would treat every
// visitor on the internet as one bucket.
app.set('trust proxy', 1);

/**
 * The printer POSTs JSON, but some Star firmware sends it with a vague or missing
 * Content-Type. `type: () => true` makes the JSON parser accept the body regardless,
 * which avoids a silent empty-body failure that is miserable to debug.
 */
app.use(express.json({ type: () => true, limit: '1mb' }));

app.use(forceHttps);
app.use(securityHeaders);

/**
 * Health check for the host's uptime probe. Deliberately mounted ABOVE every auth
 * guard: behind Basic auth it would answer 401, the platform would read that as an
 * unhealthy service, and the deploy would never go live. Returns nothing but "ok" —
 * no version, no state, nothing worth reading.
 */
app.get('/healthz', (_req, res) => res.type('text/plain').send('ok'));

// ---------------------------------------------------------------- CloudPRNT
/**
 * The printer's realm. Guarded separately from the site: a printer cannot fill in a
 * login form, so it sends a Basic header set in its own web config — and those
 * credentials are visible to anyone on the restaurant's LAN, which is exactly why they
 * must not also unlock /api/debug or the ordering page.
 */
app.use(
  '/cloudprnt',
  basicAuth('printer', process.env.PRINTER_USER ?? 'printer', process.env.PRINTER_PASSWORD ?? ''),
  cloudprnt,
);

// ---------------------------------------------------------------- site auth
/**
 * Everything below is the human-facing site. On a public deploy SITE_PASSWORD gates it
 * all — including /debug, which would otherwise hand a stranger the printer's MAC and a
 * live view of the queue. Unset locally, so `npm run dev` is unaffected.
 */
const siteAuth = basicAuth(
  'Canterro demo',
  process.env.SITE_USER ?? 'demo',
  process.env.SITE_PASSWORD ?? '',
);
app.use(siteAuth);

// ---------------------------------------------------------------- ordering page
app.use(express.static(path.join(__dirname, '..', 'public')));

/**
 * Everything the frontend needs in one call: restaurant identity + the menu grouped
 * by category. Editing restaurant.config.ts and restarting fully re-skins the site.
 */
app.get('/api/menu', (_req, res) => {
  const now = new Date();
  res.json({
    restaurant: restaurantInfo(),
    // Each category carries its live orderable state, computed here rather than in the
    // browser so the greyed-out sections and POST /api/order agree on what's available.
    menu: MENU_CATEGORIES.map((c) => {
      const { available, note } = categoryAvailability(c, now);
      return { ...c, available, availabilityNote: note };
    }),
    modifiers: MODIFIER_OPTIONS,
    taxRate: TAX_RATE,
  });
});

/**
 * Live availability: whether we're open right now, the pill copy, and the exact pickup
 * times a customer may currently choose. The client renders these rather than computing
 * its own, so the UI and the POST /api/order validation below can never disagree about
 * what's bookable.
 */
app.get('/api/availability', (_req, res) => {
  const now = new Date();
  res.json({
    isOpen: isOpenAt(now),
    statusText: describeStatus(now),
    slots: pickupSlots(now),
    // Lets checkout warn BEFORE the customer commits, rather than stranding them on
    // "Sending to kitchen..." with no explanation when nothing is listening.
    printerOnline: isPrinterOnline(),
  });
});

// ---------------------------------------------------------------- live re-skin
/**
 * `/setup` lets a prospect watch their own restaurant's name appear on the site AND on
 * the ticket coming out of the printer, in about thirty seconds, without a code edit or
 * a restart. That moment is the pitch.
 *
 * Unlisted rather than authenticated: on an open deploy anyone with this URL could
 * rename the restaurant, but the blast radius is cosmetic and a restart resets it. Worth
 * knowing rather than worth a login.
 */
app.get('/api/setup', (_req, res) => {
  res.json({
    identity: getIdentity(),
    overridden: isOverridden(),
    expiresInMs: overrideExpiresInMs(),
    ttlMinutes: overrideTtlMinutes,
  });
});

app.post('/api/setup', (req, res) => {
  const { identity, rejected } = applyPatch((req.body ?? {}) as IdentityPatch);
  if (rejected.length) return res.status(400).json({ error: rejected.join('; '), identity });
  res.json({
    identity,
    overridden: isOverridden(),
    expiresInMs: overrideExpiresInMs(),
    ttlMinutes: overrideTtlMinutes,
  });
});

app.post('/api/setup/reset', (_req, res) => {
  res.json({ identity: resetIdentity(), overridden: false, expiresInMs: null });
});

let orderSeq = 100;

/**
 * Every accepted order burns real paper in a real kitchen, so these caps are about the
 * physical printer, not server load.
 *
 * Two windows, because they stop different things. The per-minute cap stops a runaway
 * loop or someone leaning on the button — the case that empties a roll in seconds. The
 * hourly cap stops slow, patient spam that would sail under a per-minute limit all day.
 * A real customer ordering dinner trips neither.
 */
const orderBurstLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.ORDER_RATE_LIMIT_PER_MIN ?? 4),
  message: 'That\'s a lot of orders at once. Give it a minute and try again.',
});

const orderHourlyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.ORDER_RATE_LIMIT_PER_HOUR ?? 40),
  message: 'Too many orders from this device today. Please try again later.',
});

// ---------------------------------------------------------------- kitchen view
/**
 * What the restaurant's own staff would look at. Every owner asks "what does my kitchen
 * actually do with this?" and the only previous answer was /debug, a developer view.
 */
app.get('/api/kitchen', (_req, res) => {
  res.json({
    orders: listOrders(25).map(({ order, slips, reprints }) => ({
      orderNumber: order.orderNumber,
      customerFirstName: order.customerFirstName,
      pickupTime: order.pickupTime,
      receivedAt: order.receivedAt.toISOString(),
      totalCents: order.totalCents,
      lines: order.lines.map((l) => ({
        qty: l.qty,
        name: l.item.name,
        removed: l.removed,
        added: l.added.map((a) => a.name),
        choices: l.choices.map((c) => c.name),
        modifiers: l.modifiers,
      })),
      slips,
      reprints,
    })),
    printerOnline: isPrinterOnline(),
  });
});

/**
 * Reprint. Rate-limited with the same buckets as ordering, because a reprint burns just
 * as much paper as an order does.
 */
app.post(
  '/api/kitchen/reprint/:orderNumber',
  orderBurstLimiter,
  orderHourlyLimiter,
  (req, res) => {
    const result = reprintOrder(req.params.orderNumber);
    if (!result) return res.status(404).json({ error: 'No such order in the queue.' });
    res.json({ orderNumber: req.params.orderNumber, slips: result.jobs.map((j) => j.slip) });
  },
);


app.post('/api/order', orderBurstLimiter, orderHourlyLimiter, async (req, res) => {
  try {
    const body = req.body as {
      firstName?: string;
      phone?: string;
      pickupTime?: string;
      lines?: {
        id: string;
        qty: number;
        modifiers?: string[];
        removed?: string[];
        added?: { name: string }[];
        choices?: { group: string; name: string }[];
      }[];
    };

    const firstName = (body.firstName ?? '').trim();
    const phone = (body.phone ?? '').trim();
    const pickupTime = (body.pickupTime ?? '').trim();
    if (!firstName) return res.status(400).json({ error: 'firstName required' });
    // Validated server-side too: the client formats as you type, but a hand-crafted
    // request must not put arbitrary text on a kitchen ticket.
    if (!isValidPhone(phone)) {
      return res.status(400).json({ error: 'Please enter a 10-digit phone number.' });
    }
    if (!pickupTime) return res.status(400).json({ error: 'pickupTime required' });
    if (!body.lines?.length) return res.status(400).json({ error: 'cart is empty' });

    // The client is not trusted: a slot picked at checkout can expire while the customer
    // fills out the form, and a hand-crafted request must not reach a closed kitchen.
    if (!isValidPickupSlot(pickupTime, new Date())) {
      return res.status(400).json({
        error: 'That pickup time is no longer available. Please pick another.',
      });
    }

    const now = new Date();
    const lines: OrderLine[] = [];

    for (const l of body.lines) {
      const item = findItem(l.id);
      if (!item) return res.status(400).json({ error: `unknown item ${l.id}` });

      // A category outside its window must not be orderable, no matter what a stale tab
      // submits — otherwise a 9pm request buys a lunch-special price.
      const cat = MENU_CATEGORIES.find((c) => c.items.some((i) => i.id === item.id));
      if (cat) {
        const { available, note } = categoryAvailability(cat, now);
        if (!available) {
          return res.status(400).json({
            error: `${item.name} isn't available right now. ${note ?? ''}`.trim(),
          });
        }
      }

      const qty = Math.max(1, Math.min(20, Number(l.qty) || 1));

      // Only ingredients the item actually declares removable are accepted. Free-text
      // here would print arbitrary attacker-chosen lines on a kitchen ticket.
      const removable = new Set(item.removable ?? []);
      const removed = (l.removed ?? []).filter((r) => removable.has(r)).slice(0, 8);

      // Prices come from the config, never from the request — the client sends only
      // which add-on was picked, so a tampered body can't discount the order.
      const addOnByName = new Map((item.addOns ?? []).map((a) => [a.name, a]));
      const added = (l.added ?? [])
        .map((a) => addOnByName.get(a.name))
        .filter((a): a is NonNullable<typeof a> => !!a)
        .slice(0, 8)
        .map((a) => ({ name: a.name, priceCents: a.priceCents ?? 0 }));

      // Every combo group must resolve to one of its own options. A combo missing a
      // component would reach the kitchen as an unfillable ticket.
      const choices: OrderLine['choices'] = [];
      for (const group of item.choices ?? []) {
        const sent = (l.choices ?? []).find((c) => c.group === group.group);
        const picked = group.options.find((o) => o.name === sent?.name);
        if (!picked) {
          return res.status(400).json({
            error: `Please choose an option for "${group.group}" on ${item.name}.`,
          });
        }
        choices.push({
          group: group.group,
          name: picked.name,
          priceCents: picked.priceCents ?? 0,
        });
      }

      lines.push({
        item,
        qty,
        removed,
        added,
        choices,
        modifiers: (l.modifiers ?? []).filter(Boolean).slice(0, 4),
      });
    }

    /** Unit price = base + paid add-ons + any combo upcharges. Removals are free. */
    const unitCents = (l: OrderLine) =>
      l.item.priceCents +
      l.added.reduce((n, a) => n + a.priceCents, 0) +
      l.choices.reduce((n, c) => n + c.priceCents, 0);

    const subtotalCents = lines.reduce((n, l) => n + unitCents(l) * l.qty, 0);
    const taxCents = Math.round(subtotalCents * TAX_RATE);

    const order: Order = {
      orderNumber: String(++orderSeq),
      customerFirstName: firstName.slice(0, 24),
      customerPhone: formatPhone(phone),
      pickupTime,
      receivedAt: new Date(),
      lines,
      subtotalCents,
      taxCents,
      totalCents: subtotalCents + taxCents,
    };

    const targetMac = normaliseMac(process.env.PRINTER_MAC?.split(',')[0] ?? null);

    const t0 = Date.now();
    const slips = renderTicket(order);
    log.info(`Rendered order ${order.orderNumber} -> ${slips.length} PNG slips in ${Date.now() - t0}ms`);

    for (const s of slips) {
      enqueue(order, s.slip, s.png, targetMac);
    }

    res.json({ orderNumber: order.orderNumber, status: 'pending' });
  } catch (err) {
    // Log the detail for us; return something generic. Raw exception text can carry
    // file paths and internals, and it renders straight into the customer's UI.
    log.error(`Order failed: ${(err as Error).message}`);
    res.status(500).json({ error: 'Something went wrong placing the order. Please try again.' });
  }
});

/** The ordering page polls this and only shows "confirmed" when the printer said so. */
app.get('/api/order/:orderNumber/status', (req, res) => {
  res.json(orderStatus(req.params.orderNumber));
});

// ---------------------------------------------------------------- debug

app.get('/api/debug', (_req, res) => {
  res.json({
    now: new Date().toISOString(),
    allowlist: allowlistSummary(),
    printers: listPrinters().map((p) => ({
      ...p,
      lastPollAt: p.lastPollAt.toISOString(),
      secondsSincePoll: Math.round((Date.now() - p.lastPollAt.getTime()) / 1000),
    })),
    jobs: listJobs().map((j) => ({
      token: j.id,
      orderNumber: j.orderNumber,
      slip: j.slip,
      state: j.state,
      bytes: j.data.length,
      targetMac: j.targetMac,
      createdAt: j.createdAt.toISOString(),
      fetchedAt: j.fetchedAt?.toISOString() ?? null,
      printedAt: j.printedAt?.toISOString() ?? null,
      confirmCode: j.confirmCode,
      lastError: j.lastError,
    })),
  });
});

app.get('/kitchen', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'kitchen.html'));
});

app.get('/setup', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'setup.html'));
});

app.get('/debug', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'debug.html'));
});

/** Handy for eyeballing a rendered slip in the browser without a printer. */
app.get('/api/preview/:slip', (req, res) => {
  const slip = req.params.slip === 'receipt' ? 'receipt' : 'kitchen';
  const demo: Order = {
    orderNumber: 'DEMO',
    customerFirstName: 'Sam',
    customerPhone: '(704) 555-0148',
    pickupTime: '6:45 PM',
    receivedAt: new Date(),
    // Referenced by id, never by array index: adding a category to the config shifts
    // every index and silently reassigns these lines to the wrong dishes (which is
    // exactly what happened when the lunch and combo sections were added).
    lines: [
      {
        item: findItem('cgh')!,
        qty: 2,
        removed: ['pecorino', 'chili flakes'],
        added: [{ name: 'extra pecorino', priceCents: 300 }],
        choices: [],
        modifiers: ['nut allergy'],
      },
      {
        item: findItem('cci')!,
        qty: 1,
        removed: [],
        added: [],
        choices: [],
        modifiers: [],
      },
      {
        item: findItem('combo-primo')!,
        qty: 1,
        removed: ['parmigiano'],
        added: [{ name: 'glass of chianti', priceCents: 900 }],
        choices: [
          { group: 'Choose your pasta', name: 'Cacio e Pepe', priceCents: 0 },
          { group: 'Choose your side', name: 'Patate Arrosto', priceCents: 150 },
          { group: 'Choose your dolce', name: 'Tiramisù', priceCents: 0 },
        ],
        modifiers: ['no cheese'],
      },
    ],
    subtotalCents: 0,
    taxCents: 0,
    totalCents: 0,
  };
  demo.subtotalCents = demo.lines.reduce(
    (n, l) =>
      n +
      (l.item.priceCents +
        l.added.reduce((a, x) => a + x.priceCents, 0) +
        l.choices.reduce((a, x) => a + x.priceCents, 0)) *
        l.qty,
    0,
  );
  demo.taxCents = Math.round(demo.subtotalCents * TAX_RATE);
  demo.totalCents = demo.subtotalCents + demo.taxCents;

  const png = renderTicket(demo).find((s) => s.slip === slip)!.png;
  res.setHeader('Content-Type', 'image/png');
  res.end(png);
});

// ---------------------------------------------------------------- boot

setInterval(sweepUnconfirmed, 15_000).unref();

app.listen(PORT, () => {
  log.info(`JSM printer harness listening on http://localhost:${PORT}`);
  log.info(`  Ordering page   http://localhost:${PORT}/`);
  log.info(`  Debug view      http://localhost:${PORT}/debug`);
  log.info(`  CloudPRNT URL   http://localhost:${PORT}/cloudprnt   <-- point the printer here`);
  log.info(`  MAC allowlist   ${allowlistSummary()}`);

  // State the security posture out loud. A public deploy that silently came up with no
  // password is the failure worth catching in the first line of the logs, not later.
  const sitePw = !!process.env.SITE_PASSWORD;
  const printerPw = !!process.env.PRINTER_PASSWORD;
  log.info(`  Site auth       ${sitePw ? `ON (user "${process.env.SITE_USER ?? 'demo'}")` : 'OFF — open to anyone who can reach this port'}`);
  log.info(`  Printer auth    ${printerPw ? `ON (user "${process.env.PRINTER_USER ?? 'printer'}")` : 'OFF — any client may poll /cloudprnt'}`);

  // On a public deploy, say plainly what is reachable without credentials. This is a
  // deliberate choice for the demo (rate limits protect the paper roll instead), so it's
  // a warning to keep in view, not an error — an ERROR that fires on every healthy boot
  // trains everyone to ignore the logs.
  if (process.env.RENDER || process.env.PUBLIC_DEPLOY) {
    const perMin = process.env.ORDER_RATE_LIMIT_PER_MIN ?? 4;
    const perHour = process.env.ORDER_RATE_LIMIT_PER_HOUR ?? 40;
    log.info(`  Order limits    ${perMin}/min, ${perHour}/hour per IP`);
    if (!sitePw) log.warn('Public deploy: the site and /debug are open to anyone with the URL.');
    if (!printerPw) {
      if (process.env.PRINTER_MAC) {
        // The MAC allowlist is what actually matters here. Without a password a stranger
        // can still POST to /cloudprnt, but they get jobReady:false and 404 on the fetch,
        // so they cannot claim a job and leave an order "confirmed" with no paper.
        log.info('  Job collection  restricted to the MAC allowlist (no password needed)');
      } else {
        log.warn('Public deploy: /cloudprnt is open — a third party could also COLLECT jobs,');
        log.warn('  leaving an order "confirmed" with no paper. Set PRINTER_MAC to close this.');
      }
    }
  }

  log.info('Waiting for the printer to poll...');
});
