// Gemini Live: ONE voice session that hears, thinks and talks (the phone streams its mic straight to
// Google). The server never sends the API key to a phone: it mints a short-lived, single-use
// ephemeral token, and the phone opens the Live WebSocket with it.
//
//   POST /api/voice/live-token   (worker token or owner PIN, like /api/voice/transcribe)
//     → { ok:true, token, url, model }  |  { ok:false, code: 'off'|'busy'|'error', why? }
//
// The model is checked once (a real setup → setupComplete round trip) and remembered, so a model
// name Google retired never breaks the mic: the next one in the list is used, and with none
// working the phone keeps the old pipeline (Whisper → AI → voice).
import { buildLiveSetup, liveTokenUrl } from './liveSetup.js';

const KEY = () => (process.env.GEMINI_API_KEY || '').trim().replace(/^(['"])(.*)\1$/, '$2');
const API = () => process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com';
export const liveEnabled = () => Boolean(KEY()) && process.env.GEMINI_LIVE !== '0';
const MODELS = () =>
  [
    ...String(process.env.GEMINI_LIVE_MODEL || '').split(','),
    'gemini-3.8-live',
    'gemini-2.5-flash-native-audio-preview-12-2025',
    'gemini-3.1-flash-live-preview',
    'gemini-live-2.5-flash-preview',
  ]
    .map((m) => m.trim())
    .filter((m, i, all) => m && all.indexOf(m) === i);

let mintPath = null; // which auth_tokens version answered
/** A single-use token that can open ONE Live session within a minute, and lasts 30 minutes. */
export async function mintToken({ timeoutMs = 5000 } = {}) {
  const now = Date.now();
  const body = JSON.stringify({
    uses: 1,
    expireTime: new Date(now + 30 * 60000).toISOString(),
    newSessionExpireTime: new Date(now + 2 * 60000).toISOString(),
  });
  let last = { ok: false, code: 'error' };
  for (const v of mintPath ? [mintPath] : ['v1beta', 'v1alpha']) {
    try {
      const res = await fetch(`${API()}/${v}/auth_tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY() },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      if (res.ok) {
        const token = JSON.parse(text)?.name;
        if (token) {
          mintPath = v;
          return { ok: true, token, version: v };
        }
      }
      last = { ok: false, code: 'error', why: `token ${v} ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 160)}` };
      if (res.status !== 404) break;
    } catch (e) {
      last = { ok: false, code: 'error', why: e?.name === 'TimeoutError' ? 'token timeout' : 'token network error' };
      break;
    }
  }
  return last;
}

/** Open a Live session with the token and wait for setupComplete. Resolves { ok, why? }. */
export function probeSession(token, model, { timeoutMs = 7000, WS = globalThis.WebSocket } = {}) {
  return new Promise((resolve) => {
    if (typeof WS !== 'function') return resolve({ ok: false, why: 'no WebSocket in this Node' });
    let ws;
    let settled = false;
    const end = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* closed */
      }
      resolve(r);
    };
    const timer = setTimeout(() => end({ ok: false, why: 'live timeout' }), timeoutMs);
    try {
      ws = new WS(liveTokenUrl(token));
    } catch (e) {
      return end({ ok: false, why: `live open: ${e?.message ?? e}` });
    }
    ws.onopen = () => {
      const setup = buildLiveSetup({
        model,
        system: 'Test. Reply OK.',
        tools: [{ name: 'ping', description: 'test', parameters: { type: 'OBJECT', properties: { n: { type: 'NUMBER' } } } }],
      });
      ws.send(JSON.stringify(setup));
    };
    ws.onmessage = async (m) => {
      try {
        const raw = typeof m.data === 'string' ? m.data : typeof m.data?.text === 'function' ? await m.data.text() : Buffer.from(m.data).toString('utf8');
        if (JSON.parse(raw)?.setupComplete) end({ ok: true });
      } catch {
        /* not JSON */
      }
    };
    ws.onerror = () => {};
    ws.onclose = (e) => end({ ok: false, why: `live closed ${e?.code ?? ''} ${String(e?.reason ?? '').slice(0, 160)}`.trim() });
  });
}

let chosen = null; // { model, until }
let failedUntil = 0;
let lastWhy = '';
/** The first Live model that really opens a session (remembered 30 min; a failure 2 min). */
export async function liveModel() {
  if (chosen && chosen.until > Date.now()) return { ok: true, model: chosen.model };
  if (failedUntil > Date.now()) return { ok: false, why: lastWhy };
  const tried = [];
  for (const model of MODELS()) {
    const t = await mintToken();
    if (!t.ok) {
      tried.push(t.why);
      break; // the key / token service itself fails: no model will do
    }
    const p = await probeSession(t.token, model);
    if (p.ok) {
      chosen = { model, until: Date.now() + 30 * 60000 };
      return { ok: true, model };
    }
    tried.push(`${model}: ${p.why}`);
  }
  lastWhy = tried.join(' · ').slice(0, 400);
  failedUntil = Date.now() + 2 * 60000;
  console.warn(`[live] no Gemini Live model works: ${lastWhy}`);
  return { ok: false, why: lastWhy };
}
export const _resetLive = () => ((chosen = null), (failedUntil = 0), (mintPath = null));

/** For the owner's "Test AI brains": does Gemini Live open, and with which model. */
export async function testLive() {
  if (!liveEnabled()) return { id: 'gemini-live', ok: false, ms: 0, why: 'GEMINI_API_KEY not set' };
  const t0 = Date.now();
  chosen = null;
  failedUntil = 0;
  const r = await liveModel();
  return { id: 'gemini-live', ok: r.ok, ms: Date.now() - t0, ...(r.ok ? { model: r.model } : { why: r.why }) };
}

export function mountLive(app, { who }) {
  const hits = new Map();
  app.post('/api/voice/live-token', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = who(req);
    if (!user) return res.status(403).json({ ok: false, code: 'not-allowed' });
    if (!liveEnabled()) return res.json({ ok: false, code: 'off' });
    const now = Date.now();
    const list = (hits.get(user) ?? []).filter((x) => now - x < 60000);
    if (list.length >= 20) return res.status(429).json({ ok: false, code: 'busy' });
    hits.set(user, [...list, now]);
    if (hits.size > 5000) hits.clear();
    const m = await liveModel();
    if (!m.ok) return res.json({ ok: false, code: 'error', why: m.why });
    const t = await mintToken();
    if (!t.ok) return res.json({ ok: false, code: 'error', why: t.why });
    res.json({ ok: true, token: t.token, url: liveTokenUrl(t.token), model: m.model });
  });
}
