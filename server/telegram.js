// Optional Telegram alerts for the OWNER only. Off unless TELEGRAM_BOT_TOKEN is set.
//
// The owner connects once from Data & PIN: the app gives a t.me link with a one-time code, the owner
// taps Start in Telegram, and the server (polling getUpdates for up to 10 minutes) saves that chat.
// TELEGRAM_CHAT_ID can be set instead. The chat id lives in DATA_DIR/telegram.json.
//
// What is sent: the evening summary at the owner's time (default 7 PM; it lists late orders, purchases
// to check, short handovers and tasks behind), every new sale and raw-material purchase, and a new
// worker waiting for approval. Never worker production entries. Plain text; a Telegram failure never
// affects the app.
//
//   GET  /api/owner/telegram             { enabled, connected, bot }
//   POST /api/owner/telegram/connect     → { link } (t.me/<bot>?start=<code>)
//   POST /api/owner/telegram/test        sends a test message
//   POST /api/owner/telegram/disconnect  forgets the saved chat (Telegram itself is untouched)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eveningSummary, summaryDue } from '../src/lib/eveningSummary.js';
import { minutesOf, summaryTime } from '../src/lib/voiceTask.js';
import { itemLabel } from '../src/lib/voicePurchase.js';

const TOKEN = () => (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const API = () => process.env.TELEGRAM_API_URL || 'https://api.telegram.org';
const CONNECT_MS = 10 * 60 * 1000;
const SUMMARY_WINDOW_MIN = 120; // after a restart, send a missed summary only within 2 hours of its time

export const telegramEnabled = () => /^\d+:[\w-]{20,}$/.test(TOKEN());

async function call(method, body, { timeoutMs = 10000 } = {}) {
  const res = await fetch(`${API()}/bot${TOKEN()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await res.json().catch(() => null);
  if (!json?.ok) throw new Error(`telegram ${method} ${res.status}`); // never include the token
  return json.result;
}

const inr = (v) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(v) || 0);
const productName = (state, id, fallback) => fallback?.hi || fallback?.en || (state?.products ?? []).find((p) => p.id === id)?.name?.hi || '';
const designOf = (state, id) => {
  const p = (state?.products ?? []).find((x) => x.id === id);
  return p ? `${p.name?.hi || p.name?.en || ''}${p.code ? ` (डिज़ाइन ${p.code})` : ''}` : '';
};

/** One sale (an owner's Sales-sheet row, or a voice sale from the ledger) as a short message. */
export function saleText(state, s) {
  const qty = Number(s.qty ?? s.sold) || 0;
  const rate = s.rate !== '' && s.rate != null ? Number(s.rate) : s.price != null ? Number(s.price) : null;
  const amount = s.amount != null ? Number(s.amount) : rate != null ? rate * qty : null;
  const what = designOf(state, s.productId) || productName(state, s.productId, s.productName);
  const by = s.workerName?.hi || s.workerName?.en || '';
  return `💰 बिक्री: ${inr(qty)} पीस ${what}${s.party ? ` — ${s.party}` : ''}${amount ? ` · ₹${inr(amount)}` : ''}${by ? ` (${by})` : ''}`;
}

/** One raw-material purchase / purchase order row as a short message. */
export function purchaseText(row, kind = 'purchase') {
  const rate = row.rate !== '' && row.rate != null ? Number(row.rate) : null;
  const amount = rate != null ? rate * (Number(row.qty) || 0) : null;
  const head = kind === 'order' ? '📦 ख़रीद ऑर्डर' : row.poId ? '📦 माल आया' : '🧾 ख़रीद';
  const by = row.byName ? ` (${row.byName})` : '';
  return `${head}: ${inr(row.qty)} ${row.unit ?? ''} ${itemLabel(row.item, 'hi')}${row.party ? ` — ${row.party}` : ''}${rate != null ? ` · ₹${inr(rate)}/${row.unit || 'यूनिट'}` : ''}${amount ? ` = ₹${inr(amount)}` : ''}${by}${row.toCheck ? ' · ⚠️ जाँचनी है' : ''}`.replace(/\s+/g, ' ');
}

const rowKey = (r) => r?.id ?? JSON.stringify(r);
/** New rows in a sheet between two setups. */
const added = (before, after, sheet) => {
  const old = new Set((before?.[sheet] ?? []).map(rowKey));
  return (after?.[sheet] ?? []).filter((r) => !old.has(rowKey(r)));
};

const dayKey = (d = new Date()) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export function createTelegram({ dataDir, getState, now = () => new Date() }) {
  const file = path.join(dataDir, 'telegram.json');
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch {
    saved = {};
  }
  const save = () => {
    try {
      fs.writeFileSync(file, JSON.stringify(saved));
    } catch (e) {
      console.warn('[telegram] could not save settings:', e.message);
    }
  };
  const chatId = () => (process.env.TELEGRAM_CHAT_ID || '').trim() || saved.chatId || null;

  let botName = null;
  let pending = null; // { code, until }
  let offset = 0;
  let polling = false;

  async function bot() {
    if (!telegramEnabled()) return null;
    if (botName) return botName;
    try {
      botName = (await call('getMe')).username ?? null;
    } catch (e) {
      console.warn('[telegram] getMe failed:', e.message);
    }
    return botName;
  }

  /** Send to the owner's chat. Resolves true/false; never throws. */
  async function send(text) {
    const id = chatId();
    if (!telegramEnabled() || !id || !text) return false;
    try {
      await call('sendMessage', { chat_id: id, text: String(text).slice(0, 4000), disable_web_page_preview: true });
      return true;
    } catch (e) {
      console.warn('[telegram] send failed:', e.message);
      return false;
    }
  }

  async function poll() {
    if (polling) return;
    polling = true;
    try {
      while (pending && Date.now() < pending.until) {
        let updates = [];
        try {
          updates = await call('getUpdates', { offset, timeout: 20, allowed_updates: ['message'] }, { timeoutMs: 30000 });
        } catch (e) {
          console.warn('[telegram] getUpdates failed:', e.message);
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }
        for (const u of updates) {
          offset = Math.max(offset, u.update_id + 1);
          const text = String(u.message?.text ?? '').trim();
          const m = /^\/start\s+(\S+)/.exec(text);
          if (pending && m && m[1] === pending.code && u.message?.chat?.id != null) {
            saved.chatId = String(u.message.chat.id);
            pending = null;
            save();
            console.log('[telegram] owner chat connected');
            await send('✅ KaamTrack जुड़ गया। अब मालिक की सूचनाएँ यहीं आएँगी।\nKaamTrack is connected. Owner alerts will come here.');
          }
        }
      }
    } finally {
      pending = null;
      polling = false;
    }
  }

  // ---------- the evening summary ----------
  function maybeSendSummary() {
    if (!telegramEnabled() || !chatId()) return;
    const state = getState();
    const t = now();
    const today = dayKey(t);
    if (saved.summaryDay === today || !summaryDue(state?.business, t)) return;
    const late = t.getHours() * 60 + t.getMinutes() - minutesOf(summaryTime(state?.business));
    saved.summaryDay = today; // once a day, even if it was too late to send
    save();
    if (late > SUMMARY_WINDOW_MIN) return;
    let text = '';
    try {
      text = eveningSummary(state, 'hi', t).text;
    } catch (e) {
      console.warn('[telegram] summary failed:', e.message);
    }
    send(text);
  }
  const timer = setInterval(maybeSendSummary, 60 * 1000);
  timer.unref?.();

  /** Mount the owner routes. requireOwner: the owner PIN middleware from index.js. */
  function mount(app, requireOwner) {
    app.get('/api/owner/telegram', requireOwner, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, enabled: telegramEnabled(), connected: Boolean(chatId()), bot: await bot(), fromEnv: Boolean(process.env.TELEGRAM_CHAT_ID) });
    });
    app.post('/api/owner/telegram/connect', requireOwner, async (req, res) => {
      if (!telegramEnabled()) return res.status(400).json({ ok: false, code: 'no-token' });
      const name = await bot();
      if (!name) return res.status(502).json({ ok: false, code: 'telegram-error' });
      pending = { code: crypto.randomBytes(9).toString('base64url'), until: Date.now() + CONNECT_MS };
      poll();
      res.json({ ok: true, link: `https://t.me/${name}?start=${pending.code}` });
    });
    app.post('/api/owner/telegram/test', requireOwner, async (req, res) => {
      const ok = await send('🔔 KaamTrack टेस्ट सूचना — सब ठीक है।\nKaamTrack test alert — all good.');
      res.status(ok ? 200 : 400).json({ ok, code: ok ? undefined : 'not-sent' });
    });
    app.post('/api/owner/telegram/disconnect', requireOwner, (req, res) => {
      delete saved.chatId;
      save();
      res.json({ ok: true, connected: Boolean(chatId()) });
    });
    if (telegramEnabled()) console.log('[telegram] owner alerts on');
  }

  /**
   * A setup was saved: tell the owner about new sales, purchases and purchase orders.
   * A bulk change (restore, many rows at once) becomes one line instead of a flood.
   */
  function notifySetup(before, after) {
    if (!telegramEnabled() || !chatId()) return;
    const lines = [
      ...added(before, after, 'sales').filter((r) => r.productId && Number(r.qty) > 0).map((r) => saleText(after, r)),
      ...added(before, after, 'purchases').filter((r) => String(r.item ?? '').trim() && Number(r.qty) > 0).map((r) => purchaseText(r)),
      ...added(before, after, 'purchaseOrders').filter((r) => String(r.item ?? '').trim() && Number(r.qty) > 0).map((r) => purchaseText(r, 'order')),
    ];
    if (!lines.length) return;
    const NL = String.fromCharCode(10);
    send(lines.length > 5 ? `📋 ${lines.length} नई बिक्री/ख़रीद एक साथ दर्ज हुईं।${NL}${lines.slice(0, 5).join(NL)}${NL}…` : lines.join(NL));
  }

  /** A ledger event was saved: only sales are sent (never production entries). */
  function notifyEvent(event) {
    if (event?.type === 'sale' && !event.held) send(saleText(getState(), event));
  }

  return { send, mount, maybeSendSummary, notifySetup, notifyEvent, stop: () => clearInterval(timer) };
}
