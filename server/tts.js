// Gemini text-to-speech for every spoken reply (optional: on when GEMINI_API_KEY is set).
// The phone asks POST /api/voice/speak { text, lang } and plays the WAV it gets back. If this is
// off, slow or fails, the phone uses its built-in voice instead, so the app is never silent.
//
//   GET  /api/voice/status   → also { tts: true|false }
//   POST /api/voice/speak    (owner PIN or an approved worker's token) → audio/wav | { ok:false, code }
import express from 'express';

const KEY = () => (process.env.GEMINI_API_KEY || '').trim().replace(/^(['"])(.*)\1$/, '$2');
const MODEL = () => (process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts').trim();
const VOICE = () => (process.env.GEMINI_TTS_VOICE || 'Kore').trim(); // a warm, clear prebuilt voice
const TIMEOUT_MS = () => Number(process.env.GEMINI_TTS_TIMEOUT_MS) || 8000;
const BASE = () => process.env.GEMINI_TTS_URL || 'https://generativelanguage.googleapis.com/v1beta/models';
export const ttsEnabled = () => Boolean(KEY()) && process.env.GEMINI_TTS !== '0';

/** 16-bit mono PCM → a WAV file. */
export function pcmToWav(pcm, rate = 24000) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

// The same sentence ("हाँ बोलिए", greetings, read-backs) is spoken again and again: keep it.
const cache = new Map(); // key → wav
const CACHE_MAX = 200;
const remember = (k, v) => {
  cache.set(k, v);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
};

/** Resolves { ok:true, wav, cached, ms } or { ok:false, code, status? }. Never throws. */
export async function synthesize(text, lang = 'hi') {
  if (!ttsEnabled()) return { ok: false, code: 'off' };
  const t = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!t) return { ok: false, code: 'empty' };
  const key = `${VOICE()}|${lang}|${t}`;
  if (cache.has(key)) return { ok: true, wav: cache.get(key), cached: true, ms: 0 };
  const t0 = Date.now();
  const style = lang === 'en' ? 'Say warmly and naturally, like a friendly helper, in Indian English:' : 'गर्मजोशी से, सहज और साफ़ हिंदी में, जैसे कोई अपना बात कर रहा हो, बोलिए:';
  try {
    const res = await fetch(`${BASE()}/${encodeURIComponent(MODEL())}:generateContent`, {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS()),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY() },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${style} ${t}` }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE() } } } },
      }),
    });
    if (!res.ok) {
      console.warn(`[tts] Gemini answered ${res.status}`);
      return { ok: false, code: 'error', status: res.status };
    }
    const body = await res.json();
    const part = body?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
    if (!part) return { ok: false, code: 'no-audio' };
    const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType ?? '')?.[1]) || 24000;
    const wav = pcmToWav(Buffer.from(part.inlineData.data, 'base64'), rate);
    remember(key, wav);
    return { ok: true, wav, cached: false, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, code: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : 'error' };
  }
}

/** Mount the route. who(req) → user or null (owner PIN / worker token), as for the mic. */
export function mountTts(app, { who, log = () => {} }) {
  const hits = new Map();
  app.post('/api/voice/speak', express.json({ limit: '8kb' }), async (req, res) => {
    if (!ttsEnabled()) return res.json({ ok: false, code: 'off' });
    const user = who(req);
    if (!user) return res.status(403).json({ ok: false, code: 'not-allowed' });
    const now = Date.now();
    const list = (hits.get(user) ?? []).filter((x) => now - x < 60000);
    if (list.length >= 60) return res.status(429).json({ ok: false, code: 'busy' });
    hits.set(user, [...list, now]);
    if (hits.size > 5000) hits.clear();
    const lang = req.body?.lang === 'en' ? 'en' : 'hi';
    const r = await synthesize(req.body?.text, lang);
    log({ kind: r.ok ? 'spoke' : 'speak-failed', who: user, ms: r.ms, code: r.ok ? (r.cached ? 'cached' : undefined) : `${r.code}${r.status ? ' ' + r.status : ''}`, text: String(req.body?.text ?? '').slice(0, 80) });
    if (!r.ok) return res.json({ ok: false, code: r.code });
    res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' });
    res.send(r.wav);
  });
  if (ttsEnabled()) console.log(`[tts] Gemini voice on (${MODEL()}, ${VOICE()})`);
}
