// "AI voice": record a short clip on the phone and let the server's Groq Whisper write it down.
//
// Used by voice.js listen() only when the server says it can (GET /api/voice/status → whisper:true,
// i.e. GROQ_API_KEY is set there). Otherwise, or after any error, listen() uses the browser's own
// speech recognition exactly as before. The text goes into the same parser and read-back.
//
// Silence is detected on the phone (Web Audio level meter): recording starts with the mic, ends
// ~silenceMs after the worker stops talking, at the "Done" button, or at maxMs.
import { useSyncExternalStore } from 'react';

const hasWindow = typeof window !== 'undefined';
const AudioCtx = hasWindow ? window.AudioContext || window.webkitAudioContext : null;
const Recorder = hasWindow ? window.MediaRecorder : null;
const IOS =
  hasWindow &&
  typeof navigator !== 'undefined' &&
  (/iP(hone|ad|od)/.test(navigator.userAgent || '') || (/Macintosh/.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1));

export const recorderSupported = Boolean(
  AudioCtx && Recorder && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia,
);

// ---------- does the server have Whisper? ----------
const STATUS_TTL_MS = 5 * 60 * 1000;
const DOWN_MS = 15 * 1000; // after an error, use the browser's recogniser briefly (it is much worse at Hindi)
let status = { whisper: false, wispr: false, tts: false, checkedAt: 0, downUntil: 0, deniedFor: new Set() };
let statusPromise = null;
const subs = new Set();
const emit = () => subs.forEach((fn) => fn());
let snapshot = false;
function recompute() {
  const next = recorderSupported && status.whisper && Date.now() >= status.downUntil;
  if (next !== snapshot) {
    snapshot = next;
    emit();
  }
}

/** Ask the server once in a while. Never throws; resolves true when AI voice can be used. */
export function refreshCloudStatus(force = false) {
  if (!recorderSupported || typeof fetch !== 'function') return Promise.resolve(false);
  if (!force && Date.now() - status.checkedAt < STATUS_TTL_MS) return Promise.resolve(cloudReady());
  if (statusPromise) return statusPromise;
  statusPromise = fetch('/api/voice/status', { cache: 'no-store', signal: AbortSignal.timeout?.(2500) })
    .then((r) => r.json())
    .then((b) => {
      status.whisper = Boolean(b?.whisper);
      status.wispr = Boolean(b?.wispr);
      status.tts = Boolean(b?.tts);
      status.live = Boolean(b?.live);
    })
    .catch(() => {
      status.whisper = false;
    })
    .then(() => {
      status.checkedAt = Date.now();
      statusPromise = null;
      recompute();
      return cloudReady();
    });
  return statusPromise;
}

/** Synchronous: may this listen() use Whisper right now? */
export function cloudReady(authKey) {
  return recorderSupported && status.whisper && Date.now() >= status.downUntil && !(authKey && status.deniedFor.has(authKey));
}

/** Whisper failed: fall back to the browser for a couple of minutes (or for good, for a refused user). */
export function markCloudDown(code, authKey) {
  if (code === 'not-allowed' && authKey) status.deniedFor.add(authKey);
  else if (code === 'no-key') status.whisper = false;
  else status.downUntil = Date.now() + DOWN_MS;
  recompute();
  setTimeout(recompute, DOWN_MS + 50);
}

/** React: true while AI voice is in use (for the small "AI voice" badge). */
export function useAiVoice() {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      refreshCloudStatus();
      return () => subs.delete(fn);
    },
    () => snapshot,
    () => false,
  );
}

// ---------- the level meter (needs a running AudioContext; iOS starts one only on a tap) ----------
let ctx = null;
function audioContext() {
  if (!AudioCtx) return null;
  if (!ctx) {
    try {
      ctx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return ctx;
}
// Any tap on the page wakes the AudioContext, so the hands-free loop can use it later.
if (recorderSupported) {
  const wake = () => {
    const c = audioContext();
    if (c && c.state !== 'running') c.resume?.().catch(() => {});
  };
  for (const ev of ['touchend', 'click', 'keydown']) window.addEventListener(ev, wake, { capture: true, passive: true });
}
async function runningContext() {
  const c = audioContext();
  if (!c) return null;
  if (c.state === 'running') return c;
  try {
    await Promise.race([c.resume(), new Promise((r) => setTimeout(r, 300))]);
  } catch {
    /* not allowed without a tap */
  }
  return c.state === 'running' ? c : null;
}

function pickMime() {
  // iPhone: its own AAC/mp4 recording is the reliable one (its newer webm support is not).
  const options = IOS
    ? ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
  for (const m of options) {
    try {
      if (Recorder.isTypeSupported?.(m)) return m;
    } catch {
      /* ignore */
    }
  }
  return '';
}

/**
 * Decide, frame by frame, whether someone is talking. Pure (tested in Node).
 * Feed it the level (RMS, 0–1) every ~100 ms; it adapts to the room's background noise.
 */
export function createSpeechDetector({ minLevel = 0.006, ratio = 2.2, startFrames = 2 } = {}) {
  let floor = null; // background noise estimate
  let loudRun = 0;
  let peak = 0;
  return {
    /** → true while this frame counts as speech. */
    push(level) {
      floor = floor == null ? level : level < floor ? level : floor * 0.995 + level * 0.005;
      const threshold = Math.max(minLevel, floor * ratio);
      peak = Math.max(peak, level / Math.max(threshold, 1e-6));
      loudRun = level > threshold ? loudRun + 1 : 0;
      return loudRun >= startFrames || (loudRun > 0 && this.started);
    },
    started: false,
    /** Something louder than the room was heard at some point (a quiet speaker). */
    get maybeSpoke() {
      return peak >= 0.75;
    },
  };
}

/**
 * Record one clip. Returns { promise, finish(), cancel() }.
 * promise → { blob, mime, spoke } | null (cancelled) | { unavailable: true } (use the browser instead).
 * Rejects with { code: 'denied'|'no-mic'|'mic-error' } on a microphone problem.
 */
const DEAD_METER_MS = 7000; // recording length when the level meter can't hear anything

// Opening the mic takes 0.3–1 s on phones. Laptops and Android keep it open for a little while
// between turns, so the next recording starts at once and the first words are not lost.
// (iPhone plays replies quietly while a mic is open, so it still closes the mic after each clip.)
const WARM_MS = 20000;
let warm = null; // { stream, timer }
async function openMic() {
  if (warm && warm.stream.getAudioTracks().some((t) => t.readyState === 'live')) {
    clearTimeout(warm.timer);
    const s = warm.stream;
    warm = null;
    return s;
  }
  warm = null;
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
}
function releaseMic(stream) {
  if (IOS) return stream.getTracks().forEach((t) => t.stop());
  if (warm) warm.stream.getTracks().forEach((t) => t.stop());
  warm = { stream, timer: setTimeout(() => (stream.getTracks().forEach((t) => t.stop()), (warm = null)), WARM_MS) };
}
/** Close a kept-open mic now (leaving the voice screen). */
export function closeMic() {
  if (!warm) return;
  clearTimeout(warm.timer);
  warm.stream.getTracks().forEach((t) => t.stop());
  warm = null;
}

export function recordClip({ silenceMs = 2500, startTimeoutMs = 10000, maxMs = 30000, startDelayMs = 0, onStart } = {}) {
  let finishNow = () => {};
  let cancelNow = () => {};
  let early = null; // finish/cancel pressed before the mic was open
  const promise = (async () => {
    // No running level meter (iOS before a tap, or after a call): still record, just without
    // silence detection — the clip ends at "Done" or after a few seconds. Whisper decides.
    const tAsk = Date.now();
    const c = await runningContext();
    if (startDelayMs) await new Promise((r) => setTimeout(r, startDelayMs));
    let stream;
    try {
      stream = await openMic();
    } catch (e) {
      const code = e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : e?.name === 'NotFoundError' ? 'no-mic' : 'mic-error';
      throw Object.assign(new Error(code), { code });
    }
    if (early === 'cancel') {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }
    const mime = pickMime();
    let rec;
    try {
      rec = mime ? new Recorder(stream, { mimeType: mime }) : new Recorder(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      return { unavailable: true };
    }
    // iOS may pause the AudioContext when the mic opens (the audio session switches to recording).
    if (c && c.state !== 'running') await Promise.race([c.resume?.().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
    let source = null;
    let analyser = null;
    let mute = null;
    try {
      if (c) {
        source = c.createMediaStreamSource(stream);
        analyser = c.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        // Safari only runs nodes that lead to the speakers: route the meter into a silent gain node.
        mute = c.createGain();
        mute.gain.value = 0;
        analyser.connect(mute);
        mute.connect(c.destination);
      }
    } catch {
      analyser = null;
    }
    const buf = new Float32Array(analyser?.fftSize ?? 1024);
    const chunks = [];
    rec.ondataavailable = (e) => e.data?.size && chunks.push(e.data);

    return await new Promise((resolve) => {
      const detector = createSpeechDetector();
      const t0 = Date.now();
      let lastSpeech = 0;
      let outcome = 'stop'; // 'stop' | 'cancel'
      let ended = false;
      const close = (how) => {
        if (ended) return;
        ended = true;
        outcome = how;
        clearInterval(tick);
        try {
          source?.disconnect();
          mute?.disconnect();
        } catch {
          /* ignore */
        }
        if (rec.state !== 'inactive') rec.stop();
        else rec.onstop();
      };
      rec.onstop = () => {
        releaseMic(stream); // iOS: closed now so the speaker is loud again; elsewhere kept warm briefly
        // Let iOS switch the audio back to playback, so the spoken reply is heard; the next tap or
        // recording resumes the meter.
        if (c && IOS) c.suspend?.().catch(() => {});
        if (outcome === 'cancel') return resolve(null);
        const type = rec.mimeType || mime || 'audio/webm';
        // A dead meter (it never moved) can't tell silence from speech: let Whisper decide.
        resolve({
          blob: new Blob(chunks, { type }),
          mime: type,
          // A quiet voice may never pass the detector: anything clearly above the room's noise is sent.
          spoke: detector.started || detector.maybeSpoke || meterDead || maxLevel >= 0.02,
          ms: Date.now() - t0,
          openMs: t0 - tAsk, // how long the mic took to open (words said in this time are lost)
          maxLevel: Math.round(maxLevel * 1000) / 1000,
          meterDead,
          heard: detector.started,
        });
      };
      let maxLevel = 0;
      let meterDead = !analyser;
      const tick = setInterval(() => {
        const now0 = Date.now();
        if (!analyser) {
          if (now0 - t0 >= Math.min(maxMs, DEAD_METER_MS)) close('stop');
          return;
        }
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const now = Date.now();
        const level = Math.sqrt(sum / buf.length);
        maxLevel = Math.max(maxLevel, level);
        // Some iPhones give the meter nothing but zeros. Then keep recording until "Done",
        // or a shorter limit, and send the clip anyway instead of throwing the words away.
        if (!meterDead && !detector.started && now - t0 >= 1500 && maxLevel === 0) meterDead = true;
        if (meterDead) {
          if (now - t0 >= Math.min(maxMs, DEAD_METER_MS)) close('stop');
          return;
        }
        if (detector.push(level)) {
          detector.started = true;
          lastSpeech = now;
        }
        if (now - t0 >= maxMs) close('stop');
        else if (detector.started && now - lastSpeech >= silenceMs) close('stop');
        else if (!detector.started && now - t0 >= startTimeoutMs) close('stop');
      }, 100);
      finishNow = () => close('stop');
      cancelNow = () => close('cancel');
      rec.start(250);
      // Only now is the mic really recording: this is when the "speak now" beep belongs.
      try {
        onStart?.();
      } catch {
        /* ignore */
      }
      if (early === 'finish') close('stop');
    });
  })();
  return { promise, finish: () => ((early = early ?? 'finish'), finishNow()), cancel: () => ((early = 'cancel'), cancelNow()) };
}

/**
 * Send a clip to the server. Resolves the text ('' = nothing understandable),
 * or rejects with { code } so the caller can fall back to the browser.
 */
export async function transcribeClip(blob, mime, { lang = 'hi', headers = {}, timeoutMs = 10000, meta = null } = {}) {
  const m = meta ? `&meta=${encodeURIComponent(JSON.stringify(meta).slice(0, 300))}` : '';
  const res = await fetch(`/api/voice/transcribe?lang=${lang === 'en' ? 'en' : 'hi'}${m}`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': mime || 'application/octet-stream', ...headers },
    body: blob,
    signal: AbortSignal.timeout?.(timeoutMs),
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (body?.ok && typeof body.text === 'string') return body.text;
  throw Object.assign(new Error('cloud-failed'), { code: body?.code ?? (res.status === 403 ? 'not-allowed' : 'error') });
}

/** listen({ cloud }) for a worker's phone: only approved workers may use AI voice. */
export function workerCloud(worker, token) {
  if (!worker || worker.id == null || worker.status === 'pending' || worker.status === 'rejected') return undefined;
  return { key: `worker:${worker.id}`, headers: { 'X-Worker-Id': String(worker.id), 'X-Worker-Token': token ?? '' } };
}
/** listen({ cloud }) for the owner's device (the owner PIN). */
export const ownerCloud = (pin) => ({ key: 'owner', headers: { 'X-Owner-Pin': String(pin ?? '') } });

/**
 * Tell the server what happened to a clip that never reached Whisper (discarded as silence, or
 * the browser's recogniser took over), so the owner's voice log shows every attempt. Best effort.
 */
export function reportVoice(event, headers = {}) {
  try {
    fetch('/api/voice/event', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ ...event, ua: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : '' }),
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

/** Does the server use Wispr Flow first? (Then clips go as 16 kHz WAV, which Wispr needs.) */
export const wisprReady = () => status.wispr;

/** Any recorded clip → 16 kHz mono 16-bit WAV (for Wispr Flow). Resolves null if the browser can't. */
export async function toWav16k(blob) {
  try {
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    const OAC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
    if (!AC || !OAC) return null;
    const data = await blob.arrayBuffer();
    const c = audioContext() ?? new AC();
    const decoded = await new Promise((res, rej) => {
      const pr = c.decodeAudioData(data.slice(0), res, rej);
      pr?.then?.(res, rej);
    });
    const rate = 16000;
    const off = new OAC(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    const out = (await off.startRendering()).getChannelData(0);
    const buf = new ArrayBuffer(44 + out.length * 2);
    const v = new DataView(buf);
    const str = (o, t) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    str(0, 'RIFF');
    v.setUint32(4, 36 + out.length * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    str(36, 'data');
    v.setUint32(40, out.length * 2, true);
    for (let i = 0; i < out.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, out[i])) * 0x7fff, true);
    return new Blob([buf], { type: 'audio/wav' });
  } catch {
    return null;
  }
}

/** Does the server speak with Gemini's voice? */
export const ttsReady = () => status.tts;
/** The server can open Gemini Live sessions (GEMINI_API_KEY set). A failed session pauses it a while. */
let liveDownUntil = 0;
export const liveReady = () => Boolean(status.live) && Date.now() >= liveDownUntil;
export const markLiveDown = (ms = 3 * 60000) => (liveDownUntil = Date.now() + ms);
