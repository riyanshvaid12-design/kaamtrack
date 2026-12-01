// KaamTrack shared server: one source of truth for every device, plus the built web app.
// No API keys, no external services. Run: `npm start` (builds the app, then serves it).
//
//   GET  /api/state      full state (setup + ledger) — any device can rebuild every view
//   POST /api/event      append ONE confirmed ledger event (validated; never edits/deletes)
//   POST /api/setup      save setup (business, products/stages, workers, orders, sales, purchases, purchaseOrders)
//                        — whole, or { _patch } with only the rows a phone changed (no lost updates)
//   GET  /api/stream     Server-Sent Events: pushes new events / setup changes to every device
//   POST /api/reset-demo demo only — archives the current data and reseeds
//   Read-only views for the owner (and the owner voice assistant), all derived from the ledger:
//   GET  /api/stock              ready stock per design, work-in-progress per stage, raw material
//   GET  /api/sales?range=       every sale (owner-entered + voice), with totals. range: today|yesterday|week|month|all
//   GET  /api/purchases?range=   raw-material purchases, plus totals per item
//   GET  /api/orders             every order with its derived status
//   GET  /api/orders/:ref        one order by number ("12"), id, or design code
//   GET  /api/briefing?range=    the owner's summary: pieces made, sales, revenue, stock, alerts, orders
//   GET  /api/materials          raw material bought / used by production / left, and pieces it can still make
//   GET  /api/wages?range=week   draft wage sheet per worker, with the owner's approval status
//   GET  /api/export.csv?range=  stock + sales + wages + raw material + orders as one Excel-friendly CSV
//   Worker phones (see server/workerAccess.js):
//   POST /api/join/check, /api/join          factory join code → sign up (a PENDING worker) or claim an old one
//   GET|POST /api/owner/join-code            the owner sees / changes the join code (owner PIN)
//   POST /api/worker/purchase                Store / Supervisor: a raw-material purchase, order or arrival
//   POST /api/worker/purchase-confirm        Supervisor: check a Store purchase and add its rate
//   POST /api/worker/task                    Supervisor: give a worker a task (the owner uses /api/event)
//   GET  /api/voice/status, POST /api/voice/transcribe   optional AI voice (Groq Whisper, see server/stt.js)
//   /api/owner/telegram…                     optional Telegram alerts for the owner (server/telegram.js)
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import selfsigned from 'selfsigned';
import { createStorage } from './storage.js';
import { createOwnerPin } from './ownerPin.js';
import { applySetupPatch, checkPatch } from '../src/lib/setupPatch.js';
import { mountAi } from './ai.js';
import { logVoice, mountStt, transcribe, vocabularyPrompt } from './stt.js';
import { mountTts } from './tts.js';
import { answerOwnerText } from './ownerBrain.js';
import { workbook } from './xlsx.js';
import { exportBook } from '../src/lib/exportBook.js';
import { createTelegram } from './telegram.js';
import { createOwnerActions } from './ownerActions.js';
import { mountEntryUnderstand, mountUnderstand } from './understand.js';
import { mountLive } from './live.js';
import { createWorkerAccess } from './workerAccess.js';
import { canConfirmPurchases, canPurchase, checkSignup, isPending, isRejected, signupWorker } from '../src/lib/workerJoin.js';
import { buildPurchase, confirmPatch } from '../src/lib/voicePurchase.js';
import { canAssignTasks, taskEvent } from '../src/lib/voiceTask.js';
import { applyRules, checkSetup, checkShape, OWNER_TYPES, reversalNeedsOwner } from './rules.js';
import { SETUP_KEYS, seedSetup, seedState, stampEvent, withStockDefaults } from '../src/lib/ledgerShape.js';
import { buildDemoState } from '../src/demo/seed.js';
import { allSales, briefing, exportCsv, findOrder, materialCover, orderStatuses, purchaseRows, rangeStart, rawMaterials, readyStock, salesIn, wageSheet, wipByStage } from '../src/lib/business.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443;
const HTTPS_ON = process.env.HTTPS !== '0'; // phones need https for the microphone
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(here, '..', 'data'));
const DIST_DIR = path.resolve(here, '..', 'dist');

// ---------- state ----------
const storage = createStorage(DATA_DIR);
let state; // { business, products, workers, orders, sales, purchases, ledger }
let version = 0;

function boot() {
  if (storage.exists()) {
    const { setup: loaded, ledger, recovered } = storage.load();
    // No readable setup anywhere (empty / broken setup.json and no backup): start from the default
    // setup instead of crashing. The ledger is kept as it is; the broken file is in data/archive.
    const setup = loaded ?? seedSetup();
    if (recovered) console.warn(`[data] setup.json was unreadable — using ${recovered === 'none' ? 'the default setup' : 'the last good copy'}`);
    const withDefaults = withStockDefaults({ ...seedSetupDefaults(), ...setup });
    state = { ...withDefaults, ledger };
    if (!loaded) storage.saveSetup(pickSetup(state));
    else if (JSON.stringify(pickSetup(withDefaults)) !== JSON.stringify(pickSetup({ ...seedSetupDefaults(), ...setup }))) {
      storage.saveSetup(pickSetup(state)); // first run with stock: add prices, default raw material and orders
      console.log('[data] added stock defaults (prices, raw material, orders)');
    }
    console.log(`[data] loaded ${ledger.length} ledger events from ${DATA_DIR}`);
  } else {
    seed();
    console.log(`[data] first run — seeded demo data into ${DATA_DIR}`);
  }
}
function seedSetupDefaults() {
  return { orders: [], sales: [], purchases: [], purchaseOrders: [] };
}
function seed() {
  state = seedState({ id: 'server', label: 'demo seed' });
  storage.saveSetup(pickSetup(state));
  storage.appendMany(state.ledger);
}
/** The big demo factory (the same one /demo plays): 12 designs, 40 workers, 3 weeks of entries. */
function bigSeed() {
  const big = buildDemoState(Date.now());
  // Keep the owner's own settings (summary time, join code…) but the demo's name and story.
  state = { ...seedSetupDefaults(), ...big, business: { ...(state?.business ?? {}), ...big.business }, purchaseOrders: [] };
  storage.saveSetup(pickSetup(state));
  storage.appendMany(state.ledger);
}
const pickSetup = (s) => Object.fromEntries(SETUP_KEYS.map((k) => [k, s[k] ?? (k === 'business' ? {} : [])]));
const snapshot = () => ({ version, ...pickSetup(state), ledger: state.ledger });

// ---------- live push (SSE) ----------
const clients = new Set();
function broadcast(type, data) {
  version += 1;
  const msg = `event: ${type}\ndata: ${JSON.stringify({ version, ...data })}\n\n`;
  for (const res of clients) res.write(msg);
}

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
// Behind a hosting proxy (Railway, Render, …) every request comes from the proxy's address, so the
// PIN / join-code lockouts would be shared by everyone. Trust the proxy's X-Forwarded-For there.
// Not on a laptop / LAN: there a phone could fake that header to dodge the lockout.
// TRUST_PROXY=1 (or 0) overrides; on Railway it is on by default.
const TRUST_PROXY = process.env.TRUST_PROXY ?? (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME ? '1' : '0');
if (TRUST_PROXY !== '0' && TRUST_PROXY !== '') app.set('trust proxy', /^\d+$/.test(TRUST_PROXY) ? Number(TRUST_PROXY) : TRUST_PROXY);
// Owner PIN (default 1234). Sent by owner devices as the X-Owner-Pin header.
const ownerPin = createOwnerPin(DATA_DIR);
const pinOf = (req) => req.get('x-owner-pin') ?? req.body?.pin;
function requireOwner(req, res, next) {
  // While the PIN is still the default, an old client that sends no PIN keeps working as before.
  if (pinOf(req) == null && ownerPin.isDefault()) return next();
  const r = ownerPin.attempt(req.ip, pinOf(req));
  if (r.ok) return next();
  return res.status(r.code === 'too-many' ? 429 : 403).json({ ok: false, code: r.code });
}

// Restore can be big (a whole ledger), so it parses its own body before the 2 MB default.
app.post('/api/restore', express.json({ limit: '60mb' }), requireOwner, (req, res) => {
  const { setup, ledger } = req.body ?? {};
  const error = checkSetup(setup) ?? (Array.isArray(ledger) ? null : 'ledger must be an array');
  if (error) return res.status(400).json({ ok: false, error });
  const seen = new Set();
  for (const e of ledger) {
    if (!e || typeof e.id !== 'string' || typeof e.type !== 'string' || seen.has(e.id)) {
      return res.status(400).json({ ok: false, error: 'ledger has a broken or repeated entry' });
    }
    seen.add(e.id);
  }
  storage.archive(); // the current data is kept in data/archive — nothing is destroyed
  const next = { ...seedSetupDefaults(), ...setup };
  storage.saveSetup(pickSetup(next));
  storage.appendMany(ledger);
  state = { ...next, ledger: [...ledger] };
  broadcast('reset', {});
  console.log(`[data] restored a backup: ${ledger.length} ledger events (old data archived)`);
  res.json({ ok: true, events: ledger.length });
});

app.use(express.json({ limit: '2mb' }));

// CORS — lets a phone on the same Wi-Fi call this laptop by LAN IP (and the Vite dev server work).
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, X-Owner-Pin, X-Worker-Id, X-Worker-Token');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/health', (req, res) => res.json({ ok: true, events: state.ledger.length, clients: clients.size }));
// Phone addresses for the owner's "scan to open on a phone" QR code. The mic needs https.
app.get('/api/lan', (req, res) =>
  res.json({
    ok: true,
    https: HTTPS_ON ? lanAddresses().map((ip) => `https://${ip}:${HTTPS_PORT}`) : [],
    http: lanAddresses().map((ip) => `http://${ip}:${PORT}`),
  }),
);

app.get('/api/state', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(snapshot());
});

app.post('/api/event', (req, res) => {
  const incoming = req.body;
  // Idempotent: a device retrying a queued entry must not create a second copy.
  const existing = state.ledger.find((e) => e.id === incoming?.id);
  if (existing) return res.json({ ok: true, duplicate: true, event: existing });

  const shapeError = checkShape(incoming);
  if (shapeError) return res.status(400).json({ ok: false, code: 'malformed', error: shapeError });
  // Wage approvals / payments are the owner's — they need the owner PIN.
  if (OWNER_TYPES.has(incoming.type)) {
    const r = ownerPin.attempt(req.ip, req.get('x-owner-pin'));
    if (!r.ok) return res.status(r.code === 'too-many' ? 429 : 403).json({ ok: false, code: r.code });
  }
  // Corrections: a worker undoes only their own entries; a supervisor or the owner (PIN) may undo anyone's.
  // 'not-yours' (not 'wrong-pin'), so a refused worker phone is not mistaken for a locked-out owner.
  if (reversalNeedsOwner(incoming, state)) {
    const r = ownerPin.attempt(req.ip, req.get('x-owner-pin'));
    if (!r.ok) return res.status(r.code === 'too-many' ? 429 : 403).json({ ok: false, code: r.code === 'too-many' ? 'too-many' : 'not-yours' });
  }

  const verdict = applyRules(incoming, state);
  if (!verdict.ok) return res.status(409).json({ ok: false, code: verdict.code });

  const event = { ...stampEvent(state, verdict.event), receivedAt: Date.now() };
  // The server decides what is held: entries of a worker still waiting for the owner's approval.
  delete event.held;
  if (event.workerId > 0 && isPending(state.workers.find((w) => w.id === event.workerId))) event.held = true;
  storage.appendEvent(event); // disk first, then memory — never acknowledge an unsaved entry
  state.ledger.push(event);
  broadcast('event', { event });
  telegram?.notifyEvent(event); // sales, and production problems / finished tasks
  res.status(201).json({ ok: true, event });
});

app.post('/api/setup', requireOwner, (req, res) => {
  // New phones send { _patch } — only the rows they changed — so two phones editing at once
  // don't overwrite each other (src/lib/setupPatch.js). A whole setup is still accepted.
  const { _patch, ...whole } = req.body ?? {};
  let next;
  if (_patch !== undefined) {
    const patchError = checkPatch(_patch);
    if (patchError) return res.status(400).json({ ok: false, error: patchError });
    next = applySetupPatch(pickSetup(state), _patch);
  } else next = { ...pickSetup(state), ...whole };
  const error = checkSetup(_patch !== undefined ? next : whole);
  if (error) return res.status(400).json({ ok: false, error });
  const before = pickSetup(state);
  storage.saveSetup(next);
  Object.assign(state, next);
  broadcast('setup', { setup: next });
  telegram?.notifySetup(before, next);
  res.json({ ok: true, setup: next });
});

app.post('/api/reset-demo', requireOwner, (req, res) => {
  storage.archive(); // the old data is moved to data/archive, never deleted
  if (req.body?.big) bigSeed();
  else seed();
  broadcast('reset', {});
  res.json({ ok: true, events: state.ledger.length });
});

// ---------- owner PIN, backup ----------
app.get('/api/owner/status', (req, res) => res.json({ ok: true, defaultPin: ownerPin.isDefault() }));

app.post('/api/owner/login', (req, res) => {
  const r = ownerPin.attempt(req.ip, req.body?.pin);
  res.status(r.ok ? 200 : r.code === 'too-many' ? 429 : 403).json({ ...r, defaultPin: ownerPin.isDefault() });
});

app.post('/api/owner/pin', requireOwner, (req, res) => {
  const r = ownerPin.change(req.body?.newPin);
  res.status(r.ok ? 200 : 400).json(r);
});

/** Everything (setup + the full ledger) as one JSON file — restore takes the same file. */
app.get('/api/backup', requireOwner, (req, res) => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  res.set({ 'Content-Disposition': `attachment; filename="kaamtrack-backup-${stamp}.json"`, 'Cache-Control': 'no-store' });
  res.json({ app: 'kaamtrack', kind: 'backup', exportedAt: new Date().toISOString(), setup: pickSetup(state), ledger: state.ledger });
});

app.get('/api/stream', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write(`retry: 2000\nevent: hello\ndata: ${JSON.stringify({ version })}\n\n`);
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000); // keep proxies/phones from closing it
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
  });
});

// ---------- worker phones: join code, self sign-up, Store / Supervisor purchases ----------
const access = createWorkerAccess(DATA_DIR);
function saveSetupNow(next) {
  const before = pickSetup(state);
  storage.saveSetup(next);
  telegram?.notifySetup(before, next);
  Object.assign(state, next);
  broadcast('setup', { setup: next });
}
const refuseCode = (res, r) => res.status(r.code === 'too-many' ? 429 : 403).json({ ok: false, code: r.code });

/** Step 1 on a new phone: is the factory join code right? */
app.post('/api/join/check', (req, res) => {
  const r = access.attempt(req.ip, req.body?.code);
  return r.ok ? res.json({ ok: true }) : refuseCode(res, r);
});

/**
 * Sign up: { code, name, stages: ['productId/stageId'], requestedRole } → a new PENDING worker.
 * Or { code, claimId } → an existing worker on a new phone (as picking a name used to be).
 */
app.post('/api/join', (req, res) => {
  const body = req.body ?? {};
  const r = access.attempt(req.ip, body.code);
  if (!r.ok) return refuseCode(res, r);
  if (body.claimId != null) {
    const w = state.workers.find((x) => x.id === Number(body.claimId) && !isRejected(x));
    if (!w) return res.status(404).json({ ok: false, code: 'unknown-worker' });
    return res.json({ ok: true, claimed: true, worker: w, token: access.issueToken(w.id) });
  }
  const error = checkSignup(body, state.products);
  if (error) return res.status(400).json({ ok: false, code: error });
  const worker = signupWorker(body, state.workers);
  saveSetupNow({ ...pickSetup(state), workers: [...state.workers, worker] });
  console.log(`[join] new worker #${worker.id} ${worker.name.hi} — waiting for the owner`);
  telegram?.send(`🆕 नया कारीगर: ${worker.name?.hi || worker.name?.en || `#${worker.id}`} (#${worker.id}) — आपकी मंज़ूरी का इंतज़ार।
KaamTrack खोलकर मंज़ूर करें।`);
  res.status(201).json({ ok: true, worker, token: access.issueToken(worker.id) });
});

app.get('/api/owner/join-code', requireOwner, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, code: access.code() });
});
app.post('/api/owner/join-code', requireOwner, (req, res) => {
  const r = access.setCode(req.body?.code);
  res.status(r.ok ? 200 : 400).json(r);
});

/** The worker phone making a Store / Supervisor request: who is it, and may they? */
function purchaser(req, res, allowed) {
  const w = state.workers.find((x) => x.id === Number(req.body?.workerId));
  if (!w || !allowed(w)) {
    res.status(403).json({ ok: false, code: 'not-allowed' });
    return null;
  }
  if (!access.checkToken(w.id, req.body?.token)) {
    res.status(403).json({ ok: false, code: 'bad-token' });
    return null;
  }
  return w;
}

/** { workerId, token, kind: 'purchase'|'order'|'receive', row } — a purchase said on a worker phone. */
app.post('/api/worker/purchase', (req, res) => {
  const w = purchaser(req, res, canPurchase);
  if (!w) return;
  const built = buildPurchase(req.body?.kind, req.body?.row, state, w);
  if (built.error) return res.status(400).json({ ok: false, code: built.error });
  saveSetupNow({ ...pickSetup(state), [built.sheet]: [...(state[built.sheet] ?? []), built.row] });
  res.status(201).json({ ok: true, sheet: built.sheet, row: built.row });
});

/** { workerId, token, id, rate } — a supervisor checks a Store person's purchase and adds the rate. */
app.post('/api/worker/purchase-confirm', (req, res) => {
  const w = purchaser(req, res, canConfirmPurchases);
  if (!w) return;
  const row = (state.purchases ?? []).find((r) => r.id === req.body?.id);
  if (!row) return res.status(404).json({ ok: false, code: 'not-found' });
  const patch = confirmPatch(req.body?.rate, w);
  if (patch.error) return res.status(400).json({ ok: false, code: patch.error });
  const purchases = state.purchases.map((r) => (r.id === row.id ? { ...r, ...patch.patch } : r));
  saveSetupNow({ ...pickSetup(state), purchases });
  res.json({ ok: true, row: purchases.find((r) => r.id === row.id) });
});

/** { workerId, token, id?, task: { assignee, productId, stageId, qty, date, orderId? }, raw } — a supervisor gives a task. */
app.post('/api/worker/task', (req, res) => {
  const w = purchaser(req, res, canAssignTasks);
  if (!w) return;
  const t = req.body?.task ?? {};
  const draft = { assignee: Number(t.assignee), productId: t.productId, stageId: t.stageId, qty: Number(t.qty), date: t.date, orderId: t.orderId || null };
  const id = typeof req.body?.id === 'string' && req.body.id.length <= 100 ? req.body.id : `e-task-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const existing = state.ledger.find((e) => e.id === id);
  if (existing) return res.json({ ok: true, duplicate: true, event: existing });
  const incoming = { ...taskEvent(draft, { by: w, raw: typeof req.body?.raw === 'string' ? req.body.raw : '' }), id, ts: Date.now() };
  const shapeError = checkShape(incoming);
  if (shapeError) return res.status(400).json({ ok: false, code: 'malformed', error: shapeError });
  const verdict = applyRules(incoming, state);
  if (!verdict.ok) return res.status(409).json({ ok: false, code: verdict.code });
  const event = { ...stampEvent(state, verdict.event), receivedAt: Date.now() };
  delete event.held;
  storage.appendEvent(event);
  state.ledger.push(event);
  broadcast('event', { event });
  res.status(201).json({ ok: true, event });
});

// ---------- owner voice assistant: optional AI fallback (only with GROQ_API_KEY) ----------
mountAi(app, () => state, requireOwner);
mountUnderstand(app, () => state, requireOwner);
// The owner can also PLACE an order, a purchase, a sale or a task from Telegram (saved only on ✅).
// Setup saves go through checkSetup (as /api/setup); a task goes through checkShape + applyRules
// (as /api/event). No Telegram alert for these: the owner just did it.
function appendOwnerEvent(fields) {
  const incoming = { id: `e-tg-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ts: Date.now(), ...fields };
  if (checkShape(incoming)) return { ok: false, code: 'malformed' };
  const verdict = applyRules(incoming, state);
  if (!verdict.ok) return { ok: false, code: verdict.code };
  const event = { ...stampEvent(state, verdict.event), receivedAt: Date.now() };
  delete event.held;
  storage.appendEvent(event); // disk first, then memory
  state.ledger.push(event);
  broadcast('event', { event });
  return { ok: true, event };
}
const ownerActions = createOwnerActions({
  getState: () => state,
  appendEvent: appendOwnerEvent,
  saveSetup(next) {
    const error = checkSetup(next);
    if (error) return error;
    storage.saveSetup(next);
    Object.assign(state, next);
    broadcast('setup', { setup: next });
    return null;
  },
});
// The owner can also ask by Telegram text or voice note: the same brain, the same Whisper.
const telegram = createTelegram({
  dataDir: DATA_DIR,
  getState: () => state,
  actions: ownerActions,
  brain: {
    answer: (text) => answerOwnerText(text, state, { lang: state.business?.lang === 'en' ? 'en' : 'hi' }),
    transcribe: (audio, mime) => transcribe(audio, mime, { lang: 'hi', prompt: vocabularyPrompt(state, 'hi') }),
  },
});
telegram.mount(app, requireOwner);

// ---------- AI voice: Groq Whisper speech-to-text for phone mics (only with GROQ_API_KEY) ----------
// The owner (PIN) or an approved worker's phone (its sign-up token) may send a clip.
const voiceWho = {
  getState: () => state,
  requireOwner,
  who(req) {
    const pin = req.get('x-owner-pin');
    if (pin != null) return ownerPin.attempt(req.ip, pin).ok ? 'owner' : null;
    const w = state.workers.find((x) => x.id === Number(req.get('x-worker-id')));
    if (!w || isPending(w) || isRejected(w)) return null;
    return access.checkToken(w.id, req.get('x-worker-token') ?? '') ? `worker:${w.id}` : null;
  },
};
mountStt(app, voiceWho);
mountTts(app, { who: voiceWho.who, log: logVoice });
mountEntryUnderstand(app, voiceWho);
mountLive(app, voiceWho);

// ---------- read-only stock / sales / orders views ----------
const RANGES = new Set(['today', 'yesterday', 'week', 'month', 'all']);
const rangeOf = (req, fallback) => (RANGES.has(req.query.range) ? req.query.range : fallback);
const langOf = (req) => (req.query.lang === 'en' ? 'en' : 'hi');
const nameIn = (thing, lang) => thing?.name?.[lang] || thing?.name?.en || thing?.name?.hi || '';

app.get('/api/stock', (req, res) => {
  const lang = langOf(req);
  res.set('Cache-Control', 'no-store');
  res.json({
    ready: readyStock(state).map(({ product, ...r }) => ({ ...r, product: nameIn(product, lang) })),
    wip: wipByStage(state, lang),
    rawMaterial: rawMaterials(state),
  });
});

app.get('/api/sales', (req, res) => {
  const range = rangeOf(req, 'all');
  const lang = langOf(req);
  const rows = (range === 'all' ? allSales(state) : salesIn(state, range)).map((s) => ({
    ...s,
    product: nameIn(state.products.find((p) => p.id === s.productId), lang),
  }));
  res.set('Cache-Control', 'no-store');
  res.json({ range, qty: rows.reduce((n, s) => n + s.qty, 0), revenue: rows.reduce((n, s) => n + s.amount, 0), rows });
});

app.get('/api/purchases', (req, res) => {
  const range = rangeOf(req, 'all');
  const from = rangeStart(range);
  const rows = purchaseRows(state).filter((r) => r.ts >= from);
  res.set('Cache-Control', 'no-store');
  res.json({ range, amount: rows.reduce((n, r) => n + r.amount, 0), rows, byItem: rawMaterials(state) });
});

app.get('/api/orders', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ orders: orderStatuses(state, langOf(req)) });
});

app.get('/api/orders/:ref', (req, res) => {
  const order = findOrder(state, req.params.ref, langOf(req));
  if (!order) return res.status(404).json({ ok: false, error: 'order not found' });
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, order });
});

app.get('/api/briefing', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(briefing(state, rangeOf(req, 'today'), langOf(req)));
});

app.get('/api/materials', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ materials: rawMaterials(state), cover: materialCover(state) });
});

app.get('/api/wages', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(wageSheet(state, rangeOf(req, 'week'), langOf(req)));
});

app.get('/api/export.csv', (req, res) => {
  const range = rangeOf(req, 'week');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="kaamtrack-${range}.csv"`,
    'Cache-Control': 'no-store',
  });
  res.send(`\uFEFF${exportCsv(state, range, langOf(req))}`); // BOM so Excel reads Hindi correctly
});

// One Excel workbook with a tab per sheet (owner PIN): Orders, Production, Stock, Sales, …
app.get('/api/export.xlsx', requireOwner, (req, res) => {
  const range = rangeOf(req, 'month');
  const file = workbook(exportBook(state, range, langOf(req)));
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="kaamtrack-${range}.xlsx"`,
    'Cache-Control': 'no-store',
  });
  res.send(file);
});

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'not found' }));

// ---------- the web app (same origin as the API) ----------
if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR, { index: false }));
  app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(path.join(DIST_DIR, 'index.html')) : next()));
} else {
  app.use((req, res) => res.status(503).send('App not built yet — run "npm run build" (or "npm start").'));
}

// ---------- start ----------
function lanAddresses() {
  // Inside Docker the container only sees its own internal IP; LAN_IP lets you name the host's Wi-Fi IP.
  if (process.env.LAN_IP) return process.env.LAN_IP.split(',').map((ip) => ip.trim()).filter(Boolean);
  if (process.env.IN_DOCKER) return [];
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

async function tlsCredentials() {
  const file = path.join(DATA_DIR, 'tls.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const altNames = [{ type: 2, value: 'localhost' }, ...lanAddresses().map((ip) => ({ type: 7, ip }))];
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'kaamtrack.local' }], {
    days: 825,
    keySize: 2048,
    extensions: [{ name: 'subjectAltName', altNames }],
  });
  const creds = { key: pems.private, cert: pems.cert };
  fs.writeFileSync(file, JSON.stringify(creds));
  return creds;
}

boot();
http.createServer(app).listen(PORT, '0.0.0.0', () => {
  const ips = lanAddresses();
  console.log(`\nKaamTrack is running (no API keys needed)`);
  console.log(`  This computer:   http://localhost:${PORT}`);
  ips.forEach((ip) => console.log(`  Phone (same Wi-Fi, keypad only — no mic): http://${ip}:${PORT}`));
  if (!ips.length && process.env.IN_DOCKER) {
    console.log(`  Phone with MIC:  https://<this computer's Wi-Fi IP>:${HTTPS_PORT}   (find it with ipconfig / ip addr;`);
    console.log(`                   or start with LAN_IP=<that IP> docker compose up to print it here)`);
  }
});
if (HTTPS_ON) {
  tlsCredentials()
    .then((creds) =>
      https.createServer(creds, app).listen(HTTPS_PORT, '0.0.0.0', () => {
        lanAddresses().forEach((ip) =>
          console.log(`  Phone with MIC:  https://${ip}:${HTTPS_PORT}   (accept the certificate warning once)`),
        );
        console.log('');
      }),
    )
    .catch((err) => console.warn('[https] could not start:', err.message));
}
