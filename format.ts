/**
 * Formatters shared by the server and the printed slips.
 *
 * The browser has its own copy of the phone formatter in public/menu.js — this file is
 * CommonJS TypeScript and cannot be loaded by a <script> tag without a build step, and
 * adding a bundler to a no-build project costs more than the duplication does.
 */

export function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, '');
}

/** US 10-digit. A leading country-code 1 is tolerated and dropped. */
export function isValidPhone(raw: string): boolean {
  const d = digitsOnly(raw);
  return d.length === 10 || (d.length === 11 && d.startsWith('1'));
}

/** "7045550100" -> "(704) 555-0100". Returns the input unchanged if it isn't 10 digits. */
export function formatPhone(raw: string): string {
  let d = digitsOnly(raw);
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  if (d.length !== 10) return raw;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}
