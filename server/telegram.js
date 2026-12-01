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
import { itemLabel, purchaseSpeech, purchaseTurn } from '../src/lib/voicePurchase.js';
import { isNewOrder, mergeOrder, missingOf, orderSpeech, parseOrderFields } from '../src/lib/ownerOrder.js';
import { isOwnerSale, saleTurn } from '../src/lib/ownerSale.js';
import { parseYesNo } from '../src/lib/parse.js';
import { taskTurn } from '../src/lib/voiceTask.js';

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
  'लिखवाइए भी (✅ दबाने पर ही दर्ज होता है):',
  '• नया ऑर्डर Sharma, डिज़ाइन 7, 500 पीस, 20 तारीख तक',
  '• 40 किलो रेशम ख़रीदा Shah Yarn से 600 रुपये किलो',
  '• Gupta ji को 10 साड़ी बेची 850 रुपये',
  '• रमेश, 200 कुर्ते की कटाई आज करो',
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
 * actions (optional): server/ownerActions.js. With it the owner can also PLACE an order, a purchase,
 * a sale or a task (text or voice note); it is saved only after the owner taps ✅. Owner chat only.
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

  /** Send to the owner's chat (optionally with buttons). Resolves true/false; never throws. */
  async function send(text, buttons = null) {
    const id = chatId();
    if (!telegramEnabled() || !id || !text) return false;
    try {
      const markup = buttons?.length ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.label, callback_data: remember(b.act) }))) } } : {};
      await call('sendMessage', { chat_id: id, text: String(text).slice(0, 4000), disable_web_page_preview: true, ...markup });
      return true;
    } catch (e) {
      console.warn('[telegram] send failed:', e.message);
      return false;
    }
  }

  // ---------- the owner places an order, a purchase or a sale (text or voice note) ----------
  // The same conversations as the owner's voice assistant (ownerOrder.js, voicePurchase.js,
  // ownerSale.js). When everything is known the bot reads it back with ✅ / ❌ buttons; only ✅ saves,
  // and ownerActions checks it again against the current data first.
  //
  // A button carries only a short random key; what it saves is kept here (and in telegram.json, so a
  // restart doesn't break it). A key works once: it is forgotten as soon as it is pressed.
  const MAX_ACTIONS = 200;
  function remember(act) {
    saved.actions ??= {};
    const key = crypto.randomBytes(6).toString('base64url');
    saved.actions[key] = { ...act, at: Date.now() };
    const keys = Object.keys(saved.actions);
    if (keys.length > MAX_ACTIONS) for (const k of keys.slice(0, keys.length - MAX_ACTIONS)) delete saved.actions[k];
    save();
    return key;
  }

  function forget(pair) {
    if (!pair || !saved.actions) return;
    for (const [k, a] of Object.entries(saved.actions)) if (a.pair === pair) delete saved.actions[k];
    save();
  }

  const FLOW_MS = 10 * 60 * 1000;
  let active = null; // { kind: 'order'|'purchase'|'sale', flow, until }
  const CANCEL = /^(\/cancel|cancel|रद्द|रहने दो|नहीं|nahi|no|बस)(\s|$|[।.!])/i;
  const NOTHING = '⚠️ जानकारी अधूरी या गलत है, कुछ नहीं लिखा। फिर से भेजिए।';
  const PROBLEM = {
    'bad-order': NOTHING,
    'bad-purchase': NOTHING,
    'bad-sale': NOTHING,
    'not-enough-stock': '⚠️ इतना तैयार माल अब नहीं है, बिक्री नहीं लिखी। फिर से भेजिए।',
    'order-closed': '⚠️ यह ख़रीद ऑर्डर अब खुला नहीं है, कुछ नहीं लिखा।',
    'bad-task': '⚠️ टास्क नहीं दिया जा सका (कारीगर या काम अब ठीक नहीं)। फिर से भेजिए।',
    expired: 'ℹ️ यह बटन पुराना है या पहले ही दबाया जा चुका है। कुछ नया नहीं लिखा।',
  };

  /** A customer order, step by step (as the voice assistant asks). */
  function orderTurn(flow, text, st) {
    const products = st?.products ?? [];
    const body = text.replace(/^\/order(@\w+)?\s*/i, '');
    let f;
    if (!flow) {
      if (!/^\/order\b/i.test(text) && !isNewOrder(text)) return null;
      f = { draft: parseOrderFields(body, { products, now: now() }), tries: 0, asking: null };
    } else f = { ...flow, draft: mergeOrder(flow.draft, body, { products, now: now(), asking: flow.asking }) };
    const miss = missingOf(f.draft);
    if (miss.length) {
      if (++f.tries > 3) return { flow: null, say: orderSpeech('hi', 'gaveUp') };
      f.asking = miss[0];
      return { flow: f, say: orderSpeech('hi', 'ask', { draft: f.draft }) };
    }
    if (actions.checkOrder(f.draft)) return { flow: null, say: NOTHING };
    return { flow: { ...f, confirming: true }, say: orderSpeech('hi', 'confirm', { draft: f.draft, products }) };
  }
  const TURN = {
    sale: (flow, text, st) => saleTurn(flow, text, st, { lang: 'hi' }),
    purchase: (flow, text, st) => purchaseTurn(flow, text, st, { lang: 'hi' }),
    order: orderTurn,
    task: (flow, text, st) => taskTurn(flow, text, st, { lang: 'hi', now: now() }),
  };

  /** One owner message. Resolves true when it was about placing something (and was answered). */
  async function placeTurn(text) {
    const st = getState();
    if (active && Date.now() > active.until) active = null;
    if (active && CANCEL.test(text.trim()) && !/\d/.test(text)) {
      forget(active.pair); // a read-back's buttons stop working once the owner cancels
      active = null;
      await send('ठीक है, रद्द कर दिया। कुछ नहीं लिखा।');
      return true;
    }
    if (active?.flow?.confirming) {
      // Saving is only by the ✅ button, so a typed "हाँ" can never save twice.
      if (parseYesNo(text) === 'yes') {
        await send('👆 ऊपर ✅ बटन दबाइए (या "रद्द" लिखिए)।');
        return true;
      }
      active = null; // something new: start over (the read-back above still has its own buttons)
    }
    let kind = active?.kind ?? null;
    let r = null;
    if (active) r = TURN[kind](active.flow, text, st);
    else {
      // As in the app: a sale first ("…bech di"), then a task, then a purchase, then a new customer order.
      for (const k of ['sale', 'task', 'purchase', 'order']) {
        if (k === 'sale' && !isOwnerSale(text)) continue;
        r = TURN[k](null, text, st);
        if (r) {
          kind = k;
          break;
        }
      }
    }
    if (!r) return false;
    if (r.flow?.confirming) {
      const pair = crypto.randomBytes(6).toString('base64url');
      active = { kind, flow: r.flow, pair, until: Date.now() + FLOW_MS };
      await send(`📝 ${r.say}`, [[{ label: '✅ लिखो', act: { kind, flow: r.flow, pair, yes: true } }, { label: '❌ रद्द', act: { kind, flow: r.flow, pair, yes: false } }]]);
      return true;
    }
    active = r.flow ? { kind, flow: r.flow, until: Date.now() + FLOW_MS } : null;
    await send(r.flow ? `${r.say}\n(रद्द करने के लिए "रद्द" लिखिए)` : r.say || NOTHING);
    return true;
  }

  /** ✅ on a read-back: save through ownerActions. Sync on purpose: two quick taps can't both run. */
  function commit(act) {
    if (!act.yes) return { ok: true, text: '❌ ठीक है, कुछ नहीं लिखा।' };
    const st = getState();
    if (act.kind === 'order') {
      const r = actions.addOrder(act.flow.draft);
      return r.ok ? { ok: true, text: `✅ ${orderSpeech('hi', 'saved', { number: r.row.number })}` } : r;
    }
    if (act.kind === 'purchase') {
      const done = purchaseTurn(act.flow, 'हाँ', st, { lang: 'hi' });
      if (!done?.save) return { ok: false, code: 'bad-purchase' };
      const r = actions.addPurchase(done.save);
      return r.ok ? { ok: true, text: `✅ ${purchaseSpeech('hi', 'saved', { flow: done.done, row: r.row })}` } : r;
    }
    if (act.kind === 'sale') {
      const done = saleTurn(act.flow, 'हाँ', st, { lang: 'hi' });
      if (!done?.save) return { ok: false, code: 'bad-sale' };
      const r = actions.addSale(done.save);
      return r.ok ? { ok: true, text: `✅ ${done.say}` } : r;
    }
    if (act.kind === 'task') {
      const done = taskTurn(act.flow, 'हाँ', st, { lang: 'hi', now: now() });
      if (!done?.save) return { ok: false, code: 'bad-task' };
      const r = actions.addTask(done.save);
      return r.ok ? { ok: true, text: `✅ ${done.say}` } : r;
    }
    return { ok: false, code: 'expired' };
  }

  async function handleCallback(cq) {
    const from = String(cq.message?.chat?.id ?? '');
    if (!actions || !chatId() || from !== chatId()) return; // only the owner's own chat may press
    const key = String(cq.data ?? '');
    const act = saved.actions?.[key];
    let r;
    if (!act) r = { ok: false, code: 'expired' };
    else {
      forget(act.pair); // both buttons of this read-back are spent, whichever was pressed
      if (active?.pair === act.pair) active = null;
      try {
        r = commit(act);
      } catch (e) {
        console.warn('[telegram] save failed:', e.message);
        r = { ok: false, code: 'error' };
      }
    }
    const line = r.ok ? r.text : PROBLEM[r.code] ?? '⚠️ नहीं हो सका। ऐप में देखें।';
    call('answerCallbackQuery', { callback_query_id: cq.id, text: line.slice(0, 190) }).catch(() => {});
    if (!cq.message?.message_id) return;
    await call('editMessageText', { chat_id: from, message_id: cq.message.message_id, text: `${String(cq.message.text ?? '').slice(0, 3500)}\n\n${line}`, disable_web_page_preview: true }).catch((e) =>
      console.warn('[telegram] edit failed:', e.message),
    );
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
    if (actions && (await placeTurn(question))) return;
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
    // Production problems (many rejects, short handover, odd count) and finished tasks, as they happen.
    else for (const line of productionAlerts(getState(), event)) send(line);
  }

  const stop = () => {
    stopped = true;
    clearInterval(timer);
    loopAbort.abort();
  };
  return { send, mount, maybeSendSummary, notifySetup, notifyEvent, handle, stop };
}
