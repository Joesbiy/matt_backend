/**
 * A fake TSP143IV. Polls the harness exactly like the real printer would and
 * walks the poll -> get -> confirm handshake.
 *
 * Why this exists: when the real printer doesn't print, you need to know whether
 * the server or the printer is at fault. Run this against the same URL — if tickets
 * flow here but not on hardware, the bug is in the printer's config or network,
 * not in this code.
 *
 *   npm run fake-printer
 *   npm run fake-printer -- --url http://localhost:3000/cloudprnt --mac 00113222AABB
 *   npm run fake-printer -- --fail        # confirm every job with an error code
 *   npm run fake-printer -- --save        # write fetched PNGs to ./out
 */

import fs from 'node:fs';
import path from 'node:path';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const has = (name: string) => process.argv.includes(`--${name}`);

const URL_ = arg('url', 'http://localhost:3000/cloudprnt');
const MAC = arg('mac', '00113222AABB');
const INTERVAL = Number(arg('interval', '3')) * 1000;
const FAIL = has('fail');
const SAVE = has('save');
const OUT = path.join(process.cwd(), 'out');

if (SAVE) fs.mkdirSync(OUT, { recursive: true });

const stamp = () => new Date().toTimeString().slice(0, 8);
const say = (m: string) => console.log(`${stamp()}  ${m}`);

let printed = 0;

async function cycle(): Promise<void> {
  // 1) POST poll
  const pollRes = await fetch(URL_, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: '',
      printerMAC: MAC,
      // Real TSP100IV firmware percent-encodes this even inside the JSON body.
      // Mirroring it here keeps the simulator an honest stand-in for hardware.
      statusCode: '200%20OK',
      printingInProgress: false,
      clientType: 'Star CloudPRNT Simulator',
    }),
  });

  if (!pollRes.ok) {
    say(`poll failed: HTTP ${pollRes.status}`);
    return;
  }

  const body = (await pollRes.json()) as {
    jobReady?: boolean;
    mediaTypes?: string[];
    jobToken?: string;
    deleteMethod?: string;
  };

  if (!body.jobReady) {
    say('poll -> no job');
    return;
  }

  const type = body.mediaTypes?.[0] ?? 'image/png';
  const token = body.jobToken ?? '';
  say(`poll -> JOB READY (${type}, token ${token.slice(0, 8)})`);

  // 2) GET the job
  const getUrl = `${URL_}?mac=${encodeURIComponent(MAC)}&type=${encodeURIComponent(type)}&token=${encodeURIComponent(token)}`;
  const jobRes = await fetch(getUrl);
  if (!jobRes.ok) {
    say(`  fetch failed: HTTP ${jobRes.status}`);
    return;
  }
  const bytes = Buffer.from(await jobRes.arrayBuffer());
  say(`  fetched ${(bytes.length / 1024).toFixed(1)} KB as ${jobRes.headers.get('content-type')}`);

  if (SAVE) {
    const file = path.join(OUT, `job-${String(++printed).padStart(3, '0')}.png`);
    fs.writeFileSync(file, bytes);
    say(`  saved ${path.relative(process.cwd(), file)}`);
  }

  // A real printer takes a moment to actually print.
  await new Promise((r) => setTimeout(r, 600));

  // 3) Confirm
  const code = FAIL ? '40 Printer error' : '200 OK';
  const confirmUrl = `${URL_}?mac=${encodeURIComponent(MAC)}&code=${encodeURIComponent(code)}&token=${encodeURIComponent(token)}`;
  const method = body.deleteMethod === 'GET' ? 'GET' : 'DELETE';
  const confRes = await fetch(confirmUrl, { method });
  say(`  confirmed via ${method} code="${code}" -> HTTP ${confRes.status}`);
}

async function main() {
  say(`Fake printer starting`);
  say(`  target   ${URL_}`);
  say(`  mac      ${MAC}`);
  say(`  interval ${INTERVAL / 1000}s${FAIL ? '   [FAIL MODE]' : ''}`);
  console.log('');

  for (;;) {
    try {
      await cycle();
    } catch (err) {
      say(`error: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, INTERVAL));
  }
}

void main();
