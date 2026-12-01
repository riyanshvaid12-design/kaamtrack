// Speech in and out via the browser's free Web Speech API (no keys, no services).
//
// Recognition is deliberately defensive, because Chrome's engine is moody:
//  - mic permission is requested explicitly first (getUserMedia), so denial is detected clearly;
//  - continuous + interim results, so words appear on screen while the worker speaks;
//  - Chrome ends sessions on its own (silence, mobile limits) → we auto-restart while still listening;
//  - "already started" (InvalidStateError) is ignored instead of crashing;
//  - we finish after ~2.5 s of silence, on the "Done" button, or at a hard time limit;
//  - every event/error is published to a small diagnostics store shown on screen.
import { useSyncExternalStore } from 'react';
import { cloudReady, markCloudDown, recordClip, recorderSupported, refreshCloudStatus, reportVoice, toWav16k, transcribeClip, ttsReady, wisprReady } from './cloudVoice.js';

const hasWindow = typeof window !== 'undefined';
const Recognition = hasWindow ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export const recognitionSupported = Boolean(Recognition);
// The mic works with the browser's recogniser OR by recording for the server (Whisper / Gemini Live):
// Firefox and in-app browsers have no recogniser but can record.
export const micSupported = Boolean(Recognition) || recorderSupported;
export const synthesisSupported = hasWindow && 'speechSynthesis' in window;
export const supported = recognitionSupported;
export const LOCALES = { hi: 'hi-IN', en: 'en-IN' };

// ---------- diagnostics (rendered as a tiny status line) ----------
let diag = { state: 'idle', lastEvent: '—', lastError: null, lastErrorAt: null, restarts: 0 };
const diagSubs = new Set();
function setDiag(patch) {
  diag = { ...diag, ...patch };
  diagSubs.forEach((fn) => fn());
}
const subscribeDiag = (fn) => (diagSubs.add(fn), () => diagSubs.delete(fn));
export const useVoiceDiag = () => useSyncExternalStore(subscribeDiag, () => diag, () => diag);

const fail = (code, detail) => {
  setDiag({ state: 'error', lastError: detail ? `${code} (${detail})` : code, lastErrorAt: Date.now() });
  return Object.assign(new Error(code), { code });
};

// ---------- permission ----------
let micGranted = false;

/**
 * Ask for the microphone up front so a denial shows a clear message instead of silence.
 * Resolves { ok: true } or { ok: false, code: 'unsupported'|'insecure'|'denied'|'no-mic'|'mic-error' }.
 */
export async function ensureMicPermission() {
  if (!Recognition && !recorderSupported) return { ok: false, code: fail('unsupported').code };
  if (hasWindow && window.isSecureContext === false) return { ok: false, code: fail('insecure').code };
  if (micGranted || !navigator.mediaDevices?.getUserMedia) return { ok: true };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop()); // release it; recognition opens its own
    micGranted = true;
    setDiag({ lastEvent: 'mic-granted' });
    return { ok: true };
  } catch (e) {
    const code =
      e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'denied' : e.name === 'NotFoundError' ? 'no-mic' : 'mic-error';
    return { ok: false, code: fail(code, e.name).code };
  }
}

// ---------- listen ----------
let active = null; // { finish(), cancel() } of the running session

// iPhone/iPad (every iOS browser is Safari's engine underneath; iPadOS reports itself as a Mac).
export const IS_IOS =
  hasWindow &&
  typeof navigator !== 'undefined' &&
  (/iP(hone|ad|od)/.test(navigator.userAgent || '') ||
    (/Macintosh/.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1));
const IOS_START_DELAY_MS = 350; // let the spoken prompt / beep release the audio first
const SPEECH_GRACE_MS = 4000; // once speech is detected, wait this long for words to arrive
const CLOUD_SILENCE_MS = 1500; // AI voice: shortest pause that ends a recording (the worker screen uses 1.6 s)
const MAX_RESTARTS = IS_IOS ? 20 : 8; // Safari ends a session after nearly every phrase

/**
 * Join the engine's result list into one string. Chrome gives separate pieces ("5", "piece");
 * iOS Safari often repeats the whole sentence so far in each new result ("5", "5 piece"),
 * which would otherwise double the words and confuse the parser.
 */
export function joinResults(results, ios = IS_IOS) {
  let s = '';
  for (let i = 0; i < results.length; i++) {
    const t = String(results[i]?.[0]?.transcript ?? '').trim();
    if (!t) continue;
    if (ios && s) {
      const a = s.toLowerCase();
      const b = t.toLowerCase();
      if (b.startsWith(a)) {
        s = t; // new result already contains everything so far
        continue;
      }
      if (a.endsWith(b)) continue; // exact repeat of the tail
    }
    s = s ? `${s} ${t}` : t;
  }
  return s;
}

/**
 * The browser's own recogniser. Listen until the worker stops talking. Resolves with the transcript ('' if nothing was heard,
 * null if cancelled). Rejects with { code } on hard errors (denied, no mic, network…).
 */
function listenBrowser({ lang = LOCALES.hi, silenceMs = 1600, startTimeoutMs = 10000, maxMs = 30000, onInterim, onStart } = {}) {
  let started = false;
  if (!Recognition) return Promise.reject(fail('unsupported'));
  active?.cancel();

  return new Promise((resolve, reject) => {
    let rec = null; // current engine instance (a fresh one per restart: iOS won't reliably restart an old one)

    let committed = ''; // text from earlier sessions (before an auto-restart)
    let current = ''; // text of the running session
    let done = false;
    let restarts = 0;
    let networkErrors = 0;
    let silenceTimer = null;
    const text = () => `${committed} ${current}`.replace(/\s+/g, ' ').trim();
    const session = { finish: () => end(text()), cancel: () => end(null) };

    const end = (outcome) => {
      if (done) return;
      done = true;
      clearTimeout(silenceTimer);
      clearTimeout(maxTimer);
      if (active === session) active = null;
      try {
        rec?.abort();
      } catch {
        /* already stopped */
      }
      setListening(false);
      if (outcome instanceof Error) reject(outcome);
      else {
        setDiag({ state: 'idle' });
        resolve(outcome);
      }
    };
    const arm = (ms) => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => end(text()), ms);
    };

    const create = () => {
      const r = new Recognition();
      r.lang = lang;
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = 1;
      const mine = () => r === rec && !done; // ignore late events from a replaced instance

      r.onstart = () => {
        if (!mine()) return;
        setDiag({ state: 'listening', lastEvent: restarts ? 'restarted' : 'started' });
        if (!started) {
          started = true;
          try {
            onStart?.(); // the "speak now" beep, once the engine really listens
          } catch {
            /* ignore */
          }
        }
      };
      r.onspeechstart = () => {
        if (!mine()) return;
        setDiag({ lastEvent: 'speech' });
        // The worker has started talking; Safari's words arrive late, so don't cut them off.
        arm(Math.max(silenceMs, SPEECH_GRACE_MS));
      };
      r.onresult = (e) => {
        if (!mine()) return;
        current = joinResults(e.results);
        onInterim?.(text());
        setDiag({ lastEvent: e.results[e.results.length - 1]?.isFinal ? 'final' : 'interim' });
        arm(silenceMs); // a pause shorter than this keeps the worker talking
      };
      r.onerror = (e) => {
        if (!mine()) return;
        setDiag({ lastError: e.error, lastErrorAt: Date.now() });
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          // iOS sometimes refuses an automatic restart (no tap); keep what was heard instead of "mic blocked".
          if (restarts > 0 && micGranted) end(text());
          else end(fail('denied', e.error));
        } else if (e.error === 'audio-capture') end(fail('no-mic', e.error));
        else if (e.error === 'language-not-supported') end(fail('language', lang));
        else if (e.error === 'network' && ++networkErrors >= 2) end(fail('network'));
        // 'no-speech' / 'aborted' / a single 'network' blip → onend restarts
      };
      r.onend = () => {
        if (!mine()) return;
        // The engine stopped by itself (Chrome on silence, Safari after each phrase) — keep the text, carry on.
        committed = text();
        current = '';
        if (restarts >= MAX_RESTARTS) return end(text());
        restarts += 1;
        setDiag({ restarts: diag.restarts + 1, lastEvent: 'auto-restart' });
        setTimeout(() => !done && start(), IS_IOS ? 80 : 200);
      };
      return r;
    };

    const start = () => {
      if (done) return;
      if (IS_IOS || !rec) rec = create();
      try {
        rec.start();
        setListening(true);
      } catch (e) {
        if (e?.name !== 'InvalidStateError') end(fail('start-failed', e?.name)); // "already started" is harmless
      }
    };

    const maxTimer = setTimeout(() => end(text()), maxMs);
    active = session;
    // Time allowed before the first word (iOS gets a little extra for its slower start).
    arm(startTimeoutMs + (IS_IOS ? IOS_START_DELAY_MS : 0));
    // On iOS, give the speaker/beep a moment to release the audio before opening the mic;
    // otherwise Safari records at a very low level and the worker has to shout.
    if (IS_IOS) setTimeout(start, IOS_START_DELAY_MS);
    else start();
  });
}

/**
 * Listen until the speaker stops talking. Resolves with the transcript ('' if nothing was heard,
 * null if cancelled). Rejects with { code } on hard errors (denied, no mic, network…).
 *
 * cloud: { headers, key } — who is speaking (owner PIN or a worker's phone token). With it, and when
 * the server has Groq Whisper ("AI voice"), a clip is recorded and written down by Whisper; any
 * problem (no key, network, timeout, refused) falls back to the browser's recogniser below.
 */
export async function listen(opts = {}) {
  const { cloud, lang = LOCALES.hi, silenceMs = 1600, startTimeoutMs = 10000, maxMs = 30000, onInterim, onStart } = opts;
  if (!cloud) return listenBrowser(opts);
  setVoiceAuth(cloud.headers);
  await refreshCloudStatus(); // cached; a quick check at most every few minutes
  if (!cloudReady(cloud.key)) {
    reportVoice({ kind: 'browser', reason: 'ai-voice-off-here' }, cloud.headers);
    return listenBrowser(opts);
  }

  active?.cancel();
  // Whisper needs the whole sentence: allow a natural pause ("40 kg resham ... Shah Yarn se") before stopping.
  const clip = recordClip({
    silenceMs: Math.max(silenceMs, CLOUD_SILENCE_MS),
    startTimeoutMs: startTimeoutMs + (IS_IOS ? IOS_START_DELAY_MS : 0),
    maxMs,
    startDelayMs: IS_IOS ? IOS_START_DELAY_MS : 0,
    onStart,
  });
  let cancelled = false;
  const session = { finish: () => clip.finish(), cancel: () => ((cancelled = true), clip.cancel()) };
  active = session;
  setListening(true);
  setDiag({ state: 'listening', lastEvent: 'ai-voice' });
  let rec;
  try {
    rec = await clip.promise;
  } catch (e) {
    if (active === session) active = null;
    setListening(false);
    throw fail(e?.code ?? 'mic-error');
  }
  if (active === session) active = null;
  setListening(false);
  if (rec === null || cancelled) return null;
  if (rec.unavailable) return listenBrowser(opts); // no audio meter here (iOS before a tap) → browser
  setDiag({ state: 'idle', lastEvent: 'ai-recorded' });
  const meta = { ms: rec.ms, openMs: rec.openMs, level: rec.maxLevel, heard: rec.heard, dead: rec.meterDead, bytes: rec.blob.size };
  if (!rec.spoke || rec.blob.size < 1000) {
    // Nobody spoke: same as the browser's silence. Logged, so a quiet voice that was dropped shows up.
    reportVoice({ kind: 'discarded', ...meta }, cloud.headers);
    return '';
  }

  onInterim?.('…');
  active = session; // stopAll() while Whisper is busy → resolve null, don't reopen the mic
  const whisperLang = lang.startsWith('en') ? 'en' : 'hi';
  // Wispr Flow on the server wants 16 kHz WAV; Groq Whisper takes it too, so it is safe either way.
  if (wisprReady()) {
    const wav = await toWav16k(rec.blob);
    if (wav) rec = { ...rec, blob: wav, mime: 'audio/wav' };
  }
  try {
    let text;
    try {
      text = await transcribeClip(rec.blob, rec.mime, { lang: whisperLang, headers: cloud.headers, meta });
    } catch (e) {
      // One quick retry for a blip (not for a refusal or a full limit): the words are already recorded.
      if (cancelled || e?.code === 'not-allowed' || e?.code === 'busy') throw e;
      text = await transcribeClip(rec.blob, rec.mime, { lang: whisperLang, headers: cloud.headers, meta: { ...meta, retry: 1 } });
    }
    if (active === session) active = null;
    if (cancelled) return null;
    setDiag({ lastEvent: 'ai-text' });
    if (text) onInterim?.(text);
    return text;
  } catch (e) {
    // Whisper failed after the worker spoke: switch to the browser's recogniser and listen again.
    setDiag({ lastError: `ai-voice ${e?.code ?? 'error'}`, lastErrorAt: Date.now() });
    if (active === session) active = null;
    markCloudDown(e?.code, cloud.key);
    reportVoice({ kind: 'browser', reason: `ai-voice-${e?.code ?? 'error'}`, ...meta }, cloud.headers);
    onInterim?.('');
    if (cancelled) return null;
    return listenBrowser(opts);
  }
}

/** "Done" button: stop now and use what was heard. */
export const finishListening = () => active?.finish();
/** Abort listening; the pending listen() resolves with null. */
export const stopListening = () => active?.cancel();

// Global "is the mic open" flag for any component that wants it.
let listening = false;
const listenSubs = new Set();
function setListening(v) {
  if (listening === v) return;
  listening = v;
  listenSubs.forEach((fn) => fn());
}
export const useListening = () =>
  useSyncExternalStore((fn) => (listenSubs.add(fn), () => listenSubs.delete(fn)), () => listening, () => false);

// ---------- speak ----------
let voices = [];
function loadVoices() {
  voices = window.speechSynthesis.getVoices();
}
if (synthesisSupported) {
  loadVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
  // iPhone Safari stays silent unless the first utterance is spoken inside a tap. Speak an empty
  // one on the first tap, so the replies that come later (after listening / the server) are heard.
  if (IS_IOS) {
    const unlock = () => {
      window.removeEventListener('touchend', unlock, true);
      window.removeEventListener('click', unlock, true);
      try {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        window.speechSynthesis.speak(u);
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('touchend', unlock, { capture: true, passive: true });
    window.addEventListener('click', unlock, { capture: true, passive: true });
  }
}
function pickVoice(lang) {
  const base = lang.split('-')[0];
  const same = voices.filter((v) => v.lang.replace('_', '-') === lang);
  const pool = same.length ? same : voices.filter((v) => v.lang.replace('_', '-').startsWith(base));
  // The most natural-sounding voice the phone has: enhanced / premium / neural / Google ones first.
  const score = (v) => (/premium|enhanced|neural|natural/i.test(v.name) ? 3 : 0) + (/google|lekha|kiara|swara|madhur/i.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0);
  return pool.sort((a, b) => score(b) - score(a))[0] || null;
}

// ---------- Gemini's voice (when the server has it) ----------
// Every reply is first asked from the server (/api/voice/speak → Gemini TTS). If that is off, slow
// (> GEMINI_WAIT_MS) or fails, the phone's built-in voice says it instead: the app never goes silent.
const GEMINI_WAIT_MS = 3500;
let voiceAuth = null; // the same headers the mic uses (owner PIN / worker token)
/** Who is speaking with the app (set by the mic screens), so the server may use Gemini's voice. */
export function setVoiceAuth(headers) {
  if (headers) voiceAuth = headers;
}
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
let player = null;
let playing = null; // { stop() }
function audioEl() {
  if (!hasWindow || typeof Audio === 'undefined') return null;
  player ??= new Audio();
  return player;
}
if (hasWindow && typeof Audio !== 'undefined') {
  // Phones play sound from a page only after a tap: unlock the player on the first one.
  const unlockPlayer = () => {
    window.removeEventListener('touchend', unlockPlayer, true);
    window.removeEventListener('click', unlockPlayer, true);
    const a = audioEl();
    if (!a) return;
    try {
      a.src = SILENT_WAV;
      a.play()?.catch?.(() => {});
    } catch {
      /* ignore */
    }
  };
  window.addEventListener('touchend', unlockPlayer, { capture: true, passive: true });
  window.addEventListener('click', unlockPlayer, { capture: true, passive: true });
}
const clipCache = new Map(); // text → blob URL (greetings, "हाँ बोलिए", read-backs said again)

/** Resolves true when Gemini's voice said it, false to use the built-in voice instead. */
async function speakGemini(text, lang) {
  const a = audioEl();
  if (!a || !voiceAuth || !ttsReady()) return false;
  const l = lang.startsWith('en') ? 'en' : 'hi';
  const key = `${l}|${text}`;
  let url = clipCache.get(key);
  if (!url) {
    try {
      const res = await fetch('/api/voice/speak', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...voiceAuth },
        body: JSON.stringify({ text, lang: l }),
        signal: AbortSignal.timeout?.(GEMINI_WAIT_MS),
      });
      if (!res.ok || !String(res.headers.get('content-type') ?? '').includes('audio')) return false;
      url = URL.createObjectURL(await res.blob());
      clipCache.set(key, url);
      if (clipCache.size > 40) {
        const [k, old] = clipCache.entries().next().value;
        clipCache.delete(k);
        URL.revokeObjectURL(old);
      }
    } catch {
      return false;
    }
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      a.onended = a.onerror = null;
      clearTimeout(guard);
      if (playing === session) playing = null;
      resolve(ok);
    };
    const session = { stop: () => (a.pause(), finish(true)) };
    playing?.stop();
    playing = session;
    a.onended = () => finish(true);
    a.onerror = () => finish(false);
    // Wait for the WHOLE clip (a long reply ran past a fixed guess and the mic heard the app itself).
    let guard = setTimeout(() => finish(true), 30000);
    a.onloadedmetadata = () => {
      if (!Number.isFinite(a.duration) || a.duration <= 0) return;
      clearTimeout(guard);
      guard = setTimeout(() => finish(true), a.duration * 1000 + 1500);
    };
    a.src = url;
    const p = a.play();
    p?.catch?.(() => finish(false)); // blocked (no tap yet) → built-in voice
  });
}

/** Speak text aloud: Gemini's voice when available, else the built-in one. Resolves when finished. */
export async function speak(text, lang = LOCALES.hi) {
  if (!text) return;
  if (await speakGemini(text, lang)) return;
  return speakBuiltIn(text, lang);
}

function speakBuiltIn(text, lang = LOCALES.hi) {
  if (!synthesisSupported || !text) return Promise.resolve();
  const synth = window.speechSynthesis;
  // Cancelling when nothing is playing makes iPhone Safari drop the next utterance silently.
  if (synth.speaking || synth.pending) synth.cancel();
  if (IS_IOS) synth.resume?.(); // a paused engine (after a call / the lock screen) never speaks
  if (!voices.length) loadVoices();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    const voice = pickVoice(lang);
    if (voice) u.voice = voice;
    u.rate = 1.05; // a touch quicker: replies feel like a person, not a machine reading slowly
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve();
    };
    u.onend = done;
    u.onerror = done;
    const guard = setTimeout(done, 2500 + text.length * 120); // Chrome sometimes never fires onend
    // iPhone sometimes swallows an utterance right after the mic closes: if it hasn't started
    // within a second, nudge the engine and say it once more.
    let started = false;
    u.onstart = () => (started = true);
    if (IS_IOS)
      setTimeout(() => {
        if (started || settled) return;
        try {
          u.onend = u.onerror = null; // cancelling it must not end this speak()
          synth.cancel();
          synth.resume?.();
          const again = new SpeechSynthesisUtterance(text);
          again.lang = u.lang;
          if (u.voice) again.voice = u.voice;
          again.rate = u.rate;
          again.onend = done;
          again.onerror = done;
          synth.speak(again);
        } catch {
          /* leave it to the guard */
        }
      }, 1000);
    synth.speak(u);
  });
}

/** Stop everything: listening and speaking. */
export function stopAll() {
  stopListening();
  playing?.stop();
  if (synthesisSupported && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) window.speechSynthesis.cancel();
}
