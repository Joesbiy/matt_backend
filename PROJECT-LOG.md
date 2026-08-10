# Project log — CloudPRNT harness → Canterro demo site

**Last updated:** 2026-07-26
**Repo:** `/Users/samchen/jsm-printer-harness`
**Remote:** `https://github.com/samchen11021-rgb/DEMOBUILD.git` *(private, pushed, main up to date)*

A complete record of what was built, what was learned from real hardware, what was decided
and why, and what is still open. Written so someone with no context — including a future
Claude session — can pick this up cold.

---

## 1. What this is

Two things that grew into each other:

1. **A CloudPRNT printer harness** (built and working). Proves a Star Micronics
   **TSP143IVUE** thermal printer can receive and print orders from a web app. Originally a
   throwaway internal tool whose only success criterion was *"I can watch a ticket come out
   of the printer today."*
2. **A demo ordering site** (designed, planned, 1 of 9 tasks built). A customer-facing
   ordering site used to **pitch restaurants**: open a laptop in a prospect's dining room,
   place an order, and watch their restaurant's ticket print on the table.

The harness is the engine. The site is the thing a prospect sees.

### The pitch, in one sentence

Online orders print straight to the kitchen, and the customer is only told "confirmed" once
the paper physically came out.

---

## 2. Current status at a glance

| Area | Status |
| --- | --- |
| CloudPRNT protocol layer | ✅ Working against real hardware |
| PNG ticket rendering | ✅ Working |
| Kitchen chit + customer receipt | ✅ Working |
| Fake printer simulator | ✅ Working |
| `/debug` dashboard | ✅ Working |
| Real hardware: kitchen slip | ✅ Confirmed printed |
| Real hardware: receipt slip | ⚠️ **Failed once (`511 Media Decoding Error`); fix written but UNVERIFIED** |
| Design spec for demo site | ✅ Written, approved, committed |
| Implementation plan (9 tasks) | ✅ Written, committed |
| Task 1 — config + rename | ✅ Done, committed, verified |
| Tasks 2–9 | ⬜ Not started |
| Push to GitHub | ⬜ Blocked on `gh auth login` |

**Three local commits, none pushed:**

```
fbe29ea  feat: move restaurant identity into restaurant.config.ts
a533cd4  docs: add Canterro demo site implementation plan
6999dbe  Initial commit: CloudPRNT printer harness
```

---

## 3. The hardware

| Thing | Value |
| --- | --- |
| Printer | Star Micronics TSP143IVUE (80mm, 203dpi, 576-dot printable width) |
| Printer IP | `192.168.1.149` |
| Printer MAC | `00:11:62:55:13:59` (Star OUI `00:11:62`) |
| Printer web config | `http://192.168.1.149/` — "TSP100IV Web Configuration", `CenteHTTPd/1.1` |
| Raw printing port | `:9100` (unused by us) |
| This Mac's LAN IP | `192.168.1.250` |
| CloudPRNT server URL | `http://192.168.1.250:3000/cloudprnt` |

**The printer was found by ping-sweeping the subnet and matching Star's OUI.** No tunnel is
needed: the Mac and printer share a subnet, the server binds `*:3000`, and the macOS
firewall is disabled.

> ⚠️ `192.168.1.250` is DHCP-assigned. If the demo "suddenly stops working" tomorrow, check
> `ipconfig getifaddr en0` first — a changed IP is the single most common cause.

> ⚠️ A sleeping laptop kills the server. Run `caffeinate -i npm run dev` before a demo.

---

## 4. How CloudPRNT actually works

This was researched against the **Star CloudPRNT Protocol Guide 2.5.2** before any code was
written, on explicit instruction not to trust anyone's memory of the field names. Every
place the spec contradicted the original plan is marked `// SPEC:` in the source.

**CloudPRNT is a *pull* protocol.** The printer is the client and initiates all three steps.
This is why it works from behind any restaurant router with **no port forwarding**, which is
a genuinely strong sales point.

Three verbs, one URL:

```
  printer ──POST {printerMAC, statusCode}──▶  server
          ◀── {"jobReady":true, "jobToken":"…", "mediaTypes":["image/png"]}

  printer ──GET ?mac=…&type=image/png&token=…▶ server
          ◀── 200 + raw PNG bytes (Content-Type: image/png)

  printer ──DELETE ?mac=…&code=200 OK&token=…▶ server
          ◀── 200 (empty)          ◀── THE SOURCE OF TRUTH
```

1. **POST — the poll.** Every N seconds the printer announces itself and asks for work.
   Answer `{"jobReady": false}` when idle, or `jobReady: true` plus `jobToken` and
   `mediaTypes`.
2. **GET — the fetch.** The printer requests the job in a media type it picked, quoting the
   token. Return raw bytes. **Nothing to serve → HTTP 404, not an empty 200.**
3. **DELETE — the confirmation.** After paper physically comes out, the printer reports a
   status `code`. **Nothing else proves an order reached the kitchen** — not the poll, not
   the fetch. Only this.

### Spec divergences worth remembering

- MAC arrives as **`printerMAC`** in the POST body but as **`mac`** in the GET/DELETE query
  string. Same printer, two field names.
- `code` is a status **string** (`"200 OK"`), not a boolean and not an HTTP status.
- `deleteMethod` may be configured as `"GET"`, in which case a GET carrying a `code`
  parameter is a *confirmation*, not a job fetch. We advertise `DELETE` but accept both.
- Two slips **cannot** share one PNG job with a cut between them (see §6).

---

## 5. Real-hardware bugs — the two that mattered

Neither of these appears in the spec. Both were only found because a physical printer was
plugged in. This section is the most valuable thing in this document.

### 5.1 Percent-encoded status codes — CRITICAL, fixed ✅

**Symptom:** A ticket printed perfectly, and the UI told the customer
*"Printer problem — Order #106 did NOT print."*

**Cause:** Real TSP100IV firmware sends the status code **already percent-encoded** —
`200%20OK`, not `200 OK` — including inside the JSON POST body. Express decodes the query
string once, so depending on encoding the value lands as `200 OK`, `200%20OK`, or even
`200%2520OK`. The original check was `/^2\d\d(\s|$)/`, which rejected all the encoded forms.

**Why it was the worst possible direction for a bug to point:** it marked *successful*
prints as failures. Customers would be told their food didn't print when it did.

**Fix** (`src/cloudprnt.ts`) — decode until stable, then match the leading numeric code only:

```ts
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
  return /^2\d\d(\D|$)/.test(decodeStatusCode(code));
}
```

**Verified against:** `200%2520OK`, `200%20OK`, `200+OK` → confirmed.
`40 Printer error`, `1100 Cover open` → failed. The simulator was updated to send
`200%20OK` so it stays an honest stand-in for hardware.

### 5.2 `511 Media Decoding Error` on the receipt slip — fix written, ⚠️ UNVERIFIED

**Symptom:** Order #106 — the kitchen slip (12,167 B) printed; the receipt slip (15,071 B)
came back `511 Media Decoding Error`.

**Diagnosis:** Both slips were 576-wide 8-bit **RGBA** PNGs (colour type 6) straight from
`canvas.toBuffer()`. The receipt was *shorter* than the kitchen chit (897 px vs 995 px) but
*larger* in bytes — which rules out both a height limit and a decode-memory limit, and
points at byte size or the RGBA format itself.

**Fix:** wrote `src/render/png1bit.ts`, a minimal **1-bit grayscale** PNG encoder
(colour type 0, bit depth 1). Ticket content is already hard-thresholded to pure black and
white, so this is lossless — and it is the simplest thing an embedded decoder can be asked
to handle: no alpha, no palette.

**Size impact:** kitchen 14.6 KB → 5.7 KB, receipt 16.4 KB → 6.6 KB (~60% reduction).

> ⚠️ **This has never been confirmed on the physical printer.** It is the single largest
> open risk in the project. Task 4 of the implementation plan contains a blocking gate that
> prints on real hardware and halts the plan if the receipt fails again. If it does fail,
> the next lever is splitting the receipt into two shorter jobs to find the height
> threshold — a design change requiring a decision, not a guess.

---

## 6. Why PNG instead of text or ESC/POS

**Originally:** the tickets were bilingual (English + 中文). Sending text or ESC/POS drags
you into the printer's onboard codepage and font-ROM limits, where Simplified Chinese either
needs the right font installed or prints as garbage. Rasterising server-side sidestepped it
entirely — the printer just prints dots.

**After the pivot to a non-Asian restaurant** (§8) that justification disappeared, but the
PNG path stayed. It is what makes possible: a 76px hero pickup time, white-on-black inverted
bars for allergies, and a description line under each item. None of that survives ESC/POS
text without fighting the printer's fonts.

**Two slips, two jobs.** A PNG job carries pixels only — there is no way to embed a mid-image
cut command, and CloudPRNT cuts at end-of-job. So each order produces **two separate jobs**:
kitchen chit, then receipt. The printer cuts natively after each, and we get a separate
confirmation per slip. **An order is only `confirmed` once both slips confirm.**

---

## 7. The harness as built

### Stack

Node 20 · TypeScript (CommonJS, strict) · Express 4 · `@napi-rs/canvas` · tsx ·
in-memory Map queue · zero database.

**Why `@napi-rs/canvas` and not `node-canvas`:** `npm install canvas` failed with
`pkg-config: command not found` and `gyp: Call to 'pkg-config pixman-1 --libs' returned exit
status 127`. There was no prebuilt binary for this Node/macOS combination, and a source
build needs cairo and pango via Homebrew. `@napi-rs/canvas` has the same 2D API, ships a
prebuilt native binary, and needs no system dependencies. This avoided sending anyone down
a Homebrew toolchain rabbit hole.

### File map

| File | Lines | Responsibility |
| --- | --- | --- |
| `src/cloudprnt.ts` | 192 | The protocol layer. Three verbs, one router. **Do not modify.** |
| `src/queue.ts` | 196 | In-memory job queue + printer registry + `TODO: escalation` hook. **Do not modify.** |
| `src/render/renderTicket.ts` | 270 | `Slip` layout cursor, `layoutKitchen`, `layoutReceipt`, two-pass raster. |
| `src/render/png1bit.ts` | 89 | 1-bit grayscale PNG encoder. **Do not modify.** |
| `src/render/template.ts` | 58 | The tweakable layout template — width, margins, type scale, threshold. |
| `src/index.ts` | 174 | Express wiring, order intake, debug + preview endpoints. |
| `src/types.ts` | 65 | Shared shapes. Deliberately small. |
| `src/log.ts` | 36 | Timestamped colour stdout — the point is watching the handshake scroll past. |
| `src/menu.ts` | 25 | Adapter over `restaurant.config.ts`. |
| `restaurant.config.ts` | 130 | **The re-skin surface.** Identity, hours, menu, accent. |
| `scripts/fake-printer.ts` | 120 | Simulator. The known-good baseline. |
| `public/index.html` | 209 | Ordering page (about to be rewritten in Task 6). |
| `public/debug.html` | 89 | Live dashboard. **Do not modify.** |

### Key implementation details

**Body parsing.** `express.json({ type: () => true, limit: '1mb' })` — some Star firmware
sends JSON with a vague or missing `Content-Type`, and the default parser silently produces
an empty body, which is miserable to debug.

**MAC normalisation.** Star reports MACs uppercase with no separators; humans type colons.
`normaliseMac` strips every non-hex character and uppercases, so the allowlist and job
routing can't miss on formatting alone.

**One job in flight.** `nextJobFor` will not hand out a new job while one is already fetched
but unconfirmed for that printer — the printer can only hold one at a time.

**Two-pass rendering.** Slip height isn't known until the content is laid out, so
`renderSlip` lays out once on a throwaway 4000px-tall probe canvas purely to measure, then
renders for real at the exact height.

**Escalation hook.** `sweepUnconfirmed` in `src/queue.ts` runs every 15s and flags jobs that
were never confirmed. Marked `// TODO: escalation` — a real system would SMS the restaurant,
then auto-call, then fall back to a human. Deliberately not built.

### Commands

```bash
npm run dev              # tsx watch — the only command needed to demo
npm run typecheck        # must pass before every commit
npm run fake-printer     # simulate a printer walking the handshake
npm run fake-printer -- --save   # also write fetched PNGs to ./out
npm run fake-printer -- --fail   # confirm every job with an error code
```

### URLs

| URL | What |
| --- | --- |
| `/` | Ordering page |
| `/debug` | Live queue, printer poll times, job states, slip previews |
| `/cloudprnt` | **Point the printer here** |
| `/api/preview/kitchen` | Rendered kitchen chit PNG, no printer needed |
| `/api/preview/receipt` | Rendered receipt PNG |

---

## 8. The pivot: Jin Jin → Canterro

### What changed and why

The harness was originally themed around **Jin Jin Chinese Restaurant** with the address
`4520 Central Ave, Charlotte, NC 28205` and phone `(704) 555-0142`.

**Two problems with that:**

1. **Jin Jin appears to be a real business, and those contact details were invented.**
   Showing a real restaurant's name attached to fabricated details to *other* restaurant
   owners is not acceptable. The house brand must be unambiguously fictional.
2. **The target market shifted to non-Asian restaurants.**

**Now: Canterro**, a fictional Italian trattoria, pasta-forward.

### The knock-on effects

| Before | After | Why |
| --- | --- | --- |
| `MenuItem.nameZh` (中文 name) | `MenuItem.description` | Not bilingual any more. A menu-voice description is more useful on a real receipt and keeps the two-line item layout the slips are tuned for. |
| `TYPE.itemZh: 34` | `TYPE.itemDesc: 26` | A description is supporting text, not a co-equal name. |
| `extra spicy`, `no peanuts` | `gluten-free pasta`, `no cheese`, `nut allergy`, `sauce on the side` | Fits the cuisine. `nut allergy` demos the inverted-bar feature better than "extra spicy" ever did. |
| `Thank you! 谢谢惠顾!` | `Thank you — see you soon!` | English only. |
| Hardcoded identity in `template.ts` | Read from `restaurant.config.ts` | Re-skinning is now one file. |

**Print fonts were deliberately NOT changed.** The slips keep Noto Sans SC: its Latin
coverage is fine and it is already proven to survive the 1-bit threshold pass on this
specific printer. Changing print fonts means re-testing hardware — risk spent for no gain.

---

## 9. The demo site — decisions and design

Full spec: `docs/superpowers/specs/2026-07-25-canterro-demo-site-design.md`
Full plan: `docs/superpowers/plans/2026-07-25-canterro-demo-site.md`

### Scoping answers

| Question | Answer |
| --- | --- |
| Purpose | Demo to pitch restaurants. Placeholder menu fine; must look real and demo flawlessly. |
| Surfaces | **Customer ordering site only.** No kitchen dashboard, no marketing pages, no owner admin. |
| Demo setup | **Laptop + printer, self-contained.** No internet, no venue wifi dependency. |
| Brand | **Re-skinnable** to the prospect via one config file. |
| Imagery | **No photos, typography-led.** |
| Order type | **Pickup only.** Delivery implies address capture, fees, and a driver story a laptop demo can't back up. |
| Extras requested | Service hours + phone capture. |

### Architecture choice

Three options were weighed:

- **A — vanilla front-end served by the existing Express app.** One process, no build step,
  nothing to fail offline.
- **B — separate Next.js app calling the harness API.** Matches the stack of Sam's other
  projects and would grow better, but means two processes and a build step during a live
  pitch. Wrong risk profile for a demo.
- **C — vanilla SPA with client-side screen transitions.** Like A, but the flow animates
  between screens so it feels like an app rather than a website.

**Chosen: A structured as C.** Vanilla, zero build, single process, but with smooth screen
transitions so it reads as a polished product. Deployment is a problem for when someone signs.

### The re-skin surface

`restaurant.config.ts` is the only file edited per prospect:

```ts
export const RESTAURANT = {
  name: 'Canterro',
  tagline: 'Trattoria · Pasta made daily',
  phone: '(704) 555-0100',
  address: { line1: '1200 Central Ave', city: 'Charlotte, NC 28204' },
  accent: '#7A1F2B',                                  // recolors the entire site
  hours: { 2: [{ open: '17:00', close: '22:00' }] },  // 0 = Sunday; omit a day = closed
  taxRate: 0.0725,
  pickupLeadMinutes: 25,
  modifiers: ['gluten-free pasta', 'no cheese', 'nut allergy', 'sauce on the side'],
  menu: [{ category: 'Paste', items: [{ id, name, description, priceCents }] }],
};
```

Change it, restart, and the site **and both printed slips** carry the prospect's identity.
**That is the moment worth engineering for:** their restaurant's name coming out of the
printer in front of them.

Menu as shipped: **Antipasti** (Bruschetta al Pomodoro, Arancini di Riso) · **Paste**
(Pappardelle al Cinghiale, Rigatoni alla Carbonara, Cacio e Pepe) · **Secondi** (Pollo al
Mattone, Branzino al Forno) · **Dolci** (Tiramisù). Monday is deliberately closed — it is
realistic for a trattoria and exercises the closed-day code path.

### The five screens

1. **Menu** — wordmark, tagline, live *Open until 10 PM* / *Closed · Opens Tuesday at 5* pill.
   Categories with Italian headings, descriptions in grey italic, prices right-aligned. Item
   sheet for quantity and modifier chips. Sticky cart bar.
2. **Cart** — inline quantity steppers, subtotal / tax / total.
3. **Checkout** — first name, phone (validated to 10 digits, formatted live), pickup time,
   optional note.
4. **Sending to kitchen** — animated ticket graphic while polling. **Does not advance until
   the printer confirms.** This is the screen that sells the product.
5. **Confirmed** — order number, pickup time, address, phone to call.

**Closed hours:** the menu still browses, but the cart bar reads *Closed — ordering opens
Tuesday at 5 PM* and checkout is blocked. A prospect will absolutely try it at the wrong
hour, and a graceful answer looks like a finished product.

### Font decision (a deviation from the spec)

The spec called for a self-hosted display serif in `public/fonts/`. The plan instead uses a
macOS system serif stack (`Iowan Old Style`, `Palatino`, Georgia). Bundling a webfont means
committing binaries for a marginal gain on a demo that runs on one known Mac. Reversible in
one `@font-face` block if it ever needs to run elsewhere.

---

## 10. The nine-task implementation plan

| # | Task | Status |
| --- | --- | --- |
| 1 | Config file, `nameZh` → `description` rename, template rewiring | ✅ **Done** |
| 2 | `src/hours.ts` — open/closed, next opening, pickup slots (test-first, vitest) | ⬜ |
| 3 | `src/format.ts` + `GET /api/config` + phone & slot validation on orders | ⬜ |
| 4 | Phone and note on both printed slips — **contains the hardware blocking gate** | ⬜ |
| 5 | `public/styles.css` design system | ⬜ |
| 6 | Markup + menu and cart screens | ⬜ |
| 7 | Checkout, submission, printer-confirmed status | ⬜ |
| 8 | Closed-hours behavior and offline-printer warning | ⬜ |
| 9 | README, re-skin rehearsal, full hardware verification | ⬜ |

### Task 1, as completed

- Created `restaurant.config.ts` (130 lines).
- `MenuItem` is now `{ id, name, description, priceCents }`.
- `src/menu.ts` rewritten as a thin adapter exporting `MENU_CATEGORIES`, `MENU`,
  `MODIFIER_OPTIONS`, `TAX_RATE`, `findItem`.
- `src/render/template.ts` reads identity from the config; `TYPE.itemZh` → `TYPE.itemDesc: 26`.
- Both slip layouts updated; receipt footer is English.
- `tsconfig.json` `include` extended to cover `restaurant.config.ts`.
- `/api/preview/:slip` demo order re-pointed at Italian items and modifiers.

**Verified:** `npm run typecheck` passes. Both preview endpoints return
`576 x NNN, 1-bit grayscale` PNGs, rendered and visually inspected — Canterro's identity on
the receipt, Italian item names with descriptions beneath, inverted `** NUT ALLERGY **` bar
intact, no Chinese characters anywhere.

---

## 11. Open items

| # | Item | Severity |
| --- | --- | --- |
| 1 | **The 1-bit PNG fix is unverified on hardware.** The receipt must print successfully before anything is demoed. Task 4 has a blocking gate for exactly this. | 🔴 High |
| 2 | **Push to GitHub is blocked.** `gh` 2.96.0 is installed; remote is configured. Needs `gh auth login` run by Sam — signing into an account is not something Claude does on someone's behalf. Also unconfirmed whether the DEMOBUILD repo exists (GitHub returns "not found" for both nonexistent and unauthenticated-private repos). | 🟡 Medium |
| 3 | **The receipt prints `Paid VISA ****4242`** — a hardcoded fake card from the harness. Payments are out of scope, and a receipt claiming a card was charged is a strange thing to hand a prospect. Suggested: change to "Pay at pickup" in Task 4. Awaiting decision. | 🟡 Medium |
| 4 | Description lines on the kitchen chit don't preserve their leading indent when they wrap to a second line. Purely cosmetic. | ⚪ Low |
| 5 | An artifact printer `E` appears in `/debug` — from a `printerMAC: "TEST"` curl during testing; `normaliseMac` strips non-hex leaving `E`. Harmless; clears on restart. | ⚪ Low |

---

## 12. Security and judgement calls made along the way

Recorded because they should keep applying.

- **Did not log into the printer's web config** with default credentials on Sam's behalf.
  Signing into a device is something the owner does themselves.
- **Did not start a public `cloudflared` tunnel** without asking. A tunnel publishes this
  auth-less server to the internet, where anyone with the URL could queue print jobs or read
  `/api/debug`. Fine for a short supervised test; not something to do silently.
- **Asked before downloading font files.**
- **Will not run `gh auth login`** or handle a token/password. That is Sam's to do.
- **Flagged the fabricated Jin Jin address and phone** rather than shipping them, and
  replaced the house brand with something unambiguously fictional.
- `.env` is correctly gitignored; only `.env.example` is committed. No secrets are staged.

---

## 13. Out of scope, deliberately

Auth · multi-restaurant support at runtime · real payments · persistence · deployment
config · delivery · the SMS/call escalation ladder.

The escalation hook is marked `// TODO: escalation` in `src/queue.ts` (`sweepUnconfirmed`)
and in the failed-print branch of `src/cloudprnt.ts`. That is where a real system would
start paging the restaurant.

---

## 14. Picking this up cold — the fast path

```bash
cd /Users/samchen/jsm-printer-harness
npm install
caffeinate -i npm run dev          # keeps the Mac awake; server on :3000
```

Then, in another terminal:

```bash
npm run fake-printer               # no hardware needed — known-good baseline
```

Open `http://localhost:3000/`, place an order, and watch the simulator walk
poll → fetch → confirm. **If tickets flow with the simulator but not with real hardware, the
problem is the printer's config or network — not this code.**

For real hardware: confirm the Mac's IP with `ipconfig getifaddr en0`, make sure the
printer's CloudPRNT Server URL matches `http://<that-ip>:3000/cloudprnt`, and watch for
`POLL` lines in the terminal.

---

## 15. External PR merged — the site got rebuilt (2026-07-26)

While Task 2 of the original 9-task plan was pending, GitHub user **`Joesbiy`** (confirmed by
Sam to be a trusted teammate/friend with legitimate repo access) opened **PR #1,
"Redesigned config-driven ordering site"**, generated by a separate Claude Code session. It
was reviewed and merged into `main` at `6acc960`.

**This superseded most of the remaining plan.** Tasks 5–7 of
`docs/superpowers/plans/2026-07-25-canterro-demo-site.md` (styles, markup/menu/cart,
checkout/status) are moot — the PR shipped a more polished single-file rewrite of
`public/index.html` (1127 lines): sticky translucent header, serif hero with a live hours
pill, sticky category-chip nav with scroll-spy, item cards with steppers and modifier chips,
two-column desktop layout with a sticky order summary, mobile bottom-sheet cart, and a
printer-honest status overlay with per-slip state pills. It also fixed the
`Paid VISA ****4242` placeholder (now "Pay at pickup") and lightly restyled `/debug`.
`src/cloudprnt.ts`, `src/queue.ts`, and `src/render/png1bit.ts` were untouched.

That plan document (`2026-07-25-canterro-demo-site.md`) is now superseded and should not be
worked from directly. **The current plan is
`docs/superpowers/plans/2026-07-26-remaining-work.md`.**

### What was verified by actually running the app (not just reading the PR description)

✅ **Working, confirmed in-browser:**
- Config-driven branding — name, tagline, accent color, address, phone all render correctly
  from `restaurant.config.ts`.
- Menu renders across all four categories with descriptions and prices.
- Add-to-cart, quantity steppers, modifier chips all functional.
- Cart bottom-sheet opens correctly on click.
- `POST /api/order` accepts a well-formed order and returns an order number.
- `Paid VISA ****4242` is gone from the receipt; replaced with "Pay at pickup".

❌ **Broken, found by testing, not by reading code:**

1. **No hours enforcement, anywhere.** Tested live at 1:43 AM on a Sunday, when Canterro's
   configured hours (16:00–21:00) mean the restaurant is closed. The hero pill correctly
   shows "Opens today at 4 PM" — but that's cosmetic only:
   - The checkout pickup-time dropdown still generated slots like **"2:15 AM"**, entirely
     disconnected from `RESTAURANT.hours`.
   - `curl -X POST /api/order` with `pickupTime: "3:45 AM"` was **accepted** —
     `{"orderNumber":"101","status":"pending"}` — and queued two real print jobs for a
     closed kitchen. `POST /api/order` in `src/index.ts` only checks that `pickupTime` is
     non-empty; it never validates against actual hours.
   - This is the highest-severity open item in the project. See Task A in the remaining-work
     plan.

2. **No phone capture.** Sam explicitly asked for "hours and phone capture" earlier in this
   project. The merged checkout form has only "First name" and "Pickup time" — no phone
   field exists anywhere in the client, the server payload, the `Order` type, or either
   printed slip. See Task B in the remaining-work plan.

3. **The receipt-slip hardware risk (§5.2) is still unresolved and now higher-stakes.** Every
   change since the 1-bit PNG fix — config-driven identity, and soon phone capture — makes
   the receipt slip taller, which is the exact direction that caused the original
   `511 Media Decoding Error`. It has *still* never been confirmed on physical hardware. See
   Task C.

4. Minor: the kitchen chit's description line loses its indent on wrap (Task D); confirm no
   stray `nameZh` demo content or `4242` references remain.

### Team branches

Four branches were cut from `main` post-merge and pushed to origin, one per task above, so
the team can work in parallel without stepping on each other:

- `feat/hours-enforcement` — Task A
- `feat/phone-capture` — Task B
- `feat/hardware-verification` — Task C (verification only, no code expected)
- `feat/receipt-cleanup` — Task D

Tasks A and B both touch `POST /api/order` in `src/index.ts`; Tasks B and D both touch
`src/render/renderTicket.ts`. Whoever merges second on either pair should expect (and
resolve) a small conflict — noted in the plan doc.

**Next action:** work the four branches (Task C first or in parallel — it's pure
verification and carries the highest cost if it surfaces a problem late), each opening its
own PR back to `main`.

---

## 16. Task C (`feat/hardware-verification`) — partial results, physical printer unreachable

**Date:** 2026-07-26

**Blocked on the actual hardware print (plan steps 1–6).** This machine is on
`192.168.86.x`; the TSP143IVUE lives at `192.168.1.149` on Sam's network (§3). A ping-sweep
of this subnet for Star's `00:11:62` MAC prefix found nothing — the printer is not reachable
from here. Getting steps 1–6 done needs either `npm run dev` run from Sam's Mac (where the
printer's CloudPRNT URL already points at `192.168.1.250:3000`), or the printer's own
CloudPRNT config repointed at this machine — a printer-settings change for the owner to make,
not something to do unattended.

**What could be verified without hardware — plan step 7 (printer-offline behavior) — done:**

Tested against a fresh server with zero printers ever having polled, ordering through the
real browser UI:

- `POST /api/order` accepts and queues an order with **no warning that no printer is
  online**. Confirmed the "printer unresponsive" checkout warning from the original design
  spec never made it into the merged code — this is a real gap, not a misreading.
- The status overlay stayed honest at both 15s and 2.5 minutes offline: "Sending to
  kitchen…", both slips `queued`. No false confirmation, no false failure — but also no exit
  for the customer; it will wait forever with nothing but the initial screen.
- `sweepUnconfirmed` (`src/queue.ts`) fired exactly as designed at 129s, flagging both jobs
  ("Unconfirmed after 129s") in the server log and `/debug` — the point where a real
  deployment's SMS/call escalation would trigger.
- Recovery is clean: bringing `npm run fake-printer` online ~2.7 minutes after the stuck
  order was placed printed both jobs in FIFO order (`200 OK`/`200 OK`) and the customer's
  still-open browser tab flipped to "Order confirmed" with no stuck state or duplicate jobs.

**New data point for the open hardware risk (§5.2, §11.1):** the current receipt — with the
config-driven identity from the PR #1 redesign — renders at 576×897px, 1-bit grayscale,
**5,630 bytes**. The original `511 Media Decoding Error` happened on a 576×897px RGBA receipt
at 15,071 bytes. Same pixel height, ~63% fewer bytes under the 1-bit encoding. This is
reassuring but **not a substitute for the real hardware test** — the encoder was never the
confirmed variable, only suspected.

**Recommendation:** keep this branch open until someone with the physical printer runs steps
1–6. Do not merge this as "hardware verified" — merge it as "offline-behavior verified;
hardware test still outstanding," and treat the missing checkout warning as a new low-effort
follow-up (surface `/api/debug`'s printer list, or a simple "no printer has responded
recently" banner, before the customer commits to an order).

---

## 17. Hardware test COMPLETE — the 511 receipt risk is closed (2026-07-26)

Run from Sam's Mac, where the physical TSP143IVUE is reachable — the piece §16 could not
do from a different subnet. **Plan steps 1–6 of Task C are done.**

Two orders printed on the real printer over the course of the session. The decisive one
was deliberately oversized to push the receipt as tall as possible — 8 line items, 16
units, 6 modifier bars — because slip *height* was the suspected variable behind the
original failure:

```
printer MAC 001162551359  status=200 OK        <- Star OUI 00:11:62, the real unit
kitchen  printed  15,653B  confirmCode=200 OK
receipt  printed  12,875B  confirmCode=200 OK  <- the slip that used to fail
```

Full lifecycle observed end to end, ~15 seconds:

```
t+5s   kitchen fetched   receipt queued
t+10s  kitchen printed   receipt fetched
t+15s  kitchen printed   receipt printed    -> status: confirmed
```

**Why this closes §5.2 / §11.1.** The original `511 Media Decoding Error` struck a
576×897px **RGBA** receipt of 15,071 bytes. This receipt carried far more content and
printed clean under the 1-bit grayscale encoder. Both the encoder fix (`png1bit.ts`) and
the taller config-driven layout are now confirmed on the physical hardware, not inferred.

This supersedes §16's recommendation to hold the branch open — its only stated blocker
was hardware access, which no longer applies. PR #2 merged.

**Still open from §16, and still valid:** there is no customer-facing warning when no
printer has polled recently. `GET /api/config` already reports `printerOnline` in the
original design spec but the merged UI never surfaced it. That remains a real gap and a
good low-effort follow-up — it belongs to whoever picks up the checkout UI next.

### Also landed this session

- **Hours enforcement** (`feat/hours-enforcement`, merged): the open/closed pill was
  cosmetic — the server accepted orders at any hour and a curl'd 3:45 AM order queued two
  real print jobs for a closed kitchen. `src/hours.ts` is now the single source of truth,
  consumed by both `GET /api/availability` and `POST /api/order`.
- **24-hour venue support** (same branch): Canterro now runs 24/7 so the demo works
  whenever it is shown. This needed real support rather than wide numbers — `23:59`
  leaves a one-minute dead zone, and a fixed close time makes the 25-minute lead round
  past end-of-day, producing zero pickup slots after ~11:35pm. Full-day windows now emit
  a rolling slot set that wraps past midnight (verified: 11:45pm offers 12:15am onward).
- **Public-deploy security** (`feat/secure-deploy`, merged): two separate Basic auth
  realms (site vs `/cloudprnt`, because printer credentials are readable by anyone on the
  restaurant LAN), order rate limiting to protect the paper roll, constant-time credential
  comparison, CSP + security headers, http→https redirect, and `/healthz` mounted above
  every guard. All env-driven, so local dev is untouched. See `docs/DEPLOYMENT.md`.
