// Optional "AI voice": Groq Whisper speech-to-text for the worker mic and the owner assistant mic.
//
// Safari's built-in speech recognition on iPhone barely catches a normal speaking voice, so phones
// can record a short clip and send it here instead. This module sends the clip to Groq's Whisper
// and returns the text; the phone then runs the SAME parser and read-back as before.
//
// The key stays on the server (GROQ_API_KEY, read from the environment or .env by ./ai.js).
// Without a key, /api/voice/status says { whisper: false } and phones use the browser's own
// speech recognition exactly as before. Any error or timeout here → the phone falls back too.
//
//   GET  /api/voice/status       { ok, whisper }            — may this server transcribe?
//   POST /api/voice/transcribe   body: the raw audio clip   → { ok:true, text } | { ok:false, code }
//        headers: Content-Type (audio/webm, audio/mp4, …), and EITHER X-Owner-Pin (the owner)
//        OR X-Worker-Id + X-Worker-Token (an approved worker's phone). ?lang=hi|en
import express from 'express';
import { aiEnabled } from './ai.js';

const KEY = () => (process.env.GROQ_API_KEY || '').trim();
const MODEL = () => (process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo').trim();
const TIMEOUT_MS = () => Number(process.env.GROQ_STT_TIMEOUT_MS) || 6000;
const URL = () => process.env.GROQ_STT_URL || 'https://api.groq.com/openai/v1/audio/transcriptions';
export const MAX_AUDIO_BYTES = 3 * 1024 * 1024; // ~30 s of phone audio is well under 1 MB
const PER_USER_PER_MIN = 30;
const PER_IP_PER_MIN = 60;

export const sttEnabled = () => aiEnabled() && process.env.GROQ_STT !== '0';

// ---------- the vocabulary hint (Whisper "prompt") ----------
const nameOf = (x) => [x?.name?.hi, x?.name?.en].filter(Boolean);
const uniq = (list) => [...new Set(list.map((s) => String(s).trim()).filter(Boolean))];

/**
 * A short Hindi sentence full of this factory's words, so Whisper spells worker names, designs and
 * stages the way the parser expects, and writes numbers the Hindi way. Whisper reads ~224 tokens
 * of prompt, so it is kept short; the most useful words go first.
 */
export function vocabularyPrompt(state, lang = 'hi') {
  const products = state?.products ?? [];
  const stages = uniq(products.flatMap((p) => (p.stages ?? []).flatMap(nameOf)));
  const designs = uniq(products.flatMap((p) => [...nameOf(p), p.code ? `डिज़ाइन ${p.code}` : '']));
  const workers = uniq((state?.workers ?? []).filter((w) => w.status !== 'rejected').flatMap(nameOf));
  const head =
    lang === 'en'
      ? 'Factory work report. 350 pieces done, 2 rejected, order 12.'
      : 'कारखाने की रिपोर्ट: बुनाई के साढ़े तीन सौ पीस हो गए, सवा सौ पीस, डेढ़ सौ, ढाई सौ, दो रिजेक्ट। हाँ, नहीं, हो गया।';
  let prompt = `${head} काम: ${stages.join(', ')}। डिज़ाइन: ${designs.join(', ')}। कारीगर: ${workers.join(', ')}।`;
  if (prompt.length > 600) prompt = `${prompt.slice(0, 600).replace(/[,،]\s*[^,]*$/, '')}।`;
  return prompt;
}

// Whisper sometimes "hears" these in silence or noise. Never let them become an entry.
const HALLUCINATIONS = [
  /^(thank you|thanks)( for watching)?[.!]*$/i,
  /^(please )?subscribe[.!]*$/i,
  /^(धन्यवाद|शुक्रिया|सब्सक्राइब( करें)?)[।.!]*$/,
  /^[.।…\s-]*$/,
];
export function cleanTranscript(text, prompt = '') {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t || HALLUCINATIONS.some((re) => re.test(t))) return '';
  if (prompt && t.length > 40 && prompt.includes(t)) return ''; // echo of the prompt
  return t.slice(0, 500);
}

const extOf = (mime) => {
  const m = String(mime || '').toLowerCase();
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('flac')) return 'flac';
  return 'webm';
};

/**
 * Send one clip to Groq Whisper.
 * Resolves { ok:true, text } or { ok:false, code: 'no-key'|'empty'|'timeout'|'error' }.
 */
export async function transcribe(audio, mime, { lang = 'hi', prompt = '' } = {}) {
  if (!sttEnabled()) return { ok: false, code: 'no-key' };
  if (!audio?.length) return { ok: false, code: 'empty' };
  const form = new FormData();
  const type = String(mime || 'audio/webm').split(';')[0];
  form.append('file', new Blob([audio], { type }), `clip.${extOf(type)}`);
  form.append('model', MODEL());
  form.append('response_format', 'json');
  form.append('temperature', '0');
  // Hindi: say so (Devanagari output, which the parser knows best). English: let Whisper detect,
  // because en-IN speakers mix in Hindi words. GROQ_STT_LANGUAGE=auto turns the hint off.
  const hint = process.env.GROQ_STT_LANGUAGE ?? (lang === 'en' ? 'auto' : 'hi');
  if (hint && hint !== 'auto') form.append('language', hint);
  if (prompt) form.append('prompt', prompt);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS());
  try {
    const res = await fetch(URL(), { method: 'POST', body: form, signal: controller.signal, headers: { Authorization: `Bearer ${KEY()}` } });
    if (!res.ok) {
      console.warn(`[voice] Groq Whisper answered ${res.status}`);
      return { ok: false, code: 'error' };
    }
    const body = await res.json();
    return { ok: true, text: cleanTranscript(body?.text, prompt) };
  } catch (e) {
    return { ok: false, code: e?.name === 'AbortError' ? 'timeout' : 'error' };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- who may call it, and how often ----------
export function createLimiter(limit, windowMs = 60000) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= limit) {
      hits.set(key, list);
      return false;
    }
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) hits.clear(); // never grow without bound
    return true;
  };
}

/**
 * Mount the routes.
 * who(req) → 'owner' | `worker:<id>` | null (decided by index.js: owner PIN, or an approved worker's token).
 */
export function mountStt(app, { who, getState }) {
  const perUser = createLimiter(PER_USER_PER_MIN);
  const perIp = createLimiter(PER_IP_PER_MIN);

  app.get('/api/voice/status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, whisper: sttEnabled() });
  });

  app.post(
    '/api/voice/transcribe',
    // Check the caller BEFORE reading a big body.
    (req, res, next) => {
      if (!sttEnabled()) return res.json({ ok: false, code: 'no-key' });
      const user = who(req);
      if (!user) return res.status(403).json({ ok: false, code: 'not-allowed' });
      if (!perIp(req.ip) || !perUser(user)) return res.status(429).json({ ok: false, code: 'busy' });
      next();
    },
    express.raw({ type: () => true, limit: MAX_AUDIO_BYTES }),
    async (req, res) => {
      const audio = Buffer.isBuffer(req.body) ? req.body : null;
      if (!audio?.length) return res.status(400).json({ ok: false, code: 'empty' });
      const lang = req.query.lang === 'en' ? 'en' : 'hi';
      const r = await transcribe(audio, req.get('content-type'), { lang, prompt: vocabularyPrompt(getState(), lang) });
      res.json(r);
    },
  );
  // A clip that is too big: a clear code instead of an HTML error page.
  app.use('/api/voice', (err, req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ ok: false, code: 'too-big' });
    next(err);
  });
  if (sttEnabled()) console.log(`[voice] AI voice on: Groq Whisper (${MODEL()}) for phone mics`);
}
