/**
 * In-memory job queue + printer registry.
 * Restarting the server clears everything. That is intentional and fine for a test rig.
 */

import { randomUUID } from 'node:crypto';
import { log } from './log';
import type { JobState, Order, PrintJob, PrinterRecord, SlipKind } from './types';

/** Insertion-ordered. Map preserves insertion order, which is our FIFO. */
const jobs = new Map<string, PrintJob>();
const printers = new Map<string, PrinterRecord>();
const orders = new Map<string, Order>();

/**
 * Star reports MACs uppercase without separators (e.g. 00113222AABB).
 * Humans type them with colons. Normalise both to bare uppercase hex so
 * the allowlist and job routing can't miss on formatting alone.
 */
export function normaliseMac(mac: string | null | undefined): string | null {
  if (!mac) return null;
  const bare = mac.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  return bare.length ? bare : null;
}

const allowlist: string[] = (process.env.PRINTER_MAC ?? '')
  .split(',')
  .map((m) => normaliseMac(m))
  .filter((m): m is string => m !== null);

export function isMacAllowed(mac: string | null): boolean {
  if (allowlist.length === 0) return true; // empty allowlist = accept any printer
  if (!mac) return false;
  return allowlist.includes(mac);
}

export function allowlistSummary(): string {
  return allowlist.length ? allowlist.join(', ') : '(empty — any printer accepted)';
}

// ---------------------------------------------------------------- printers

export function recordPoll(
  mac: string | null,
  statusCode: string | null,
  printingInProgress: boolean,
): PrinterRecord | null {
  if (!mac) return null;
  const existing = printers.get(mac);
  const rec: PrinterRecord = {
    mac,
    lastPollAt: new Date(),
    lastStatusCode: statusCode,
    printingInProgress,
    pollCount: (existing?.pollCount ?? 0) + 1,
  };
  printers.set(mac, rec);
  if (!existing) {
    log.info(`New printer seen: ${mac} (status ${statusCode ?? 'unknown'})`);
  }
  return rec;
}

export function listPrinters(): PrinterRecord[] {
  return [...printers.values()];
}

// ---------------------------------------------------------------- jobs

export function enqueue(
  order: Order,
  slip: SlipKind,
  data: Buffer,
  targetMac: string | null,
): PrintJob {
  const job: PrintJob = {
    id: randomUUID(),
    orderNumber: order.orderNumber,
    slip,
    targetMac,
    mediaType: 'image/png',
    data,
    state: 'queued',
    createdAt: new Date(),
    fetchedAt: null,
    printedAt: null,
    confirmCode: null,
    lastError: null,
    escalated: false,
  };
  jobs.set(job.id, job);
  orders.set(order.orderNumber, order);
  log.queue(
    `Enqueued ${slip} slip for order ${order.orderNumber} ` +
      `(${(data.length / 1024).toFixed(1)} KB PNG, token ${job.id.slice(0, 8)})`,
  );
  return job;
}

/**
 * Next job this MAC is allowed to take. FIFO, and we do NOT hand out a new job
 * while one is already mid-flight (fetched but not confirmed) for that printer —
 * the printer can only hold one job at a time.
 */
export function nextJobFor(mac: string | null): PrintJob | undefined {
  const inFlight = [...jobs.values()].find(
    (j) => j.state === 'fetched' && (j.targetMac === null || j.targetMac === mac),
  );
  if (inFlight) return inFlight;

  return [...jobs.values()].find(
    (j) => j.state === 'queued' && (j.targetMac === null || j.targetMac === mac),
  );
}

export function getJob(id: string | null): PrintJob | undefined {
  if (!id) return undefined;
  return jobs.get(id);
}

export function markFetched(job: PrintJob): void {
  job.state = 'fetched';
  job.fetchedAt = new Date();
}

export function markPrinted(job: PrintJob, code: string): void {
  job.state = 'printed';
  job.printedAt = new Date();
  job.confirmCode = code;
}

export function markFailed(job: PrintJob, code: string, reason: string): void {
  job.state = 'failed';
  job.confirmCode = code;
  job.lastError = reason;
}

export function listJobs(): PrintJob[] {
  return [...jobs.values()];
}

// ---------------------------------------------------------------- order status

export type OrderStatus = 'pending' | 'confirmed' | 'failed' | 'unknown';

/**
 * An order is only 'confirmed' once EVERY slip it produced has been confirmed
 * printed by the physical printer. This mirrors the real UX rule: we never tell a
 * customer "confirmed" until the kitchen printer said so.
 */
export function orderStatus(orderNumber: string): {
  status: OrderStatus;
  slips: { slip: SlipKind; state: string }[];
} {
  const mine = [...jobs.values()].filter((j) => j.orderNumber === orderNumber);
  if (mine.length === 0) return { status: 'unknown', slips: [] };

  const slips = mine.map((j) => ({ slip: j.slip, state: j.state }));
  if (mine.some((j) => j.state === 'failed')) return { status: 'failed', slips };
  if (mine.every((j) => j.state === 'printed')) return { status: 'confirmed', slips };
  return { status: 'pending', slips };
}

export function getOrder(orderNumber: string): Order | undefined {
  return orders.get(orderNumber);
}

// ---------------------------------------------------------------- stuck jobs

const ALERT_MS =
  Number(process.env.UNCONFIRMED_ALERT_MINUTES ?? 2) * 60 * 1000;

/**
 * Flags jobs that were enqueued but never confirmed within the timeout.
 * Today this only logs and surfaces on /debug.
 *
 * TODO: escalation — this is the hook point. When a job sits unconfirmed past the
 * timeout, real deployments need to escalate: SMS the restaurant, then auto-call,
 * then fall back to a human. Deliberately NOT built here (out of scope).
 */
export function sweepUnconfirmed(): void {
  const now = Date.now();
  for (const job of jobs.values()) {
    if (job.state === 'printed' || job.state === 'failed') continue;
    if (job.escalated) continue;
    if (now - job.createdAt.getTime() < ALERT_MS) continue;

    job.escalated = true;
    job.lastError = `Unconfirmed after ${Math.round((now - job.createdAt.getTime()) / 1000)}s`;
    log.warn(
      `Order ${job.orderNumber} ${job.slip} slip UNCONFIRMED after ` +
        `${Math.round((now - job.createdAt.getTime()) / 1000)}s — state=${job.state}. ` +
        `TODO: escalation would fire here.`,
    );
  }
}

// ---------------------------------------------------------------- reprint

/**
 * Re-queue an order's slips.
 *
 * Answers the objection every restaurant owner raises: "what if the ticket gets lost?"
 * Reuses the ALREADY-RENDERED PNG bytes rather than re-rendering — the reprint must be
 * byte-identical to what was originally sent, and re-rendering would silently pick up a
 * changed identity or a new timestamp and produce a different ticket.
 *
 * The order number is preserved, so the kitchen sees the same ticket twice rather than
 * what looks like a second order.
 */
export function reprintOrder(orderNumber: string): { jobs: PrintJob[] } | null {
  const order = orders.get(orderNumber);
  if (!order) return null;

  // Take one job per slip. There may already be several if this order was reprinted
  // before; the earliest is the original render.
  const bySlip = new Map<SlipKind, PrintJob>();
  for (const j of jobs.values()) {
    if (j.orderNumber !== orderNumber) continue;
    if (!bySlip.has(j.slip)) bySlip.set(j.slip, j);
  }
  if (bySlip.size === 0) return null;

  const created: PrintJob[] = [];
  for (const source of bySlip.values()) {
    const job: PrintJob = {
      id: randomUUID(),
      orderNumber,
      slip: source.slip,
      targetMac: source.targetMac,
      mediaType: source.mediaType,
      data: source.data,
      state: 'queued',
      createdAt: new Date(),
      fetchedAt: null,
      printedAt: null,
      confirmCode: null,
      lastError: null,
      escalated: false,
    };
    jobs.set(job.id, job);
    created.push(job);
  }

  log.queue(
    `REPRINT order ${orderNumber} -> ${created.length} slip(s) re-queued ` +
      `(${created.map((j) => j.slip).join(', ')})`,
  );
  return { jobs: created };
}

/** Orders newest-first, with their slip states. Backs the kitchen view. */
export function listOrders(limit = 25): {
  order: Order;
  slips: { slip: SlipKind; state: JobState; at: Date | null }[];
  reprints: number;
}[] {
  const out: {
    order: Order;
    slips: { slip: SlipKind; state: JobState; at: Date | null }[];
    reprints: number;
  }[] = [];

  for (const order of orders.values()) {
    const mine = [...jobs.values()].filter((j) => j.orderNumber === order.orderNumber);

    // ONE pill per slip kind, showing the most recent attempt. A reprinted order has two
    // kitchen jobs and two receipt jobs; showing all four would read as four tickets and
    // is exactly the sort of ambiguity a kitchen display must not have. The reprint count
    // carries that information instead.
    const latest = new Map<SlipKind, PrintJob>();
    for (const j of mine) {
      const prev = latest.get(j.slip);
      if (!prev || j.createdAt.getTime() >= prev.createdAt.getTime()) latest.set(j.slip, j);
    }

    const kinds = new Set(mine.map((j) => j.slip));
    const reprints = kinds.size ? Math.max(0, mine.length / kinds.size - 1) : 0;

    out.push({
      order,
      slips: [...latest.values()].map((j) => ({
        slip: j.slip,
        state: j.state,
        at: j.printedAt ?? j.fetchedAt,
      })),
      reprints: Math.round(reprints),
    });
  }

  return out.sort((a, b) => b.order.receivedAt.getTime() - a.order.receivedAt.getTime()).slice(0, limit);
}

/**
 * Has any allowed printer polled recently?
 *
 * The printer polls every few seconds, so a 60s window means "it is plugged in and
 * talking to us right now". Lets the checkout warn a customer BEFORE they commit,
 * instead of leaving them on "Sending to kitchen…" forever with no explanation.
 */
export function isPrinterOnline(withinMs = 60_000): boolean {
  const now = Date.now();
  return [...printers.values()].some(
    (p) => isMacAllowed(p.mac) && now - p.lastPollAt.getTime() < withinMs,
  );
}
