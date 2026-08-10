/**
 * The CloudPRNT endpoint. One URL, three verbs, printer-driven.
 *
 *   printer --POST {printerMAC,statusCode}--> us --> {jobReady, jobToken, mediaTypes}
 *   printer --GET  ?mac&type&token----------> us --> 200 + image/png bytes
 *   printer --DELETE ?mac&code&token--------> us --> 200 (empty)   <-- source of truth
 *
 * Protocol reference: Star CloudPRNT Protocol Guide 2.5.2.
 */

import { Router, type Request, type Response } from 'express';
import { log } from './log';
import {
  getJob,
  isMacAllowed,
  markFailed,
  markFetched,
  markPrinted,
  nextJobFor,
  normaliseMac,
  recordPoll,
} from './queue';

export const cloudprnt = Router();

/** Query params arrive as string | string[] | undefined; we only ever want one string. */
function qs(req: Request, key: string): string | null {
  const v = req.query[key];
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
  return null;
}

/**
 * SPEC: A CloudPRNT status code is a string like "200 OK" — NOT a boolean and not a
 * bare HTTP status. Anything other than 2xx means the printer did not print cleanly
 * (cover open, out of paper, etc), so we must parse it rather than treat the arrival
 * of the confirm request as proof of a successful print.
 */
/**
 * Real TSP100IV firmware sends the code ALREADY percent-encoded ("200%20OK"), and
 * Express decodes the query string once — so depending on how the printer encodes it
 * we can land on "200 OK", "200%20OK", or even "200%2520OK". Decode until stable
 * before testing, or a successful print gets misread as a failure.
 * Observed on real hardware 2026-07-25; the protocol guide does not mention it.
 */
function decodeStatusCode(raw: string): string {
  let out = raw.replace(/\+/g, ' ');
  for (let i = 0; i < 3 && /%[0-9a-fA-F]{2}/.test(out); i++) {
    try {
      const next = decodeURIComponent(out);
      if (next === out) break;
      out = next;
    } catch {
      break; // malformed escape — keep what we have
    }
  }
  return out.trim();
}

function isSuccessCode(code: string | null): boolean {
  if (!code) return false;
  // Match the leading numeric code only; the trailing text varies by firmware.
  return /^2\d\d(\D|$)/.test(decodeStatusCode(code));
}

// ---------------------------------------------------------------- POST: poll

cloudprnt.post('/', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;

  // SPEC: on the POST the MAC arrives in the JSON body as `printerMAC`, but on the
  // GET/DELETE it arrives as the `mac` query param. Same printer, two field names.
  const mac = normaliseMac(typeof body.printerMAC === 'string' ? body.printerMAC : null);
  const statusCode =
    typeof body.statusCode === 'string' ? decodeStatusCode(body.statusCode) : null;
  const printing = body.printingInProgress === true;

  recordPoll(mac, statusCode, printing);

  if (!isMacAllowed(mac)) {
    log.warn(`Poll from ${mac ?? 'unknown MAC'} REJECTED — not in PRINTER_MAC allowlist`);
    // Still a valid protocol reply; we just never have work for it.
    return res.json({ jobReady: false });
  }

  const job = nextJobFor(mac);

  if (!job) {
    log.poll(`${mac ?? 'unknown'}  status=${statusCode ?? '?'}  -> no job`);
    return res.json({ jobReady: false });
  }

  log.poll(
    `${mac ?? 'unknown'}  status=${statusCode ?? '?'}  -> JOB READY ` +
      `(${job.slip} slip, order ${job.orderNumber}, token ${job.id.slice(0, 8)})`,
  );

  // SPEC: jobReady + mediaTypes + jobToken. deleteMethod defaults to "DELETE" per spec;
  // we state it explicitly so the confirm verb is never ambiguous.
  return res.json({
    jobReady: true,
    mediaTypes: [job.mediaType],
    jobToken: job.id,
    deleteMethod: 'DELETE',
  });
});

// ---------------------------------------------------------------- GET: fetch job

cloudprnt.get('/', (req: Request, res: Response) => {
  const mac = normaliseMac(qs(req, 'mac'));
  const token = qs(req, 'token');
  const type = qs(req, 'type');

  // SPEC: deleteMethod may be configured as "GET", in which case the printer confirms
  // with a GET carrying a `code` param instead of a DELETE. The presence of `code` is
  // what distinguishes a confirmation GET from a job-fetch GET. We advertise "DELETE",
  // but limited firmware can be set the other way, so accept both.
  if (qs(req, 'code') !== null) {
    return handleConfirm(req, res);
  }

  const job = getJob(token) ?? nextJobFor(mac);

  // SPEC: when there is nothing to serve the answer is 404, not an empty 200.
  if (!job) {
    log.fetch(`${mac ?? 'unknown'} asked for a job, none available -> 404`);
    return res.sendStatus(404);
  }

  if (job.state === 'printed') {
    log.warn(`${mac ?? 'unknown'} re-fetched already-printed token ${job.id.slice(0, 8)} -> 404`);
    return res.sendStatus(404);
  }

  // `type` is the media type the printer picked off our mediaTypes list.
  if (type && type !== job.mediaType) {
    log.warn(`Printer asked for '${type}' but job is '${job.mediaType}' — serving anyway`);
  }

  markFetched(job);
  log.fetch(
    `${mac ?? 'unknown'} pulled ${job.slip} slip for order ${job.orderNumber} ` +
      `(${(job.data.length / 1024).toFixed(1)} KB as ${job.mediaType})`,
  );

  // SPEC: respond with the job bytes and the requested format as the Content-Type.
  res.setHeader('Content-Type', job.mediaType);
  res.setHeader('Content-Length', job.data.length);
  return res.status(200).end(job.data);
});

// ---------------------------------------------------------------- DELETE: confirm

/**
 * The single most important signal in the system: the printer telling us the paper
 * physically came out. Nothing else proves the order reached the kitchen.
 */
function handleConfirm(req: Request, res: Response) {
  const mac = normaliseMac(qs(req, 'mac'));
  const token = qs(req, 'token');
  const rawCode = qs(req, 'code');
  // Store/log the human-readable form, not the printer's percent-encoded wire value.
  const code = rawCode ? decodeStatusCode(rawCode) : null;

  const job = getJob(token);

  if (!job) {
    log.warn(`Confirm for unknown token ${token ?? '(none)'} from ${mac ?? 'unknown'}`);
    return res.sendStatus(200); // ack anyway so the printer moves on
  }

  if (isSuccessCode(rawCode)) {
    markPrinted(job, code ?? '');
    log.confirm(
      `PRINTED  order ${job.orderNumber} ${job.slip} slip  code="${code}"  ` +
        `(${Date.now() - job.createdAt.getTime()}ms end-to-end)`,
    );
  } else {
    markFailed(job, code ?? '', `Printer reported "${code ?? 'no code'}"`);
    log.error(
      `PRINT FAILED  order ${job.orderNumber} ${job.slip} slip  code="${code ?? 'none'}"`,
    );
    // TODO: escalation — a failed print is exactly when the SMS/call ladder should fire.
  }

  // SPEC: the confirm response is a bare HTTP 200 with no body.
  return res.sendStatus(200);
}

cloudprnt.delete('/', handleConfirm);
