/*
 * The ordering page. Depends on shared.js (loaded first) for config, cart, and branding.
 *
 * Everything item-specific is optional in the config, and this file degrades gracefully
 * when a field is absent: an item with no `removable` list simply shows no Remove
 * section, a category with no availability window is always orderable. That keeps
 * re-skinning to a prospect a matter of filling in as much or as little as they have.
 */
'use strict';

const slug = (s) => 'cat-' + s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** Categories the server says can't be ordered right now (lunch outside lunch hours). */
const unavailableCats = new Set();

/* ------------------------------------------------------------------ menu render */

function buildMenu() {
  $('chips').innerHTML = MENU_GROUPS.map((g) =>
    `<a class="chip" href="#${slug(g.category)}" data-chip="${slug(g.category)}">` +
    `${esc(g.category)}</a>`).join('');

  $('menuCol').innerHTML = MENU_GROUPS.map((g) => {
    const off = g.available === false;
    if (off) unavailableCats.add(g.category);
    return `
    <section class="menu-section${off ? ' unavailable' : ''}" id="${slug(g.category)}">
      <h2>${esc(g.category)}</h2>
      <div class="rule"></div>
      ${g.availabilityNote ? `<p class="avail-note">${esc(g.availabilityNote)}</p>` : ''}
      <div class="cards">
        ${g.items.map((it) => cardHtml(it, off)).join('')}
      </div>
    </section>`;
  }).join('');
}

function cardHtml(it, off) {
  // "Customise" rather than "Add" when there is something to choose, so nobody is
  // surprised by a modal — and so required combo choices never look skippable.
  const label = off ? 'Unavailable' : hasOptions(it) ? 'Choose' : 'Add';
  return `
    <article class="card">
      <div class="name">${esc(it.name)}</div>
      ${it.nameZh ? `<div class="name-zh">${esc(it.nameZh)}</div>` : ''}
      <div class="desc">${esc(it.description)}</div>
      <div class="card-foot">
        <span class="price num">${money(it.priceCents)}</span>
        <button class="add-btn" data-open="${esc(it.id)}"${off ? ' disabled' : ''}>${label}</button>
      </div>
    </article>`;
}

function hasOptions(it) {
  return !!(
    (it.choices && it.choices.length) ||
    (it.removable && it.removable.length) ||
    (it.addOns && it.addOns.length) ||
    MODS.length
  );
}

/* ------------------------------------------------------------------ item sheet */

/**
 * Draft state for the item currently being customised. Kept separate from the cart so
 * that cancelling changes nothing — the cart is only touched on "Add to order".
 */
let draft = null;

function openSheet(itemId, editIndex) {
  const item = ITEMS.get(itemId);
  if (!item) return;

  const existing = typeof editIndex === 'number' ? cart[editIndex] : null;
  draft = {
    id: itemId,
    qty: existing ? existing.qty : 1,
    removed: new Set(existing ? existing.removed || [] : []),
    added: new Map((existing ? existing.added || [] : []).map((a) => [a.name, a])),
    mods: new Set(existing ? existing.mods || [] : []),
    choices: Object.assign({}, ...(existing ? existing.choices || [] : []).map(
      (c) => ({ [c.group]: c.name }))),
    editIndex: typeof editIndex === 'number' ? editIndex : null,
  };

  $('sheetBody').innerHTML = sheetHtml(item);
  syncSheetTotal();
  $('itemSheet').classList.add('show');
  document.body.style.overflow = 'hidden';
}

function sheetHtml(it) {
  const parts = [
    `<h3>${esc(it.name)}</h3>`,
    it.nameZh ? `<p class="sheet-zh">${esc(it.nameZh)}</p>` : '',
    `<p class="sheet-desc">${esc(it.description)}</p>`,
    `<p class="sheet-price num">${money(it.priceCents)}</p>`,
  ];

  // Combo components first — they're required, so they belong above optional tweaks.
  for (const group of it.choices || []) {
    const opts = group.options.map((o) => {
      const extra = o.priceCents ? ` (+${money(o.priceCents)})` : '';
      const sel = draft.choices[group.group] === o.name ? ' selected' : '';
      return `<option value="${esc(o.name)}"${sel}>${esc(o.name)}${extra}</option>`;
    }).join('');
    parts.push(`
      <div class="opt-group required">
        <h4>${esc(group.group)}</h4>
        <select data-choice="${esc(group.group)}">${opts}</select>
      </div>`);
  }

  if (it.removable && it.removable.length) {
    parts.push(`
      <div class="opt-group opt-remove">
        <h4>Remove</h4>
        <p class="hint">Tap anything you'd like left out. Always free.</p>
        <div class="mods">${it.removable.map((ing) => `
          <label class="${draft.removed.has(ing) ? 'on' : ''}">
            <input type="checkbox" data-remove="${esc(ing)}"
              ${draft.removed.has(ing) ? 'checked' : ''}>${esc(ing)}</label>`).join('')}
        </div>
      </div>`);
  }

  if (it.addOns && it.addOns.length) {
    parts.push(`
      <div class="opt-group">
        <h4>Add</h4>
        <div class="mods">${it.addOns.map((a) => `
          <label class="${draft.added.has(a.name) ? 'on' : ''}">
            <input type="checkbox" data-add-on="${esc(a.name)}"
              data-price="${a.priceCents}" ${draft.added.has(a.name) ? 'checked' : ''}>
            ${esc(a.name)} <span class="opt-price">+${money(a.priceCents)}</span></label>`).join('')}
        </div>
      </div>`);
  }

  if (MODS.length) {
    parts.push(`
      <div class="opt-group">
        <h4>Preparation</h4>
        <div class="mods">${MODS.map((m) => `
          <label class="${draft.mods.has(m) ? 'on' : ''}">
            <input type="checkbox" data-mod="${esc(m)}"
              ${draft.mods.has(m) ? 'checked' : ''}>${esc(m)}</label>`).join('')}
        </div>
      </div>`);
  }

  parts.push(`
    <div class="sheet-actions">
      <span class="stepper">
        <button data-sheet-dec aria-label="Decrease quantity">−</button>
        <span class="q num" id="sheetQty">${draft.qty}</span>
        <button data-sheet-inc aria-label="Increase quantity">+</button>
      </span>
      <button class="place" data-sheet-add>
        <span>${draft.editIndex === null ? 'Add to order' : 'Update order'}</span>
        <span class="num" id="sheetTotal"></span>
      </button>
    </div>
    <button class="sheet-close" data-sheet-cancel>Cancel</button>`);

  return parts.join('');
}

/** Price of the draft as configured, mirroring lineUnitCents in shared.js. */
function draftUnitCents() {
  const item = ITEMS.get(draft.id);
  let cents = item.priceCents;
  for (const a of draft.added.values()) cents += a.priceCents || 0;
  for (const group of item.choices || []) {
    const picked = (group.options || []).find((o) => o.name === draft.choices[group.group]);
    if (picked) cents += picked.priceCents || 0;
  }
  return cents;
}

function syncSheetTotal() {
  const el = $('sheetTotal');
  if (el) el.textContent = money(draftUnitCents() * draft.qty);
  const q = $('sheetQty');
  if (q) q.textContent = draft.qty;
}

function closeSheet() {
  $('itemSheet').classList.remove('show');
  document.body.style.overflow = '';
  draft = null;
}

function commitDraft() {
  const item = ITEMS.get(draft.id);

  // Every combo group must resolve to a real option. The selects default to the first
  // option so this normally holds, but a group with an empty options list would slip
  // through and reach the kitchen as an incomplete combo.
  const choices = [];
  for (const group of item.choices || []) {
    const name = draft.choices[group.group] ?? (group.options[0] && group.options[0].name);
    if (!name) return; // misconfigured menu — refuse rather than send a half combo
    const picked = group.options.find((o) => o.name === name);
    choices.push({ group: group.group, name, priceCents: (picked && picked.priceCents) || 0 });
  }

  const line = {
    id: draft.id,
    qty: draft.qty,
    removed: [...draft.removed],
    added: [...draft.added.values()],
    mods: [...draft.mods],
    choices,
  };

  if (draft.editIndex === null) cart.push(line);
  else cart[draft.editIndex] = line;

  saveCart();
  closeSheet();
  renderCart();
}

/* ------------------------------------------------------------------ cart panel */

/** One-line summary of what was changed about a dish, for the cart and confirmation. */
function describeLine(line) {
  const bits = [];
  for (const c of line.choices || []) bits.push(esc(c.name));
  for (const r of line.removed || []) bits.push(`<em>no ${esc(r)}</em>`);
  for (const a of line.added || []) bits.push(`+ ${esc(a.name)}`);
  for (const m of line.mods || []) bits.push(esc(m));
  return bits.join(' · ');
}

function renderCart() {
  updateCartBadge();
  const t = cartTotals();

  $('cartLines').innerHTML = cart.length
    ? cart.map((line, i) => {
        const item = ITEMS.get(line.id);
        const detail = describeLine(line);
        return `
        <div class="cart-line">
          <span class="lqty num">${line.qty}×</span>
          <span class="lname">
            <a href="#" data-edit="${i}">${esc(item.name)}</a>
            ${detail ? `<span class="lmods">${detail}</span>` : ''}
          </span>
          <span class="lprice num">${money(lineTotalCents(line))}</span>
          <button class="sheet-close" style="width:auto;margin:0;padding:2px 8px"
            data-drop="${i}" aria-label="Remove ${esc(item.name)}">×</button>
        </div>`;
      }).join('')
    : `<div class="empty-cart">Your cart is empty.<br>Add something from the menu.</div>`;

  $('cartTotals').innerHTML = cart.length ? `
    <div class="totals">
      <div class="trow"><span>Subtotal</span><span class="num">${money(t.subtotalCents)}</span></div>
      <div class="trow"><span>Tax</span><span class="num">${money(t.taxCents)}</span></div>
      <div class="trow grand"><span>Total</span><span class="num">${money(t.totalCents)}</span></div>
    </div>` : '';

  $('place').disabled = cart.length === 0 || !isOpen || !slots.length;
  $('placeTotal').textContent = cart.length ? money(t.totalCents) : '';

  const count = cartCount();
  $('mobileBarLeft').innerHTML =
    `${count} item${count === 1 ? '' : 's'} · <span class="num">${money(t.totalCents)}</span>`;
  $('mobileBar').classList.toggle(
    'show', count > 0 && !$('statusOverlay').classList.contains('show'));
}

/* ------------------------------------------------------------------ phone */

/**
 * Mirrors isValidPhone/formatPhone in src/format.ts. Two copies because that file is
 * CommonJS TypeScript and can't be <script>-loaded without adding a bundler to a
 * deliberately no-build project. The server validates independently regardless.
 */
function formatPhoneInput(raw) {
  const d = raw.replace(/\D/g, '').slice(0, 10);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

const phoneDigits = () => $('ph').value.replace(/\D/g, '');

$('ph').addEventListener('input', (e) => {
  e.target.value = formatPhoneInput(e.target.value);
  e.target.classList.remove('invalid');
});

/* ------------------------------------------------------------------ availability */

async function refreshAvailability() {
  await fetchAvailability();

  const sel = $('pt');
  const previous = sel.value;
  sel.innerHTML = slots.length
    ? slots.map((t) => `<option>${esc(t)}</option>`).join('')
    : `<option value="">No pickup times available</option>`;
  if (slots.includes(previous)) sel.value = previous;

  const notice = $('closedNotice');
  notice.style.display = isOpen && slots.length ? 'none' : 'block';
  notice.textContent = isOpen
    ? 'No pickup times are available before we close.'
    : statusText;

  // Warn BEFORE they commit. Without this the order is accepted, queues, and the
  // customer sits on "Sending to kitchen..." indefinitely with no explanation.
  $('printerWarning').style.display = printerOnline ? 'none' : 'block';

  renderCart();
}

/* ------------------------------------------------------------------ events */

document.addEventListener('click', (ev) => {
  const open = ev.target.closest('[data-open]');
  if (open && !open.disabled) return openSheet(open.dataset.open);

  const edit = ev.target.closest('[data-edit]');
  if (edit) {
    ev.preventDefault();
    return openSheet(cart[Number(edit.dataset.edit)].id, Number(edit.dataset.edit));
  }

  const drop = ev.target.closest('[data-drop]');
  if (drop) {
    cart.splice(Number(drop.dataset.drop), 1);
    saveCart();
    return renderCart();
  }

  if (ev.target.closest('[data-sheet-inc]')) {
    draft.qty = Math.min(20, draft.qty + 1);
    return syncSheetTotal();
  }
  if (ev.target.closest('[data-sheet-dec]')) {
    draft.qty = Math.max(1, draft.qty - 1);
    return syncSheetTotal();
  }
  if (ev.target.closest('[data-sheet-add]')) return commitDraft();
  if (ev.target.closest('[data-sheet-cancel]')) return closeSheet();
  if (ev.target === $('itemSheet')) return closeSheet(); // backdrop
});

document.addEventListener('change', (ev) => {
  const el = ev.target;

  const choice = el.closest('[data-choice]');
  if (choice) {
    draft.choices[choice.dataset.choice] = choice.value;
    return syncSheetTotal();
  }

  const label = el.closest('label');
  if (el.dataset.remove !== undefined) {
    el.checked ? draft.removed.add(el.dataset.remove) : draft.removed.delete(el.dataset.remove);
  } else if (el.dataset.addOn !== undefined) {
    el.checked
      ? draft.added.set(el.dataset.addOn, {
          name: el.dataset.addOn, priceCents: Number(el.dataset.price) || 0 })
      : draft.added.delete(el.dataset.addOn);
  } else if (el.dataset.mod !== undefined) {
    el.checked ? draft.mods.add(el.dataset.mod) : draft.mods.delete(el.dataset.mod);
  } else {
    return;
  }

  if (label) label.classList.toggle('on', el.checked);
  syncSheetTotal();
});

const isMobile = () => window.matchMedia('(max-width: 940px)').matches;
function openCart() { document.body.classList.add('cart-open'); }
function closeCart() { document.body.classList.remove('cart-open'); }

// Crossing into the desktop layout retires the bottom sheet, so the open-cart state has
// to go with it — otherwise the page is left in a state whose UI no longer exists.
window.matchMedia('(max-width: 940px)').addEventListener('change', (e) => {
  if (!e.matches) closeCart();
});

$('cartBtn').addEventListener('click', () => {
  refreshAvailability(); // a slot may have expired, or the kitchen may have closed
  if (isMobile()) openCart();
  else $('summary').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('mobileBar').addEventListener('click', () => { refreshAvailability(); openCart(); });
$('scrim').addEventListener('click', closeCart);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if ($('itemSheet').classList.contains('show')) return closeSheet();
  closeCart();
});

/* --------------------------------------------------------- category scroll-spy */

function initScrollSpy() {
  const chips = [...document.querySelectorAll('[data-chip]')];
  const byId = new Map(chips.map((c) => [c.dataset.chip, c]));
  const setActive = (id) => {
    chips.forEach((c) => c.classList.toggle('active', c.dataset.chip === id));
    const el = byId.get(id);
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const sections = [...document.querySelectorAll('.menu-section')];
  if (!sections.length) return;
  // Deterministic spy: active = last section whose top has passed the sticky stack,
  // except at the very bottom, where the last (often short) category wins.
  const SPY_LINE = 150;
  const update = () => {
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
      return setActive(sections[sections.length - 1].id);
    }
    let current = sections[0];
    for (const s of sections) {
      if (s.getBoundingClientRect().top <= SPY_LINE) current = s;
    }
    setActive(current.id);
  };
  window.addEventListener('scroll', update, { passive: true });
  // Programmatic jumps (chip clicks, anchor scrolls) don't always emit scroll events,
  // so a light poll keeps the highlight honest. 4 rect reads — negligible.
  setInterval(update, 400);
  update();
}

/* ------------------------------------------------------------------ checkout */

$('checkout').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!cart.length || !isOpen) return;

  const fn = $('fn');
  const firstName = fn.value.trim();
  if (!firstName) { fn.classList.add('invalid'); fn.focus(); return; }
  fn.classList.remove('invalid');

  if (phoneDigits().length !== 10) {
    $('ph').classList.add('invalid');
    $('ph').focus();
    return;
  }

  const btn = $('place');
  btn.disabled = true;

  try {
    const r = await fetch('/api/order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        firstName,
        phone: $('ph').value,
        pickupTime: $('pt').value,
        lines: cart.map((l) => ({
          id: l.id,
          qty: l.qty,
          removed: l.removed,
          added: l.added,
          choices: l.choices,
          modifiers: l.mods,
        })),
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Order failed');
    closeCart();
    watch(d.orderNumber, $('pt').value);
  } catch (err) {
    // Most likely the picked slot expired while they filled the form. Refresh rather
    // than blindly re-enabling — it repopulates slots and recomputes the button state.
    await refreshAvailability();
    showStatus(renderFailCard(null, err.message));
  }
});
$('fn').addEventListener('input', () => $('fn').classList.remove('invalid'));

/* ------------------------------------------------------------------ status */

const SLIP_LABEL = { kitchen: 'Kitchen ticket', receipt: 'Receipt' };
const STATE_LABEL = { queued: 'queued', fetched: 'printing…', printed: 'printed', failed: 'failed' };
let pollTimer = null;

function showStatus(html) {
  $('statusCard').innerHTML = html;
  $('statusOverlay').classList.add('show');
  $('mobileBar').classList.remove('show');
}

function slipPills(slips) {
  const list = slips && slips.length
    ? slips
    : [{ slip: 'kitchen', state: 'queued' }, { slip: 'receipt', state: 'queued' }];
  return `<div class="slip-pills">${list.map((s) => `
    <span class="slip-pill">
      <span class="slip-name">${esc(SLIP_LABEL[s.slip] || s.slip)}</span>
      <span class="slip-state ${esc(s.state)}">${esc(STATE_LABEL[s.state] || s.state)}</span>
    </span>`).join('')}</div>`;
}

function renderPendingCard(orderNumber, slips) {
  return `
    <div class="printer"><div class="body"></div><div class="slot">
      <div class="paper"><i></i><i></i><i></i><i></i></div></div></div>
    <h2>Sending to kitchen…</h2>
    <p class="msg">Waiting for the kitchen printer to confirm your ticket printed.</p>
    <div class="order-no">Order <b>#${esc(orderNumber)}</b></div>
    ${slipPills(slips)}`;
}

function renderConfirmedCard(orderNumber, pickupTime, slips) {
  return `
    <div class="status-done"><div class="icon-wrap">
      <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"/></svg>
    </div></div>
    <h2>Order confirmed</h2>
    <p class="msg">The kitchen printer confirmed both tickets printed. Your food is being prepared.</p>
    <div class="order-no">Order <b>#${esc(orderNumber)}</b> · Pickup <b>${esc(pickupTime)}</b></div>
    ${slipPills(slips)}
    <div class="status-detail">
      <b>${esc(R.name)}</b><br>
      ${esc(R.address.line1)}, ${esc(R.address.city)}<br>
      Questions? Call <b>${esc(R.phone)}</b>
    </div>
    <button class="new-order primary" data-new>Start a new order</button>`;
}

function renderFailCard(orderNumber, extra, slips) {
  return `
    <div class="status-fail"><div class="icon-wrap">
      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2.6" stroke-linecap="round">
        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    </div></div>
    <h2>Printer problem</h2>
    <p class="msg">${orderNumber
      ? `The kitchen printer reported an error — order <b>#${esc(orderNumber)}</b> did <b>not</b> print.`
      : esc(extra || 'Something went wrong placing the order.')}</p>
    ${orderNumber ? slipPills(slips) : ''}
    <div class="status-detail">Please call <b>${esc(R.phone)}</b> to place this order, or try again.</div>
    <button class="new-order" data-new>Start a new order</button>`;
}

/**
 * The whole point of this screen: it says "Sending to kitchen…" until the PRINTER
 * confirms the print. We never claim confirmed on our own say-so.
 */
function watch(orderNumber, pickupTime) {
  showStatus(renderPendingCard(orderNumber, null));
  const tick = async () => {
    try {
      const s = await (await fetch(`/api/order/${orderNumber}/status`)).json();
      if (s.status === 'confirmed') {
        clearCart();
        return showStatus(renderConfirmedCard(orderNumber, pickupTime, s.slips));
      }
      if (s.status === 'failed') return showStatus(renderFailCard(orderNumber, null, s.slips));
      showStatus(renderPendingCard(orderNumber, s.slips));
    } catch { /* server hiccup — keep polling */ }
    pollTimer = setTimeout(tick, 1000);
  };
  pollTimer = setTimeout(tick, 700);
}

document.addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-new]')) return;
  clearTimeout(pollTimer);
  clearCart();
  $('statusOverlay').classList.remove('show');
  buildMenu();
  refreshAvailability();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

/* ------------------------------------------------------------------ boot */

initShell()
  .then(() => {
    buildMenu();
    initScrollSpy();
    renderCart();
    return refreshAvailability();
  })
  .then(() => {
    // Keeps the pill honest, and rolls pickup slots forward as time passes.
    setInterval(refreshAvailability, 60_000);
  })
  .catch(shellFailure);
