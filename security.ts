/**
 * Auth and rate limiting for public deployment.
 *
 * Locally this file is inert: with no password env vars set, every guard is a no-op and
 * `npm run dev` behaves exactly as before. The guards only engage once the deploy sets
 * SITE_PASSWORD / PRINTER_PASSWORD, so there is no second code path to keep in sync.
 *
 * Two SEPARATE realms, deliberately:
 *
 *   - The site (`/`, `/api/*`, `/debug`) is for humans. Credentials go in a browser
 *     login prompt.
 *   - `/cloudprnt` is for the printer, which cannot fill in a login form — it sends a
 *     Basic auth header configured in its own web UI.
 *
 * Splitting them means the credentials sitting in a printer's config screen (readable by
 * anyone on that LAN) cannot be used to reach /api/debug or place orders.
 */

import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { log } from './log';

/**
 * Constant-time string compare. Hashing first gives both sides a fixed 32-byte length,
 * so timingSafeEqual never throws on mismatched lengths and the comparison leaks nothing
 * about how much of the password was correct.
 */
function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function parseBasic(header: string | undefined): { user: string; pass: string } | null {
  if (!header?.startsWith('Basic ')) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  } catch {
    return null;
  }
  const i = decoded.indexOf(':');
  if (i === -1) return null;
  return { user: decoded.slice(0, i), pass: decoded.slice(i + 1) };
}

/**
 * HTTP Basic auth. Returns a pass-through when `password` is empty so local development
 * and the fake printer keep working untouched.
 */
export function basicAuth(realm: string, username: string, password: string) {
  if (!password) {
    return (_req: Request, _res: Response, next: NextFunction) => next();
  }

  return (req: Request, res: Response, next: NextFunction) => {
    const creds = parseBasic(req.headers.authorization);
    // Both comparisons always run: short-circuiting on a bad username would make
    // "wrong user" measurably faster than "wrong password".
    const userOk = creds !== null && safeEqual(creds.user, username);
    const passOk = creds !== null && safeEqual(creds.pass, password);

    if (userOk && passOk) return next();

    if (creds) log.warn(`Auth failed for realm "${realm}" from ${req.ip ?? 'unknown IP'}`);
    res.setHeader('WWW-Authenticate', `Basic realm="${realm}", charset="UTF-8"`);
    return res.status(401).send('Authentication required.');
  };
}

/**
 * Fixed-window rate limiter, keyed by client IP.
 *
 * Every accepted order burns real paper in someone's kitchen, so this is not about CPU —
 * it is the difference between a demo and a remote-controlled paper shredder. A runaway
 * loop or a bored visitor gets cut off after `max` orders per window.
 */
export function rateLimit(opts: { windowMs: number; max: number; message: string }) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  // Bound the map so a flood of distinct IPs can't grow it without limit.
  const sweep = () => {
    const now = Date.now();
    for (const [key, rec] of hits) if (rec.resetAt <= now) hits.delete(key);
  };
  setInterval(sweep, opts.windowMs).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const rec = hits.get(key);

    if (!rec || rec.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + opts.windowMs });
      return next();
    }

    rec.count += 1;
    if (rec.count > opts.max) {
      const retryAfter = Math.ceil((rec.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      log.warn(`Rate limit hit by ${key} (${rec.count} requests) — rejecting`);
      return res.status(429).json({ error: opts.message });
    }
    return next();
  };
}

/**
 * Baseline response headers. No dependency needed — the app serves its own first-party
 * HTML and JSON and loads nothing from anywhere else, so the policy can be strict.
 */
export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');

  // The ordering page uses inline <script>/<style>, hence 'unsafe-inline'. Everything
  // still has to come from this origin, and no plugins/frames/base-tag tricks.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; " +
      "img-src 'self' data:; " +
      "style-src 'self' 'unsafe-inline'; " +
      "script-src 'self' 'unsafe-inline'; " +
      "connect-src 'self'; " +
      "base-uri 'none'; " +
      "form-action 'self'; " +
      "frame-ancestors 'none'; " +
      "object-src 'none'",
  );
  next();
}

/**
 * Redirect http -> https when running behind a TLS-terminating proxy (Render, Fly, etc).
 * Basic auth credentials over plain http would be sent in cleartext, so this matters more
 * than usual here. No-op locally, where there is no x-forwarded-proto.
 */
export function forceHttps(req: Request, res: Response, next: NextFunction) {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto !== 'https') {
    return res.redirect(308, `https://${req.headers.host}${req.originalUrl}`);
  }
  next();
}
