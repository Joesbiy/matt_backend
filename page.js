/*
 * Boot script for the simple content pages (contact, about).
 *
 * They have no menu and no checkout — shared.js already paints the header, branding,
 * cart badge and footer, so all that's left is any page-specific block that needs
 * config data. Every lookup is guarded, so one file serves both pages.
 */
'use strict';

initShell()
  .then(() => {
    renderContactBlocks();
  })
  .catch(shellFailure);

function renderContactBlocks() {
  const tel = 'tel:' + String(R.phone).replace(/[^\d+]/g, '');

  const addr = $('cAddress');
  if (addr) {
    addr.innerHTML = `${esc(R.address.line1)}<br>${esc(R.address.city)}`;
  }

  const phone = $('cPhone');
  if (phone) {
    phone.innerHTML = `<a href="${esc(tel)}">${esc(R.phone)}</a>`;
  }

  const status = $('cStatus');
  if (status) {
    status.textContent = statusText;
    status.classList.toggle('closed', !isOpen);
  }

  // Full weekly hours, today highlighted — the single most looked-up thing on a
  // restaurant's contact page.
  const table = $('cHours');
  if (table) {
    const today = new Date().getDay();
    table.innerHTML = DAY_NAMES.map((name, d) => {
      const txt = describeDayHours(windowsFor(d));
      return `<tr class="${d === today ? 'today' : ''}">` +
        `<td>${name}</td><td>${esc(txt)}</td></tr>`;
    }).join('');
  }

  // A maps link built from the address rather than an embedded iframe: an embed would
  // need a third-party frame, which the CSP blocks and which wouldn't load offline.
  const map = $('cMap');
  if (map) {
    const q = encodeURIComponent(`${R.name}, ${R.address.line1}, ${R.address.city}`);
    map.href = `https://maps.google.com/?q=${q}`;
  }
}
