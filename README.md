# JSM printer test harness

Proves a **Star TSP143IVUE** can receive and print orders from a web app over **Star CloudPRNT**.

Throwaway internal tool. No auth, no database, no payments. Restarting the server clears the
queue — that is expected. The only goal is *watch a ticket come out of the printer today*.

---

## Run it

```bash
npm install
cp .env.example .env      # optional, defaults are fine
npm run dev
```

Then open:

| URL | What it is |
| --- | --- |
| `http://localhost:3000/` | Ordering page — build a cart, place a test order |
| `http://localhost:3000/debug` | Live queue, printer poll times, job states, slip previews |
| `http://localhost:3000/cloudprnt` | **The CloudPRNT endpoint — point the printer here** |
| `http://localhost:3000/api/preview/kitchen` | Rendered kitchen chit PNG (no printer needed) |
| `http://localhost:3000/api/preview/receipt` | Rendered receipt PNG |

### Test without a printer

```bash
npm run fake-printer            # simulates a TSP143IV polling this server
npm run fake-printer -- --save  # also writes each fetched PNG to ./out
npm run fake-printer -- --fail  # confirms every job with an error code
```

Place an order in the browser and watch the simulator walk the handshake. This is your
**known-good baseline**: if tickets flow with the simulator but not with real hardware,
the problem is the printer's config or network — not this code.

---

## Point the physical printer at this server

The printer is the client. It reaches out to us; we never connect to it. That is why this
works from behind any restaurant router with **no port forwarding**.

### Fastest path: same Wi-Fi (recommended for today)

If the printer and this Mac are on the same network, skip tunnels entirely.

This machine's LAN address is currently **`192.168.1.250`**, so use:

```
http://192.168.1.250:3000/cloudprnt
```

Re-check it any time with `ipconfig getifaddr en0` — DHCP will change it eventually, and a
changed IP is the single most common reason this "suddenly stops working" the next day.

### Configuring the TSP143IVUE

1. Get the printer on Wi-Fi/Ethernet and note its IP (hold **FEED** while powering on to
   print a self-test slip showing the IP and MAC).
2. Browse to `http://<printer-ip>/` to reach its web config.
3. Open the **CloudPRNT** section and set:
   - **Server URL** → `http://192.168.1.250:3000/cloudprnt`
   - **Polling interval** → `5` seconds (fine for testing; 10–30s in production)
   - **Enabled/Active** → on
   - Username/password → leave blank (this harness has no auth)
4. Save and let the printer restart.
5. Watch your terminal. Within a few seconds you should see `POLL` lines appear. If you
   don't, the printer cannot reach this server — see Troubleshooting.

### If the printer is NOT on the same network

You need a publicly reachable URL. `cloudflared` is already installed on this machine:

```bash
cloudflared tunnel --url http://localhost:3000
```

It prints a public `https://<random>.trycloudflare.com` URL. Use
`https://<random>.trycloudflare.com/cloudprnt` as the printer's Server URL.

> **Heads up:** a tunnel publishes this server to the public internet with no auth, so
> anyone with the URL can queue print jobs or read `/api/debug`. Fine for a short
> supervised test; shut it down when you're done. The URL changes every restart.

---

## How the poll → get → confirm handshake works

CloudPRNT is a **pull** protocol. Three steps, all initiated by the printer, all hitting
the same `/cloudprnt` URL:

```
  printer ──POST {printerMAC, statusCode}──▶  server
          ◀── {"jobReady":true, "jobToken":"…", "mediaTypes":["image/png"]}

  printer ──GET ?mac=…&type=image/png&token=…▶ server
          ◀── 200 + raw PNG bytes (Content-Type: image/png)

  printer ──DELETE ?mac=…&code=200 OK&token=…▶ server
          ◀── 200 (empty)
```

1. **POST — the poll.** Every N seconds the printer announces itself and asks for work.
   We answer `{"jobReady": false}` when idle, or `jobReady: true` plus a `jobToken` and the
   media types we can serve.
2. **GET — the fetch.** The printer requests the job in the media type it picked, quoting
   the token. We return the raw PNG. If there's nothing to serve the answer is **404**,
   not an empty 200.
3. **DELETE — the confirmation.** After the paper physically comes out, the printer reports
   back with a status `code`. **This is the source of truth for the whole system.** Nothing
   else proves an order reached the kitchen — not the poll, not the fetch. Only this.

`code` is a *string* like `"200 OK"`, not a boolean. A `2xx` code means printed; anything
else (cover open, out of paper) means it did **not** print, and we mark the job `failed`.

### Why the ordering page waits

The page shows **"Sending to kitchen…"** from submit until every slip for that order has
been confirmed via step 3. It only flips to **"Order confirmed"** on the printer's word.
This mirrors the real rule: never tell a customer *confirmed* until the kitchen printer
actually confirmed.

---

## Why PNG instead of text or ESC/POS

Tickets are bilingual (English + 中文). Sending text or ESC/POS drags you into the printer's
onboard codepage and font-ROM limits, where Simplified Chinese either needs the right font
installed or prints as garbage. Rendering server-side to PNG sidesteps all of it — the
printer just prints dots.

Slips render at **576 px wide**, the native printable width of an 80mm / 203dpi head.
Change `WIDTH` in `src/render/template.ts` for a 58mm printer (384 px).

### Two slips, two jobs

A PNG job carries pixels only — there is no way to embed a mid-image cut command, and
CloudPRNT cuts at end-of-job. So each order produces **two separate jobs**: the kitchen chit,
then the receipt. The printer cuts natively after each, and we get a separate confirmation
per slip. The order is only `confirmed` once **both** are confirmed.

---

## Editing the ticket layout

`src/render/template.ts` holds all layout: paper width, margins, the type scale, spacing,
restaurant name/address/phone, and the black/white threshold. Tweak it without touching any
print logic. The slip *content* (what goes on which slip, in what order) lives in
`layoutKitchen` / `layoutReceipt` in `src/render/renderTicket.ts`.

Preview changes instantly at `/api/preview/kitchen` and `/api/preview/receipt` — no printer
and no order needed.

---

## Configuration

`.env`:

| Var | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on |
| `PRINTER_MAC` | *(empty)* | Comma-separated MAC allowlist. Empty = accept any printer. Format-insensitive (`00:11:22...` and `001122...` both work) |
| `UNCONFIRMED_ALERT_MINUTES` | `2` | How long a job may sit unconfirmed before it's flagged in logs and `/debug` |

---

## Troubleshooting

**Nothing appears in the terminal / `/debug` shows no printers.**
The printer can't reach the server. Check, in order:
- Is the URL exactly right, including `/cloudprnt` and the port?
- Did your Mac's LAN IP change? `ipconfig getifaddr en0`
- Are printer and Mac on the same network? (Guest Wi-Fi is usually isolated from the LAN.)
- Is the Mac asleep? A sleeping laptop kills the server. Run
  `caffeinate -i npm run dev` to keep it awake while testing.
- macOS firewall blocking node? Currently disabled on this machine, so unlikely.

**Printer polls but never fetches.** It's rejecting the media type. Confirm `/debug` shows
jobs as `queued` and the poll response advertises `image/png`.

**Job fetched but never confirmed.** The print physically failed — check paper and cover.
The job stays `fetched` and gets flagged after `UNCONFIRMED_ALERT_MINUTES`.

**Ticket prints blank or garbled.** Almost always the wrong width. Verify 576 px for 80mm.

**Chinese prints as boxes.** Shouldn't happen — fonts are bundled in `fonts/` and rasterized
server-side. If it does, the PNG itself is wrong; check `/api/preview/kitchen` in a browser.

---

## Out of scope (deliberately)

Auth, multi-restaurant support, real payments, persistence, deployment config, and the
SMS/call escalation ladder. The escalation hook is marked `// TODO: escalation` in
`src/queue.ts` (`sweepUnconfirmed`) and in the failed-print branch of `src/cloudprnt.ts` —
that's where a real system would start paging the restaurant.

---

## Protocol reference

Implemented against the **Star CloudPRNT Protocol Guide 2.5.2**. Places where the spec
dictated something different from the original plan are marked `// SPEC:` in the source.
The notable ones:

- MAC arrives as `printerMAC` in the POST body but as the `mac` query param on GET/DELETE.
- No job available → HTTP **404**, not an empty 200.
- `code` on the confirm step is a status *string*, not a success boolean.
- `deleteMethod` may be `"GET"`, so a GET carrying a `code` param is a confirmation, not a
  job fetch. We advertise `DELETE` but accept both.
- Two slips cannot share one PNG job with a cut between them.

### Observed on real hardware (not in the spec)

Real TSP100IV firmware sends status codes **percent-encoded** — `200%20OK`, not `200 OK` —
including inside the JSON POST body. Naively testing for `"200 OK"` marks successful prints
as failures, which is the worst possible direction for this bug to point. `decodeStatusCode`
in `src/cloudprnt.ts` decodes until stable before testing. Verified against `200%20OK`,
`200%2520OK`, `200+OK`, and the failure codes `40 Printer error` / `1100 Cover open`.
