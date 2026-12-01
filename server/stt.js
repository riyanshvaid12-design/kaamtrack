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
import './ai.js'; // loads .env
import { aiLogEntries, hasProvider, providers, speechToText, testProviders } from './llm.js';
import { ttsEnabled } from './tts.js';
import { liveEnabled, testLive } from './live.js';

// large-v3 (not turbo): clearly better at Hindi numbers ("डेढ़ सौ" → 150, not "1.520"), ~0.1 s slower (tested 2026-11-30).
const MODEL = () => (process.env.GROQ_STT_MODEL || 'whisper-large-v3').trim();
const TIMEOUT_MS = () => Number(process.env.GROQ_STT_TIMEOUT_MS) || 6000;
export const MAX_AUDIO_BYTES = 3 * 1024 * 1024; // ~30 s of phone audio is well under 1 MB
const PER_USER_PER_MIN = 30;
const PER_IP_PER_MIN = 60;

// Wispr Flow (optional, first when WISPR_API_KEY is set): it takes a base64 16 kHz WAV, so phones send
// WAV only when /api/voice/status says wispr:true. Any Wispr failure → Groq Whisper with the same clip.
const WISPR_KEY = () => (process.env.WISPR_API_KEY || '').trim();
const WISPR_URL = () => process.env.WISPR_API_URL || 'https://platform-api.wisprflow.ai/api/v1/dash/api';
export const wisprEnabled = () => Boolean(WISPR_KEY()) && process.env.GROQ_STT !== '0';
export const sttEnabled = () => (hasProvider('stt') || wisprEnabled()) && process.env.GROQ_STT !== '0';

/** One clip to Wispr Flow. Resolves { ok:true, text } or { ok:false, code, status? }. Never throws. */
export async function wisprTranscribe(audio, { lang = 'hi', words = [], timeoutMs = 6000 } = {}) {
  try {
    const res = await fetch(WISPR_URL(), {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${WISPR_KEY()}` },
      body: JSON.stringify({
        audio: Buffer.from(audio).toString('base64'),
        ...(lang === 'en' ? {} : { language: ['hi'] }),
        context: { app: { name: 'KaamTrack', type: 'other' }, dictionary_context: words.slice(0, 100) },
      }),
    });
    if (!res.ok) {
      console.warn(`[voice] Wispr answered ${res.status}`);
      return { ok: false, code: 'error', status: res.status };
    }
    const body = await res.json();
    return { ok: true, text: String(body?.text ?? '') };
  } catch (e) {
    return { ok: false, code: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : 'error' };
  }
}
/** The factory's own words, for Wispr's dictionary. */
export function vocabularyWords(state) {
  const products = state?.products ?? [];
  return uniq([
    ...products.flatMap((p) => (p.stages ?? []).map(oneName)),
    ...products.map(oneName),
    ...(state?.workers ?? []).filter((w) => w.status !== 'rejected').map(oneName),
  ]);
}

// ---------- the vocabulary hint (Whisper "prompt") ----------
const nameOf = (x) => [x?.name?.hi, x?.name?.en].filter(Boolean);
const uniq = (list) => [...new Set(list.map((s) => String(s).trim()).filter(Boolean))];

/**
 * A short Hindi sentence full of this factory's words, so Whisper spells worker names, designs and
 * stages the way the parser expects, and writes numbers the Hindi way. Whisper reads ~224 tokens
 * of prompt, so it is kept short; the most useful words go first.
 */
// Groq refuses a prompt over 896 BYTES (UTF-8), and every Devanagari letter is 3 bytes: a longer
// prompt made EVERY Hindi clip fail with 400, so the phone fell back to the browser's recogniser
// and the worker's words were lost. Stay well under it.
export const PROMPT_MAX_BYTES = 840;
const bytes = (s) => Buffer.byteLength(s, 'utf8');
const oneName = (x) => x?.name?.hi || x?.name?.en || ''; // one spelling each: bytes are scarce

export function vocabularyPrompt(state, lang = 'hi') {
  const products = state?.products ?? [];
  const stages = uniq(products.flatMap((p) => (p.stages ?? []).map(oneName)));
  const designs = uniq(products.flatMap((p) => [oneName(p), p.code ? `डिज़ाइन ${p.code}` : '']));
  const workers = uniq((state?.workers ?? []).filter((w) => w.status !== 'rejected').map(oneName));
  const head = lang === 'en' ? 'Factory report: 150 pieces done, 2 rejected.' : 'बुनाई के डेढ़ सौ पीस हो गए, दो ख़राब। हाँ, नहीं।';
  let prompt = head;
  // Most useful words first; stop before the byte limit.
  for (const [label, words] of [['काम', stages], ['डिज़ाइन', designs], ['कारीगर', workers]]) {
    let part = '';
    for (const w of words) {
      const next = part ? `${part}, ${w}` : ` ${label}: ${w}`;
      if (bytes(`${prompt}${next}।`) > PROMPT_MAX_BYTES) break;
      part = next;
    }
    if (part) prompt += `${part}।`;
  }
  return prompt;
}
void nameOf;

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
export async function transcribe(audio, mime, { lang = 'hi', prompt = '', words = [] } = {}) {
  if (!sttEnabled()) return { ok: false, code: 'no-key' };
  if (!audio?.length) return { ok: false, code: 'empty' };
  const type = String(mime || 'audio/webm').split(';')[0];
  if (wisprEnabled() && /wav/.test(type)) {
    const w = await wisprTranscribe(audio, { lang, words });
    if (w.ok) return { ok: true, text: cleanTranscript(w.text), provider: 'wispr' };
    if (!hasProvider('stt')) return { ok: false, code: w.code, ...(w.status ? { status: w.status } : {}) };
  }
  if (!hasProvider('stt')) return { ok: false, code: 'no-key' };
  // Hindi: say so (Devanagari output, which the parser knows best). English: let Whisper detect,
  // because en-IN speakers mix in Hindi words. GROQ_STT_LANGUAGE=auto turns the hint off.
  const hint = process.env.GROQ_STT_LANGUAGE ?? (lang === 'en' ? 'auto' : 'hi');
  // Never send a prompt over Groq's byte limit (a 400 for every clip otherwise).
  let p = String(prompt ?? '');
  while (p && bytes(p) > PROMPT_MAX_BYTES) p = p.slice(0, Math.floor(p.length * 0.9));
  prompt = p;
  const makeForm = (model) => {
    const form = new FormData();
    form.append('file', new Blob([audio], { type }), `clip.${extOf(type)}`);
    form.append('model', model);
    form.append('response_format', 'json');
    form.append('temperature', '0');
    if (hint && hint !== 'auto') form.append('language', hint);
    if (prompt) form.append('prompt', prompt);
    return form;
  };
  let r = await speechToText(makeForm, MODEL(), { timeoutMs: TIMEOUT_MS() });
  // A refused request (400) with a prompt: try once more without it, rather than lose the words.
  if (!r.ok && r.status === 400 && prompt) {
    prompt = '';
    r = await speechToText(makeForm, MODEL(), { timeoutMs: TIMEOUT_MS() });
  }
  if (!r.ok) return { ok: false, code: r.code === 'timeout' ? 'timeout' : 'error', ...(r.status ? { status: r.status } : {}) };
  return { ok: true, text: cleanTranscript(r.text, prompt), provider: r.provider };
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
// ---------- the voice log: every attempt, so a problem on a real phone can be seen ----------
const LOG_MAX = 80;
const voiceLog = [];
export function logVoice(entry) {
  voiceLog.push({ at: new Date().toISOString(), ...entry });
  if (voiceLog.length > LOG_MAX) voiceLog.splice(0, voiceLog.length - LOG_MAX);
  const e = voiceLog[voiceLog.length - 1];
  console.log(`[voice] ${e.kind} ${e.who ?? ''} ${e.code ?? ''} ${e.ms != null ? e.ms + 'ms' : ''} ${e.text != null ? JSON.stringify(e.text) : ''}`.replace(/\s+/g, ' ').trim());
}
export const voiceLogEntries = () => voiceLog.slice().reverse();
const metaOf = (q) => {
  try {
    const m = JSON.parse(String(q ?? '').slice(0, 400));
    return m && typeof m === 'object' ? m : null;
  } catch {
    return null;
  }
};

export function mountStt(app, { who, getState, requireOwner }) {
  const perUser = createLimiter(PER_USER_PER_MIN);
  const perIp = createLimiter(PER_IP_PER_MIN);
  const perIpEvents = createLimiter(60);

  // The owner reads it: Data & PIN → Voice log (or GET /api/voice/log with the PIN).
  if (requireOwner)
    app.get('/api/voice/log', requireOwner, (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, model: MODEL(), whisper: sttEnabled(), brain: providers('chat').map((p) => p.id), entries: voiceLogEntries(), ai: aiLogEntries().filter((e) => e.label !== 'whisper') });
    });
  // Owner: "Test AI" — one tiny request to every brain (Gemini, each Groq key, …) and what each said.
  if (requireOwner)
    app.post('/api/voice/ai-test', requireOwner, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const [chat, live] = await Promise.all([testProviders(), testLive()]);
      res.json({ ok: true, results: [...chat, live] });
    });
  // A phone tells the log about a clip that never reached Whisper (silence, or the browser took over).
  app.post('/api/voice/event', express.json({ limit: '4kb' }), (req, res) => {
    if (!perIpEvents(req.ip)) return res.status(429).json({ ok: false });
    const b = req.body ?? {};
    const pick = (k) => (typeof b[k] === 'number' || typeof b[k] === 'boolean' ? b[k] : typeof b[k] === 'string' ? b[k].slice(0, 120) : undefined);
    logVoice({ kind: String(b.kind ?? 'event').slice(0, 20), who: who(req) ?? 'unknown', reason: pick('reason'), clipMs: pick('ms'), openMs: pick('openMs'), level: pick('level'), heard: pick('heard'), bytes: pick('bytes'), ua: pick('ua') });
    res.json({ ok: true });
  });

  app.get('/api/voice/status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, whisper: sttEnabled(), wispr: wisprEnabled(), tts: ttsEnabled(), live: liveEnabled() });
  });

  app.post(
    '/api/voice/transcribe',
    // Check the caller BEFORE reading a big body.
    (req, res, next) => {
      if (!sttEnabled()) return res.json({ ok: false, code: 'no-key' });
      const user = who(req);
      if (!user) {
        logVoice({ kind: 'refused', code: 'not-allowed', who: req.get('x-owner-pin') != null ? 'owner (wrong PIN)' : `worker ${req.get('x-worker-id') ?? '?'} (no valid token)` });
        return res.status(403).json({ ok: false, code: 'not-allowed' });
      }
      if (!perIp(req.ip) || !perUser(user)) {
        logVoice({ kind: 'refused', code: 'busy', who: user });
        return res.status(429).json({ ok: false, code: 'busy' });
      }
      req.voiceUser = user;
      next();
    },
    express.raw({ type: () => true, limit: MAX_AUDIO_BYTES }),
    async (req, res) => {
      const audio = Buffer.isBuffer(req.body) ? req.body : null;
      if (!audio?.length) return res.status(400).json({ ok: false, code: 'empty' });
      const lang = req.query.lang === 'en' ? 'en' : 'hi';
      const t0 = Date.now();
      const r = await transcribe(audio, req.get('content-type'), { lang, prompt: vocabularyPrompt(getState(), lang), words: vocabularyWords(getState()) });
      const m = metaOf(req.query.meta);
      logVoice({
        kind: r.ok ? (r.text ? 'heard' : 'empty') : 'failed',
        who: req.voiceUser,
        lang,
        bytes: audio.length,
        mime: String(req.get('content-type') ?? '').slice(0, 40),
        ms: Date.now() - t0,
        provider: r.provider,
        code: r.ok ? undefined : `${r.code}${r.status ? ' ' + r.status : ''}`,
        text: r.ok ? r.text : undefined,
        clipMs: m?.ms,
        openMs: m?.openMs,
        level: m?.level,
        retry: m?.retry,
      });
      res.json(r);
    },
  );
  // A clip that is too big: a clear code instead of an HTML error page.
  app.use('/api/voice', (err, req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ ok: false, code: 'too-big' });
    next(err);
  });
  if (sttEnabled()) console.log(`[voice] AI voice on: ${wisprEnabled() ? 'Wispr Flow first, then ' : ''}Groq Whisper (${MODEL()}) for phone mics`);
}
