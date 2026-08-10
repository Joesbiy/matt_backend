/*
 * Shared shell for every Canterro page.
 *
 * Loaded first on the ordering page, the contact page, and the about page. It owns the
 * parts that must look and behave identically everywhere: config loading, branding,
 * the sticky header, the footer, and the cart (which has to survive navigating between
 * pages — a cart that empties when someone checks the address is not a demo, it's a bug).
 *
 * Every DOM write here is guarded, because not every page has a hero or a menu. Missing
 * elements are normal, not an error.
 */
'use strict';

/* ------------------------------------------------------------------ helpers */

const $ = (id) => document.getElementById(id);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const money = (c) => '$' + (c / 100).toFixed(2);

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "17:30" -> "5:30 PM". Mirrors formatClockLabel in src/hours.ts — ":00" is dropped. */
function fmtClock(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: m ? '2-digit' : undefined });
}

/** A window covering the whole day means the venue never closes. */
function isAllDayWindow(wins) {
  return wins.length === 1 && wins[0].open === '00:00' && wins[0].close === '24:00';
}

/** Human-readable hours for one weekday, e.g. "5 PM – 10 PM" / "Open 24 hours". */
function describeDayHours(wins) {
  if (!wins.length) return 'Closed';
  if (isAllDayWindow(wins)) return 'Open 24 hours';
  return wins.map((w) => `${fmtClock(w.open)} – ${fmtClock(w.close)}`).join(', ');
}

/* ------------------------------------------------------------------ config */

/** Restaurant identity + menu, straight from restaurant.config.ts via GET /api/menu. */
let R = null;
let MENU_GROUPS = [];
let MODS = [];
let TAX = 0;
const ITEMS = new Map(); // id -> item, flattened for lookups

function windowsFor(dayIdx) {
  return (R && R.hours && R.hours[dayIdx]) || [];
}

async function loadConfig() {
  const d = await (await fetch('/api/menu')).json();
  R = d.restaurant;
  MENU_GROUPS = d.menu || [];
  MODS = d.modifiers || [];
  TAX = d.taxRate || 0;
  ITEMS.clear();
  for (const g of MENU_GROUPS) for (const it of g.items) ITEMS.set(it.id, it);
}

/* ------------------------------------------------------------------ cart */

/**
 * The cart is an ARRAY of lines, not a map keyed by item id.
 *
 * Once an item can be customised, the same dish can legitimately appear twice with
 * different treatment — one Cacio e Pepe with no cheese, one with extra pecorino. Keying
 * by id would silently merge those into one wrong order, and the kitchen would plate it
 * wrong. Each line therefore carries its own removals, additions, and combo choices.
 *
 * Persisted to sessionStorage so it survives navigating to the contact page and back.
 * sessionStorage rather than localStorage: a cart should not still be sitting there
 * tomorrow.
 */
const CART_KEY = 'canterro:cart';
let cart = [];

function loadCart() {
  try {
    const raw = sessionStorage.getItem(CART_KEY);
    cart = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(cart)) cart = [];
  } catch {
    cart = []; // corrupt or storage blocked — an empty cart beats a broken page
  }
  // Drop lines whose item no longer exists (the config was re-skinned mid-session).
  cart = cart.filter((l) => ITEMS.has(l.id));
}

function saveCart() {
  try {
    sessionStorage.setItem(CART_KEY, JSON.stringify(cart));
  } catch {
    /* private mode or quota — the in-memory cart still works for this page */
  }
}

function cartCount() {
  return cart.reduce((n, l) => n + l.qty, 0);
}

/** Unit price including any paid add-ons. Removals are always free. */
function lineUnitCents(line) {
  const item = ITEMS.get(line.id);
  if (!item) return 0;
  const addOns = (line.added || []).reduce((n, a) => n + (a.priceCents || 0), 0);
  const choices = (line.choices || []).reduce((n, c) => n + (c.priceCents || 0), 0);
  return item.priceCents + addOns + choices;
}

function lineTotalCents(line) {
  return lineUnitCents(line) * line.qty;
}

function cartTotals() {
  const subtotalCents = cart.reduce((n, l) => n + lineTotalCents(l), 0);
  const taxCents = Math.round(subtotalCents * TAX);
  return { subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}

function clearCart() {
  cart = [];
  saveCart();
  updateCartBadge();
}

/** Header badge — present on every page, so it lives here. */
function updateCartBadge() {
  const badge = $('cartCount');
  if (!badge) return;
  const n = cartCount();
  badge.textContent = n;
  badge.classList.toggle('zero', n === 0);
}

/* ------------------------------------------------------------------ branding */

/**
 * Paints every restaurant-specific string on the page from the config. Nothing in any
 * HTML file names a restaurant, so re-skinning a prospect stays a one-file edit.
 */
function applyBranding() {
  document.documentElement.style.setProperty('--accent', R.accent);

  // Each page declares its own suffix, e.g. <body data-page-title="Contact">.
  const suffix = document.body.dataset.pageTitle || 'Order Pickup';
  document.title = `${R.name} — ${suffix}`;

  // Favicon: accent circle + the restaurant's initial, generated from the config.
  const favicon = $('favicon');
  if (favicon) {
    const initial = esc((R.name || '?').trim().charAt(0).toUpperCase());
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
      `<circle cx="32" cy="32" r="30" fill="${R.accent}"/>` +
      `<text x="32" y="43" font-family="Georgia,serif" font-weight="bold" font-size="34" ` +
      `fill="#fff" text-anchor="middle">${initial}</text></svg>`;
    favicon.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  const tel = 'tel:' + String(R.phone).replace(/[^\d+]/g, '');

  setText('wordmark', R.name);
  setText('heroName', R.name);
  setText('heroTagline', R.tagline);
  setText('heroAddress', `${R.address.line1}, ${R.address.city}`);

  const heroPhone = $('heroPhone');
  if (heroPhone) {
    heroPhone.textContent = R.phone;
    heroPhone.href = tel;
  }

  // Mark the current page in the nav.
  const here = document.body.dataset.page;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    a.classList.toggle('current', a.dataset.nav === here);
  });

  renderFooter(tel);
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value;
}

function renderFooter(tel) {
  setText('footName', R.name);

  const contact = $('footContact');
  if (contact) {
    contact.innerHTML =
      `${esc(R.address.line1)}<br>${esc(R.address.city)}<br>` +
      `<a href="${esc(tel)}">${esc(R.phone)}</a>`;
  }

  const table = $('footHours');
  if (table) {
    const today = new Date().getDay();
    table.innerHTML = DAY_NAMES.map((name, d) => {
      const txt = describeDayHours(windowsFor(d));
      return `<tr class="${d === today ? 'today' : ''}">` +
        `<td>${name}</td><td>${esc(txt)}</td></tr>`;
    }).join('');
  }
}

/* ------------------------------------------------------------------ availability */

/**
 * Open/closed state and bookable pickup times come from the server, never computed here.
 * POST /api/order validates against the same server-side logic, so the UI can't offer a
 * slot the backend would reject. (It used to: this file computed its own slots with no
 * reference to hours at all, and the server accepted any non-empty string.)
 */
let isOpen = true; // optimistic until the first fetch lands — avoids a flash of "closed"
let slots = [];
let statusText = '';
let printerOnline = true; // optimistic too — a false warning is worse than a late one

async function fetchAvailability() {
  try {
    const av = await (await fetch('/api/availability')).json();
    isOpen = av.isOpen;
    slots = av.slots;
    statusText = av.statusText;
    printerOnline = av.printerOnline !== false;
  } catch {
    /* network hiccup — keep showing whatever we last knew */
  }
  paintHoursPill();
  return { isOpen, slots, statusText, printerOnline };
}

/** The open/closed pill appears in the hero on some pages and the header on others. */
function paintHoursPill() {
  const text = $('hoursPillText');
  const pill = $('hoursPill');
  if (text) text.textContent = statusText;
  if (pill) pill.classList.toggle('closed', !isOpen);
}

/* ------------------------------------------------------------------ boot */

/**
 * Every page calls this first. Resolves once the config is loaded and the shell is
 * painted; page-specific scripts then render their own content.
 */
async function initShell() {
  await loadConfig();
  loadCart();
  applyBranding();
  updateCartBadge();
  await fetchAvailability();
  document.body.classList.remove('loading');
}

/** Shared failure screen — a blank page is the worst way to learn the server is down. */
function shellFailure(err) {
  document.body.classList.remove('loading');
  document.body.innerHTML =
    `<div style="max-width:480px;margin:80px auto;text-align:center;font-family:system-ui">
       <h2>Can't reach the server</h2>
       <p style="color:#6f6862">${esc(err.message)} — is <code>npm run dev</code> running?</p>
     </div>`;
}
