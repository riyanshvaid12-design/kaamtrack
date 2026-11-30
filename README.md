# KaamTrack

Voice-first production tracking for small piece-rate factories (saree / handloom units).
Workers **speak** what they finished — *"डिज़ाइन 7 की बुनाई के 100 पीस निकल गए, 3 ख़राब टूटी तार"* —
the app reads it back, saves it on **"हाँ"**, and the owner's sheets update live on every device.

- **No API keys, no paid services, no accounts.** Speech uses the browser's built-in Web Speech API.
- One small Node server holds the shared data; every phone and laptop on the same Wi-Fi sees the same numbers.
- The production record is an **append-only ledger**: nothing is edited or deleted; corrections are new entries.

### Who it's for

Small Indian piece-rate units (saree/handloom first) where work moves through stages
(Weaving → Grey checking → Dyeing → Hand-work → Finishing → QC → Packing) and is paid per piece.
Today the owner tracks this on paper, by phone calls and in Google Sheets; workers can't type and
report late or not at all. KaamTrack lets the worker report **at the moment the work is done, by voice**,
checks the count before it's saved (you can't finish more pieces than the previous stage handed over),
and gives the owner live stock, per-stage and per-worker sheets.

### What's in the app

| Where | What it does |
|---|---|
| `/` | Pick a role: worker or owner. |
| `/worker` (Worker) | Pick your name **once**; the phone remembers it, so next time the mic goes straight to "what did you finish?". Speak work, a handover ("रंगाई, 100 मिले"), a sale, or a correction. It reads back and saves on "हाँ". Keypad fallback. Your own tally and wages for today. |
| `/owner` (Owner, PIN **1234**) | **Dashboard**: today's output, ready stock value, sales, wages, a "to check" list (disputes, bottlenecks, low raw material), where pieces are stuck per stage, order progress, live voice entries. **Ask** mic: greets you and answers questions aloud ("Mehta ka order kahan hai?", "aaj kitna bana?"). |
| Owner sidebar | **Sales**, **Purchases**, **Orders**, **Raw material**, **Wages** (draft → approve → paid), **Worker report**, **Stage report**, **Audit** (every entry, who/when/which phone/what was said), **Data & PIN** (download backup, restore, change PIN), **Setup** (business, designs & stages with piece rates and prices, workers). Every table has an **Excel / CSV** button. |
| `/demo` | Self-running 3-minute bilingual voice demo on a big sample factory; never touches real data. See [DEMO.md](DEMO.md). |

---

## Run with Docker (one command)

Requirements: **Docker Desktop** (Windows/macOS) or Docker Engine + Compose (Linux). Nothing else, no keys, no `.env` file.

```bash
docker compose up --build
```

First build takes a couple of minutes. Then open **http://localhost:3000** on this computer.

- **Phone with mic:** `https://<this computer's Wi-Fi IP>:3443` (see [Connecting a phone](#connecting-a-phone-same-wi-fi)).
  Inside Docker the server can't see your Wi-Fi IP, so it prints a placeholder. To have it print the real address
  and put that IP in the https certificate, start it like this:
  - macOS/Linux: `LAN_IP=192.168.1.23 docker compose up --build`
  - Windows PowerShell: `$env:LAN_IP="192.168.1.23"; docker compose up --build`
- **Data** is kept in the Docker volume `kaamtrack-data`, so it survives restarts and rebuilds.
  Start fresh with demo data: `docker compose down -v` then `docker compose up`.
- Stop: `Ctrl+C`, or `docker compose down`. Run in the background: `docker compose up -d`.
- **Windows:** Docker Desktop may ask to allow access through the firewall the first time. Allow it on
  **private networks**, otherwise the phone can't reach the laptop.

## Run with npm (without Docker)

Requirements: **Node.js 20.19+ or 22+** and **Google Chrome** (or Edge) on the devices that will use the microphone.

```bash
npm install
npm start          # builds the web app, then starts the server
```

On Windows PowerShell, if `npm` is blocked by the script policy, use `npm.cmd install` and `npm.cmd start`.

The server prints its addresses, for example:

```
KaamTrack is running (no API keys needed)
  This computer:   http://localhost:3000
  Phone (same Wi-Fi, keypad only — no mic): http://192.168.1.23:3000
  Phone with MIC:  https://192.168.1.23:3443   (accept the certificate warning once)
```

Open **http://localhost:3000** on the laptop (owner PIN: **1234**). First run is preloaded with demo data (2 designs, 7 workers, a few days of entries) so no screen starts empty.

**Voice demo:** open **http://localhost:3000/demo** for a self-running, bilingual voice demo on a big sample factory (12 designs, 40 workers, 3 weeks of history). It runs only in your browser and never touches the real data. See [DEMO.md](DEMO.md) for controls and the video shot list.

## Connecting a phone (same Wi-Fi)

1. Laptop and phone must be on the **same Wi-Fi network**.
2. On the phone, open the **https** address the server printed: `https://<laptop-LAN-IP>:3443`.
3. Chrome warns that the certificate is not trusted (it is a self-signed certificate the server made for itself). Tap **Advanced → Proceed**. You only do this once per phone.
4. Tap **मैं कारीगर हूँ**, pick your name (the phone remembers it), tap the mic, allow the microphone.
5. Optional: Chrome menu → **Add to Home screen / Install app**. KaamTrack opens full-screen like an app, with shortcuts to the worker and owner screens.

**Why https?** Browsers only allow the microphone on `https://` or `http://localhost`. The plain `http://<LAN-IP>:3000` address works on a phone too, but **only with the number keypad**, because the mic is blocked there.

**Windows:** the first time, Windows Firewall asks whether Node.js may accept connections. Allow it on **private networks**, otherwise the phone can't reach the laptop.

Find the laptop's IP yourself if needed: `ipconfig` (Windows) or `ip addr` / `ifconfig` (macOS/Linux).

## Live sync and offline

- Every device loads `GET /api/state`, then stays live through a push stream (`/api/stream`, Server-Sent Events). If the stream drops, the app polls every 2 seconds until it's back.
- The badge in the top bar shows **लाइव** (live), **ऑफ़लाइन — N एंट्री बाद में सिंक होगी** (offline, N entries queued) or **⚠ N एंट्री सर्वर ने नहीं ली** (refused).
- **A confirmed entry is never lost.** It is saved on the device first (outbox in `localStorage`), shown immediately, and sent when the server is reachable, even after the page is reloaded or the phone restarts.
- The server re-checks every entry with the same rules as the device (stage limits, handover, reversals). If another device used the same pieces first, the late entry is **refused and shown in the badge** rather than silently merged.
- Sending the same entry twice (for example, a retry after a dropped connection) is harmless, because entries are recognised by their id.

## Where the data lives

```
data/
  ledger.jsonl   append-only ledger — one JSON entry per line, only ever appended
  setup.json     business, designs & stages, workers, orders, sales, purchases
  tls.json       the self-signed certificate for the https port
  owner.json     the owner PIN (hashed) — only exists after the PIN is changed
  archive/       "reset demo data" and "restore" move old files here instead of deleting them
```

Back up the `data/` folder to keep your records, or use **Owner → Data & PIN → Download backup**
(one JSON file with setup + every entry). **Restore** on the same page loads such a file; the data
it replaces is moved to `data/archive/`, never deleted. Delete `data/` to start fresh with demo data.

## Owner PIN

The owner pages ask for a PIN once per phone/computer (the device remembers it).
**The default PIN is `1234`** — change it in **Owner → Data & PIN**. The server checks the same PIN
on saving setup, demo reset, wage approvals/payments, backup and restore; worker screens never need it.
Forgot the PIN? Stop the server and delete `data/owner.json` — the PIN goes back to `1234`.
It is a simple lock for a shop floor, not bank-grade security.

## Sizes, purchases and two phones at once

- **Sizes.** In **Setup → Products**, pick a design and add its sizes (S/M/L/XL, or saree lengths), each with its own price and opening stock, and choose **from which stage size is asked**. Stages before it never ask. From that stage on, a worker can say *“सिलाई 20 कुर्ते L size”*; if the size is missing the app asks *“कौन सा साइज़?”*. Sales of a design with sizes ask the size too, and ready stock is shown per size. Designs without sizes, and older entries, work as before.
- **Purchases on the phone.** **Owner → Purchases** has big **+ Record a purchase** and **+ Place a purchase order** buttons. A purchase order adds to raw-material stock only when you tap **Goods arrived** (part deliveries are fine); the Raw material page shows what is still on order.
- **Two phones editing at once.** Each phone sends only the rows it changed, and the server merges them, so a sale added on one phone and a purchase added on another both stay.

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port (app + API) |
| `HTTPS_PORT` | `3443` | HTTPS port (needed for the mic on phones) |
| `HTTPS` | on | set `HTTPS=0` to disable the HTTPS port |
| `DATA_DIR` | `./data` | where the ledger and setup are stored |
| `TZ` | `Asia/Kolkata` (Docker) | time zone for "today" in reports and the owner briefing |
| `LAN_IP` | auto | Wi-Fi IP(s) to print and put in the https certificate (comma-separated). Needed only under Docker. |
| `GROQ_API_KEY` | empty (off) | Optional. Lets the owner voice assistant use AI for questions its rules don't understand. See below. |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Optional. Which Groq model to use. |
| `TRUST_PROXY` | off (on automatically on Railway) | `1` when running behind a hosting proxy, so PIN / join-code lockouts are per user. Keep off on a laptop. |

## Deploy on Railway (live server)

Railway builds the `Dockerfile` as it is. In the Railway project:

1. **New → GitHub repo** → pick this repository. It builds the Dockerfile automatically.
2. **Add a Volume** to the service, mount path **`/app/data`**. Without it, every redeploy wipes the ledger.
3. **Variables:**

   | Variable | Value | Why |
   |---|---|---|
   | `RAILWAY_RUN_UID` | `0` | the image runs as user `node`; Railway volumes are owned by root, so without this saving fails |
   | `HTTPS` | `0` | Railway already serves the app over https; the extra self-signed port isn't needed |
   | `GROQ_API_KEY` | your key | optional, turns on AI answers in the owner assistant |
   | `TZ` | `Asia/Kolkata` | already the image default; set it only to change it |
   | `PORT` | `3000` | must match the port the generated domain points at (Railway otherwise injects 8080 → 502) |
   | `TELEGRAM_BOT_TOKEN` | from @BotFather | optional, owner alerts on Telegram (see below) |
4. **Settings → Networking → Generate Domain.** That https address works on phones, mic included.
5. Open it, go to **Owner**, and **change the PIN from `1234` straight away**. The link is public, and
   while the PIN is the default anyone could reset the demo data.

The first start seeds the demo factory into the volume. Later deploys keep the data.

### Optional: Telegram alerts for the owner

With `TELEGRAM_BOT_TOKEN` set, the owner gets these on Telegram: the evening summary at the set time
(late orders, purchases to check, short handovers, tasks behind, workers waiting), a new worker waiting
for approval, and a Store purchase that needs checking. Without the token nothing changes.

1. In Telegram, message **@BotFather** → `/newbot` → pick a name → copy the token it gives.
2. Railway → the service → **Variables** → add `TELEGRAM_BOT_TOKEN` with that token. Never paste it in a chat.
3. After the redeploy: KaamTrack → **Owner → Data & PIN → Telegram alerts → Connect Telegram** → tap the
   link → **Start** in Telegram → back in the app press **Check** and **Send a test alert**.

(`TELEGRAM_CHAT_ID` can be set instead of step 3. The connected chat is saved in `data/telegram.json`.)

### Optional: AI answers for the owner assistant (Groq)

KaamTrack needs **no API key**. The owner voice assistant answers briefing, orders, stock, sales,
purchases, wages, rejects and stage questions with built-in rules, in Hindi and English, offline.

If you add a free [Groq](https://console.groq.com/keys) key, questions the rules don't understand are
sent to Groq together with a short summary of today's factory numbers, and the answer is spoken back
in the owner's language. Worker entries are still read by the built-in rules, never by a chat AI.

```bash
cp .env.example .env      # then paste your key after GROQ_API_KEY=
npm start                 # or: docker compose up --build
```

The key stays on the server (it is read from `.env` or the environment and never sent to the browser),
`.env` is git-ignored and kept out of the Docker image. Calls time out after 6 seconds and fall back to
the normal suggestions reply. The panel shows an **AI** badge when it is on. Remove the key to turn it off.

**AI voice (speech-to-text).** The same key also lets phones send what is said to Groq Whisper
(`whisper-large-v3-turbo`) instead of the browser's own recogniser, which on iPhone Safari often misses
a normal speaking voice. It is used by the worker mic, the Store / Supervisor voice screens and the owner
assistant mic, and the mic shows a small **AI voice** chip. The phone records until the speaker pauses,
sends the clip (max 3 MB, 30 a minute per person, approved workers and the owner only), and the text goes
through the same parser and read-back as before. Whisper is told the factory's own words (worker names,
designs, stages, Hindi number words). No key, a network error, a Groq error or more than 6 seconds →
the browser's recogniser takes over by itself. `GROQ_STT=0` keeps the key but turns AI voice off.

## Development

```bash
npm run server     # the shared server on :3000 (API + last build)
npm run dev        # Vite with hot reload on :5173 — /api is proxied to :3000
```

Without the server running, `npm run dev` still works in offline mode (local data only).

## API

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/state` | Full state: setup + every ledger entry. Any device can rebuild all views from it. |
| `POST` | `/api/event` | Append **one** confirmed entry (`work`, `receive` = handover, `reversal` = correction, `sale`; owner-only with PIN: `wage-approval`, `wage-paid`). Validated; `201` accepted, `200` already had it, `400` malformed, `409` refused by the rules. Never edits or deletes. |
| `POST` | `/api/setup` | Save setup (business, products/stages, workers, orders, sales, purchases, purchaseOrders) — whole, or `{ _patch }` with only the changed rows. Owner PIN (`X-Owner-Pin` header). |
| `GET` | `/api/stream` | Server-Sent Events: `event` (new entry), `setup`, `reset`. |
| `POST` | `/api/reset-demo` | Demo only: archive current data, reseed demo data. Owner PIN. |
| `GET` | `/api/stock` · `/api/sales?range=` · `/api/purchases?range=` · `/api/orders` · `/api/orders/:number` · `/api/briefing?range=` | Read-only owner views (range: `today`, `yesterday`, `week`, `month`, `all`; add `&lang=en`). |
| `GET` | `/api/materials` · `/api/wages?range=week` | Raw material bought/used/left; draft wage sheet with approval/payment status. |
| `GET` | `/api/export.csv?range=week` | Stock, sales, wages, raw material and orders as one Excel-friendly CSV. |
| `GET` | `/api/backup` · `POST` `/api/restore` | Download everything as JSON / load a backup (old data archived). Owner PIN. |
| `POST` | `/api/owner/login` · `/api/owner/pin` | Check the owner PIN / change it (`{ newPin }`, needs the current PIN). |
| `GET` | `/api/health` | `{ ok, events, clients }` |

## Voice notes

- Chrome's speech recognition runs on Google's servers, so the device **needs internet** for voice. No audio is stored by KaamTrack. If voice isn't available, the **number keypad** always works.
- Below the mic there is a small status line showing the last recognition event and error (for example `denied`, `network`), so problems are visible.

## Project layout

```
Dockerfile         two-stage image: build the app, then run the server (node:22-alpine)
docker-compose.yml one-command start: ports 3000 + 3443, data volume
server/            Node + Express: API, live stream, file storage, serves the built app
src/lib/           ledger engine (validate.js), parser, voice, sync, store, sheets
src/screens/       worker terminal, owner dashboard/reports/setup
src/components/    shared UI (design tokens, data table, shell)
src/data/          seed designs, stages and workers
src/demo/          /demo: self-running voice demo + big sample factory (browser only)
public/            app icons and install manifest (Add to Home screen)
tests/             `npm test` — parser, voice session, sales/stock/wages rules
```

## License

[MIT](LICENSE) © 2026 Riyansh and Yogeshwar Singh Rathore
