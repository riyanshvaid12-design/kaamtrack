// Optional Telegram alerts for the OWNER only. Off unless TELEGRAM_BOT_TOKEN is set.
//
// The owner connects once from Data & PIN: the app gives a t.me link with a one-time code, the owner
// taps Start in Telegram, and the server (polling getUpdates for up to 10 minutes) saves that chat.
// TELEGRAM_CHAT_ID can be set instead. The chat id lives in DATA_DIR/telegram.json.
//
// The owner can also WRITE to the bot (text or a voice note) and ask anything the voice assistant
// answers ("aaj kitna bana?", "Mehta ka order kahan hai?", "resham kitna bacha?"). Voice notes go
// through the same Whisper as the phone mic. Only the connected owner chat is answered.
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
import { productionAlerts } from './prodAlerts.js';
import fs from 'node:fs';
import path from 'node:path';
import { eveningSummary, summaryDue } from '../src/lib/eveningSummary.js';
import { minutesOf, summaryTime } from '../src/lib/voiceTask.js';
import { itemLabel } from '../src/lib/voicePurchase.js';
import { isNewOrder, mergeOrder, missingOf, orderSpeech, parseOrderFields } from '../src/lib/ownerOrder.js';

const TOKEN = () => (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const API = () => process.env.TELEGRAM_API_URL || 'https://api.telegram.org';
const CONNECT_MS = 10 * 60 * 1000;
const SUMMARY_WINDOW_MIN = 120; // after a restart, send a missed summary only within 2 hours of its time

export const telegramEnabled = () => /^\d+:[\w-]{20,}$/.test(TOKEN());

async function call(method, body, { timeoutMs = 10000, signal = null } = {}) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetch(`${API()}/bot${TOKEN()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const json = await res.json().catch(() => null);
  if (!json?.ok) throw Object.assign(new Error(`telegram ${method} ${res.status}`), { status: res.status }); // never include the token
  return json.result;
}

/** Download a file the owner sent (a voice note). Resolves a Buffer, or null. */
async function download(fileId, maxBytes = 3 * 1024 * 1024) {
  try {
    const f = await call('getFile', { file_id: fileId });
    if (!f?.file_path || (f.file_size && f.file_size > maxBytes)) return null;
    const res = await fetch(`${API()}/file/bot${TOKEN()}/${f.file_path}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length && buf.length <= maxBytes ? buf : null;
  } catch {
    return null;
  }
}

const HELP_TEXT = [
  'नमस्ते जी! मुझसे कारखाने के बारे में कुछ भी पूछिए, लिखकर या 🎙️ वॉइस नोट से:',
  '• आज कितना बना?',
  '• Mehta का ऑर्डर कहाँ है?',
  '• स्टॉक कितना है? रेशम कितना बचा?',
  '• इस हफ़्ते की मज़दूरी?  • आज के टास्क?',
  '/briefing — आज का सारांश अभी (शाम को अपने-आप भी आता है)',
  '/order — नया ऑर्डर (जैसे: नया ऑर्डर Sharma, डिज़ाइन 7, 500 पीस, 20 तारीख तक)',
  '/wages — इस हफ़्ते की मज़दूरी मंज़ूर करें',
  'नए कारीगर, ख़रीद और बिक्री की सूचना पर ✅ / ❌ बटन दबाकर मंज़ूर या नामंज़ूर करें।',
].join(String.fromCharCode(10));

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

/**
 * brain (optional): { answer(text) → Promise<string>, transcribe(buffer, mime) → Promise<{ok,text}> }.
 * Without it the bot only sends alerts.
 * actions (optional): server/ownerActions.js. With it, alerts carry ✅ / ❌ buttons and the owner can
 * add orders (/order) and approve wages (/wages). Only the connected owner chat can press or order.
 */
export function createTelegram({ dataDir, getState, now = () => new Date(), brain = null, actions = null }) {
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

  /** Send to the owner's chat (optionally with ✅ / ❌ buttons). Resolves true/false; never throws. */
  async function send(text, buttons = null) {
    const id = chatId();
    if (!telegramEnabled() || !id || !text) return false;
    try {
      const markup = buttons?.length ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.label, callback_data: remember(b.act) }))) } } : {};
      await call('sendMessage', { chat_id: id, text: String(text).slice(0, 4000), disable_web_page_preview: true, ...markup });
      return true;
    } catch (e) {
      console.warn('[telegram] send failed:', e.message, e.cause?.code ?? '');
      return false;
    }
  }

  // ---------- ✅ / ❌ buttons ----------
  // A button carries only a short random key; what it does is saved here (and in telegram.json, so a
  // restart doesn't break old buttons). A key works once: it is forgotten as soon as it is used.
  const MAX_ACTIONS = 300;
  function remember(act) {
    saved.actions ??= {};
    const key = crypto.randomBytes(6).toString('base64url');
    saved.actions[key] = { ...act, at: Date.now() };
    const keys = Object.keys(saved.actions);
    if (keys.length > MAX_ACTIONS) for (const k of keys.slice(0, keys.length - MAX_ACTIONS)) delete saved.actions[k];
    save();
    return key;
  }
  const yesNo = (kind, ref, yes = '✅ मंज़ूर', no = '❌ नामंज़ूर') => [[{ label: yes, act: { kind, ref, yes: true } }, { label: no, act: { kind, ref, yes: false } }]];

  const DONE = {
    approved: '✅ मंज़ूर कर दिया।',
    rejected: '❌ नामंज़ूर कर दिया।',
  };
  const PROBLEM = {
    already: 'ℹ️ यह पहले ही हो चुका है।',
    'not-found': 'ℹ️ यह अब ऐप में नहीं मिला।',
    changed: '⚠️ मज़दूरी बदल गई है। /wages फिर भेजिए।',
    'period-changed': '⚠️ हफ़्ता बदल गया है। /wages फिर भेजिए।',
    'has-receipts': '⚠️ इस ऑर्डर पर माल आ चुका है, इसलिए हटाया नहीं। ऐप में देखें।',
    'bad-order': '⚠️ ऑर्डर अधूरा या गलत है, नहीं लिखा। फिर से भेजिए।',
    expired: 'ℹ️ यह बटन पुराना है। ऐप में देखें।',
  };
  const outcome = (r) => (r.ok ? r.text ?? DONE[r.done] ?? '✅ हो गया।' : PROBLEM[r.code] ?? '⚠️ नहीं हो सका। ऐप में देखें।');

  /** Run one saved button action. Sync on purpose: two quick taps can't both run it. */
  function runAction(act) {
    const a = actions;
    switch (act.kind) {
      case 'worker':
        return a.worker(act.ref, act.yes);
      case 'purchase': {
        const r = a.purchase(act.ref, act.yes);
        return r.ok && !act.yes ? { ...r, text: '❌ ख़रीद हटा दी।' } : r;
      }
      case 'po':
        return a.purchaseOrder(act.ref, act.yes);
      case 'sale': {
        const r = a.sale(act.ref, act.yes);
        return r.ok && !act.yes ? { ...r, text: '❌ बिक्री रद्द कर दी।' } : r;
      }
      case 'wage':
        return a.wage(act.ref);
      case 'wages': {
        const results = act.ref.map((w) => a.wage(w));
        const n = results.filter((r) => r.ok).length;
        if (!n) return results.find((r) => !r.ok && r.code !== 'already') ?? { ok: false, code: 'already' };
        return { ok: true, text: `✅ ${n} कारीगरों की मज़दूरी मंज़ूर।${n < results.length ? ` ${results.length - n} नहीं हुईं (पहले हो चुकी या बदल गईं)।` : ''}` };
      }
      case 'order': {
        if (!act.yes) return { ok: true, text: orderSpeech('hi', 'cancelled') };
        const r = a.addOrder(act.ref);
        return r.ok ? { ...r, text: `✅ ${orderSpeech('hi', 'saved', { number: r.row.number })}` } : r;
      }
      default:
        return { ok: false, code: 'expired' };
    }
  }

  async function handleCallback(cq) {
    const from = String(cq.message?.chat?.id ?? '');
    if (!actions || !chatId() || from !== chatId()) return; // only the owner's own chat may press
    const key = String(cq.data ?? '');
    const act = saved.actions?.[key];
    let r;
    if (!act) r = { ok: false, code: 'expired' };
    else {
      delete saved.actions[key];
      save();
      try {
        r = runAction(act);
      } catch (e) {
        console.warn('[telegram] action failed:', e.message);
        r = { ok: false, code: 'error' };
      }
    }
    const line = outcome(r);
    call('answerCallbackQuery', { callback_query_id: cq.id, text: line.slice(0, 190) }).catch(() => {});
    if (!cq.message?.message_id) return;
    // Keep the other buttons only on a wages list (each worker is its own button); else remove them.
    const keep = act?.kind === 'wage' ? (cq.message.reply_markup?.inline_keyboard ?? []).map((row) => row.filter((b) => b.callback_data !== key)).filter((row) => row.length) : [];
    await call('editMessageText', {
      chat_id: from,
      message_id: cq.message.message_id,
      text: `${String(cq.message.text ?? '').slice(0, 3500)}\n\n${line}`,
      disable_web_page_preview: true,
      ...(keep.length ? { reply_markup: { inline_keyboard: keep } } : {}),
    }).catch((e) => console.warn('[telegram] edit failed:', e.message));
  }

  // ---------- the owner adds an order (text or voice note) ----------
  // Same reader as the voice assistant (ownerOrder.js). Nothing is saved until the owner taps ✅,
  // and then ownerActions.addOrder checks it again against the current designs.
  const ORDER_MS = 10 * 60 * 1000;
  let orderDraft = null; // { draft, asking, tries, until }
  const CANCEL = /^(\/cancel|cancel|रद्द|रहने दो|नहीं|nahi|no|बस)(\s|$|[।.!])/i;

  async function orderTurn(text) {
    const products = getState()?.products ?? [];
    if (orderDraft && Date.now() > orderDraft.until) orderDraft = null;
    const isCmd = /^\/order\b/i.test(text);
    const body = text.replace(/^\/order(@\w+)?\s*/i, '');
    if (!orderDraft) {
      if (!isCmd && !isNewOrder(text)) return false;
      orderDraft = { draft: parseOrderFields(body, { products, now: now() }), asking: null, tries: 0 };
    } else {
      if (CANCEL.test(text.trim()) && !/\d/.test(text)) {
        orderDraft = null;
        await send(orderSpeech('hi', 'cancelled'));
        return true;
      }
      orderDraft.draft = mergeOrder(orderDraft.draft, body, { products, now: now(), asking: orderDraft.asking });
    }
    orderDraft.until = Date.now() + ORDER_MS;
    const miss = missingOf(orderDraft.draft);
    if (miss.length) {
      if (++orderDraft.tries > 3) {
        orderDraft = null;
        await send(orderSpeech('hi', 'gaveUp'));
        return true;
      }
      orderDraft.asking = miss[0];
      await send(`${orderSpeech('hi', 'ask', { draft: orderDraft.draft })}\n(रद्द करने के लिए "रद्द" लिखिए)`);
      return true;
    }
    const draft = orderDraft.draft;
    orderDraft = null;
    if (actions.checkOrder(draft)) {
      await send(PROBLEM['bad-order']);
      return true;
    }
    await send(`📝 ${orderSpeech('hi', 'confirm', { draft, products })}`, yesNo('order', draft, '✅ ऑर्डर लिखो', '❌ रद्द'));
    return true;
  }

  /** /wages: this week's wages still to approve, one button per worker and one for all. */
  async function wagesTurn() {
    const { from, to, rows } = actions.wagesToApprove();
    if (!rows.length) return send(`✅ इस हफ़्ते (${from} से ${to}) की कोई मज़दूरी मंज़ूरी के लिए बाकी नहीं है।`);
    const shown = rows.slice(0, 10);
    const ref = (r) => ({ payee: r.workerId, from, to, pieces: r.pieces, amount: r.amount });
    const total = shown.reduce((n, r) => n + r.amount, 0);
    const lines = shown.map((r) => `• ${r.worker}: ${inr(r.pieces)} पीस · ₹${inr(r.amount)}${r.status === 'changed' ? ' (बदली)' : ''}`);
    const buttons = shown.map((r) => [{ label: `✅ ${r.worker} ₹${inr(r.amount)}`.slice(0, 60), act: { kind: 'wage', ref: ref(r) } }]);
    if (shown.length > 1) buttons.push([{ label: `✅ सब मंज़ूर ₹${inr(total)}`, act: { kind: 'wages', ref: shown.map(ref) } }]);
    const more = rows.length > shown.length ? `\n…और ${rows.length - shown.length}, ऐप में देखें।` : '';
    await send(`💵 मज़दूरी मंज़ूर करें (${from} से ${to}):\n${lines.join('\n')}${more}`, buttons);
  }

  // ---------- listening to the bot: the connect code, and the owner's questions ----------
  let stopped = false;
  const loopAbort = new AbortController();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms).unref?.());

  async function handle(u) {
    if (u.callback_query) return handleCallback(u.callback_query);
    const msg = u.message;
    if (!msg?.chat) return;
    const from = String(msg.chat.id);
    const text = String(msg.text ?? '').trim();
    const m = /^\/start\s+(\S+)/.exec(text);
    if (pending && m && m[1] === pending.code) {
      saved.chatId = from;
      pending = null;
      save();
      console.log('[telegram] owner chat connected');
      await send('✅ KaamTrack जुड़ गया। अब मालिक की सूचनाएँ यहीं आएँगी, और आप यहीं लिखकर या बोलकर कुछ भी पूछ सकते हैं।\nKaamTrack is connected. Alerts come here, and you can ask anything by text or voice note.');
      return;
    }
    if (!brain || !chatId() || from !== chatId()) return; // only the owner's own chat is answered
    if (/^\/(start|help)\b/.test(text)) return void send(HELP_TEXT);
    if (/^\/(summary|briefing)\b|^(summary|briefing|सारांश|ब्रीफ़िंग|ब्रीफिंग)$/i.test(text)) {
      let sum = '';
      try {
        sum = eveningSummary(getState(), 'hi', now()).text;
      } catch {
        /* ignore */
      }
      return void send(sum || 'अभी सारांश नहीं बन सका।');
    }
    if (actions && /^\/wages\b/i.test(text)) return wagesTurn();
    const voice = msg.voice ?? msg.audio ?? null;
    call('sendChatAction', { chat_id: from, action: 'typing' }).catch(() => {});
    let question = text;
    let heard = '';
    if (voice?.file_id) {
      if ((voice.duration ?? 0) > 90) return void send('🎙️ वॉइस नोट 1 मिनट से छोटा भेजिए।');
      const audio = await download(voice.file_id);
      const r = audio ? await brain.transcribe(audio, voice.mime_type || 'audio/ogg').catch(() => null) : null;
      if (!r?.ok || !r.text) return void send('🎙️ आवाज़ समझ नहीं आई। एक बार फिर बोलिए या लिखकर भेजिए।');
      question = heard = r.text;
    }
    if (!question) return;
    if (actions && (await orderTurn(question))) return;
    let answer = '';
    try {
      answer = await brain.answer(question);
    } catch (e) {
      console.warn('[telegram] answer failed:', e.message);
    }
    await send(`${heard ? `🎙️ “${heard}”\n\n` : ''}${answer || 'माफ़ कीजिए, अभी जवाब नहीं बन सका। थोड़ी देर में फिर पूछिए।'}`);
  }

  async function loop() {
    if (polling) return;
    polling = true;
    try {
      while (!stopped && telegramEnabled() && (pending || (brain && chatId()))) {
        if (pending && Date.now() > pending.until) pending = null;
        let updates = [];
        const t0 = Date.now();
        try {
          updates = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, { timeoutMs: 35000, signal: loopAbort.signal });
        } catch (e) {
          if (stopped) break;
          // 409: another copy of the app (a laptop?) is reading the same bot. Back off, don't fight.
          console.warn('[telegram] getUpdates failed:', e.message);
          await wait(e.status === 409 ? 30000 : 5000);
          continue;
        }
        for (const u of updates) {
          offset = Math.max(offset, u.update_id + 1);
          handle(u).catch((e) => console.warn('[telegram] message failed:', e.message));
        }
        if (!updates.length && Date.now() - t0 < 1000) await wait(1000); // never spin
      }
    } finally {
      polling = false;
    }
  }
  const poll = loop;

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
  const timer = setInterval(() => {
    maybeSendSummary();
    loop(); // (re)start listening if it stopped (e.g. after the owner connected)
  }, 60 * 1000);
  timer.unref?.();
  setTimeout(() => loop(), 0);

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
    // "Send to Telegram" on the dashboard: today's briefing / evening summary to the owner's chat now.
    app.post('/api/owner/telegram/briefing', requireOwner, async (req, res) => {
      if (!telegramEnabled()) return res.status(400).json({ ok: false, code: 'no-token' });
      if (!chatId()) return res.status(400).json({ ok: false, code: 'not-connected' });
      const lang = req.body?.lang === 'en' ? 'en' : 'hi';
      let text = '';
      try {
        text = eveningSummary(getState(), lang, now()).text;
      } catch (e) {
        console.warn('[telegram] briefing failed:', e.message);
      }
      const ok = await send(text);
      res.status(ok ? 200 : 502).json({ ok, code: ok ? undefined : 'not-sent' });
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
    // A Store person's purchase waiting for a check, or a purchase order a worker made: ✅ / ❌ buttons.
    const purchases = added(before, after, 'purchases').filter((r) => String(r.item ?? '').trim() && Number(r.qty) > 0);
    const orders = added(before, after, 'purchaseOrders').filter((r) => String(r.item ?? '').trim() && Number(r.qty) > 0);
    const asks = [];
    const lines = [...added(before, after, 'sales').filter((r) => r.productId && Number(r.qty) > 0).map((r) => saleText(after, r))];
    for (const r of purchases) {
      if (actions && r.toCheck && r.id) asks.push([purchaseText(r), yesNo('purchase', r.id)]);
      else lines.push(purchaseText(r));
    }
    for (const r of orders) {
      if (actions && r.by != null && r.id) asks.push([purchaseText(r, 'order'), yesNo('po', r.id)]);
      else lines.push(purchaseText(r, 'order'));
    }
    const NL = String.fromCharCode(10);
    if (lines.length + asks.length > 5) {
      // A bulk change (restore, many rows at once) is one line, not a flood; approvals are in the app.
      const all = [...lines, ...asks.map((a) => a[0])];
      return void send(`📋 ${all.length} नई बिक्री/ख़रीद एक साथ दर्ज हुईं।${NL}${all.slice(0, 5).join(NL)}${NL}…`);
    }
    if (lines.length) send(lines.join(NL));
    for (const [text, buttons] of asks) send(text, buttons);
  }

  /** A worker signed up on a phone: the owner can approve or reject right here. */
  function notifySignup(worker) {
    const name = worker.name?.hi || worker.name?.en || `#${worker.id}`;
    if (!actions) return send(`🆕 नया कारीगर: ${name} (#${worker.id}) — आपकी मंज़ूरी का इंतज़ार।${String.fromCharCode(10)}KaamTrack खोलकर मंज़ूर करें।`);
    return send(`🆕 नया कारीगर: ${name} (#${worker.id})${worker.requestedRole && worker.requestedRole !== 'worker' ? ` · माँगा: ${worker.requestedRole}` : ''} — आपकी मंज़ूरी का इंतज़ार।`, yesNo('worker', worker.id));
  }

  /** A ledger event was saved: only sales are sent (never production entries). */
  function notifyEvent(event) {
    if (event?.type === 'sale' && !event.held) send(saleText(getState(), event), actions && event.workerId > 0 ? yesNo('sale', event.id) : null);
    // Production problems (many rejects, short handover, odd count) and finished tasks, as they happen.
    else for (const line of productionAlerts(getState(), event)) send(line);
  }

  const stop = () => {
    stopped = true;
    clearInterval(timer);
    loopAbort.abort();
  };
  return { send, mount, maybeSendSummary, notifySetup, notifySignup, notifyEvent, handle, stop };
}
