/**
 * Dead-simple timestamped stdout logging.
 * The whole point of this harness is watching the poll -> get -> confirm handshake
 * scroll past live in the terminal, so every protocol event gets a line.
 */

const PAD = 7;

function ts(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

function emit(tag: string, colour: string, msg: string): void {
  // eslint-disable-next-line no-console
  console.log(`${dim(ts())} ${colour}${tag.padEnd(PAD)}${RESET} ${msg}`);
}

const RESET = '\x1b[0m';
const dim = (s: string) => `\x1b[90m${s}${RESET}`;

export const log = {
  /** Printer asked "anything for me?" — high volume, one line each. */
  poll: (msg: string) => emit('POLL', '\x1b[36m', msg),
  /** Printer is pulling job bytes. */
  fetch: (msg: string) => emit('FETCH', '\x1b[35m', msg),
  /** Printer says it printed. The signal that actually matters. */
  confirm: (msg: string) => emit('CONFIRM', '\x1b[32m', msg),
  /** Something we enqueued. */
  queue: (msg: string) => emit('QUEUE', '\x1b[34m', msg),
  warn: (msg: string) => emit('WARN', '\x1b[33m', msg),
  error: (msg: string) => emit('ERROR', '\x1b[31m', msg),
  info: (msg: string) => emit('INFO', '\x1b[37m', msg),
};

export { dim };
