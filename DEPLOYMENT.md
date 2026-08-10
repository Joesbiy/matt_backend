# Deploying the demo publicly

Goal: a collaborator opens a URL, places a real order, and paper comes out of the printer
in Charlotte — without leaving an open print endpoint on the internet.

---

## Why this host

The CloudPRNT job queue lives in an in-memory `Map`, and the printer's handshake is three
separate HTTP requests (`POST` poll → `GET` fetch → `DELETE` confirm) that must all reach
**the same process**. Serverless platforms (Vercel Functions, Lambda, Cloudflare Workers)
are stateless and may route each request to a different instance, so a job fetched from
one instance would be unknown to the next. The demo would fail in a way that looks like a
printer bug.

So: one long-lived Node process. `render.yaml` in the repo root is a Render blueprint,
but any host that runs a persistent Node service (Fly, Railway, a VPS) works the same way.

---

## Security posture

The demo deploys **open** — no login. A collaborator opens the link and orders, which is
the point. The real protection is rate limiting, because the thing actually worth
protecting is the paper roll.

| Concern | Mitigation |
| --- | --- |
| A stranger claiming your print jobs | **`PRINTER_MAC` pinned to `00:11:62:55:13:59`** — set by the blueprint |
| Burst spam / runaway loop | **4 orders per minute per IP** (`ORDER_RATE_LIMIT_PER_MIN`) |
| Slow patient spam | **40 orders per hour per IP** (`ORDER_RATE_LIMIT_PER_HOUR`) |
| Rate limiter keying on the proxy | `app.set('trust proxy', 1)` — the real client IP |
| Clickjacking / MIME sniffing | CSP, `X-Frame-Options: DENY`, `nosniff`, `no-referrer` |
| Credentials in cleartext | `forceHttps` 308-redirects http → https |
| Stack traces in the customer UI | `/api/order` returns a generic message; detail to logs |

**Verified with curl:**

- The 5th order inside a minute returns `429`.
- With the MAC pinned, an impostor MAC gets `{"jobReady":false}` on the poll and `404` on
  the fetch — both with and without a guessed job token. The real printer gets the job,
  and both `001162551359` and `00:11:62:55:13:59` formats are accepted.

### Why `PRINTER_MAC` matters more than a password here

`/cloudprnt` has no password, so anyone with the URL can *send* a poll. That alone is
harmless. The real risk was that they could also **collect** a queued job — a job claimed
and confirmed by an impostor never reaches your printer, so the customer's screen would
read "confirmed" while no paper ever came out. That fails in the most confusing possible
direction during a live demo.

Pinning the MAC closes it without anyone typing a password into a printer config screen.
A MAC is a LAN hardware identifier, not a credential; it grants nothing by itself.

**Swap the value in `render.yaml` when demoing on a different printer**, or jobs will
queue forever and never print.

### One thing still open, on purpose

**`/debug` and `/api/debug` are public.** They show the printer's MAC, poll history, and
the live job queue. Nothing exploitable — but it is more than you'd normally publish. Set
`SITE_PASSWORD` if that bothers you.

### Turning auth on later — no code change

Both guards are already built and dormant. Set a value in Render's Environment tab:

| Variable | Effect |
| --- | --- |
| `SITE_PASSWORD` | Locks the whole site, including `/debug`. Share `demo` / that value. |
| `PRINTER_PASSWORD` | Locks `/cloudprnt`. **Also put it in the printer's CloudPRNT config** or the printer 401s and stops printing. |

They are deliberately **separate realms** — printer credentials sit in a config screen
readable by anyone on the restaurant's LAN, so they must not also unlock the site.
Verified: printer creds return 401 on the site, and site creds return 401 on `/cloudprnt`.

---

## Timezone — set this per prospect

Render containers run in **UTC**. Every time in this app is computed in server-local
time: opening hours, the "Open until" pill, the pickup slots offered at checkout, and the
pickup time **printed on the kitchen ticket**.

Caught live on the first deploy: at 3:00am in Charlotte the site offered a **7:30am**
pickup, and the chit would have printed 7:30am too — a four-hour error on the one field
the kitchen actually acts on.

`render.yaml` sets `TZ=America/New_York`. **Change it when demoing for a restaurant in
another timezone**, or every time on the site and the ticket will be wrong.

---

## Deploy steps

Everything below needs your GitHub and Render accounts, so these are yours to do — I
can't sign into accounts on your behalf.

### 1. Push this branch and merge to `main`

The blueprint deploys from `main`.

### 2. Create the Render service

1. Go to [dashboard.render.com](https://dashboard.render.com) and sign in with GitHub.
2. **New +** → **Blueprint**.
3. Pick the `DEMOBUILD` repo. Render reads `render.yaml` and proposes one web service,
   `canterro-demo`.
4. Apply. First build takes ~3–5 minutes (`@napi-rs/canvas` pulls a prebuilt Linux
   binary; no compiler toolchain needed).

### 3. Share the URL

That's it — no password. Send your collaborator
`https://canterro-demo.onrender.com` and they can order immediately.

### 4. Point the printer at the deploy

On the printer's web config (`http://192.168.1.149/`), CloudPRNT section:

| Field | Value |
| --- | --- |
| Server URL | `https://canterro-demo.onrender.com/cloudprnt` |
| Username | *(leave blank)* |
| Password | *(leave blank)* |
| Polling interval | `10` seconds |

Fill in the username/password only if you later set `PRINTER_PASSWORD` in Render.

Save and let it restart. Within ~10s the Render logs should show `POLL` lines.

Note this **replaces** the LAN URL. To go back to local testing, point it back at
`http://<your-mac-ip>:3000/cloudprnt` and clear the credentials.

### 5. Note: the fake printer won't work against the deploy

`npm run fake-printer` uses MAC `00113222AABB`, which is not on the deploy's allowlist, so
it will poll forever and quietly receive `{"jobReady":false}`. That is the allowlist doing
its job. Use the simulator against a **local** server (where `PRINTER_MAC` is blank in
`.env`), and use the real printer against the deploy.

---

## Things to know about the free tier

- **It sleeps after 15 minutes with no traffic**, and cold start is ~30s. But the printer
  polls every 10s, so as long as it's powered on and pointed at the deploy, the service
  stays awake. If the printer is off, the first page load after idle is slow — warn your
  collaborator rather than letting them think it's broken.
- **Restarts wipe the queue.** It's in memory by design. An order mid-flight during a
  deploy is lost. Fine for a demo; a real product needs persistence.
- **Free instance hours are capped monthly.** A 24/7 polling printer will consume them.
  Turn the printer off, or suspend the service, when you're not demoing.

---

## Turning it off

Render dashboard → service → **Settings** → **Suspend**. The URL stops responding, and
nothing is deleted. Resume when you next need it.

Point the printer back at the LAN URL when you do, or it will keep polling a dead host.
