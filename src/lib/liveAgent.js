// Gemini Live in the browser: the phone's mic streams to ONE Gemini session that hears, thinks,
// calls our tools (which run the app's own checks before saving) and talks back in one voice.
// Raw WebSocket protocol (no SDK). Any failure before the session is ready → the caller falls
// back to the old pipeline (Whisper → AI → voice), so the mic never just dies.
import { buildLiveSetup } from '../../server/liveSetup.js';

const hasWindow = typeof window !== 'undefined';
const AC = hasWindow ? window.AudioContext || window.webkitAudioContext : null;
export const liveSupported = Boolean(
  hasWindow && AC && typeof WebSocket === 'function' && navigator.mediaDevices?.getUserMedia,
);

/**
 * Audio contexts must be made inside the tap (iPhone): call this FIRST, synchronously, in the click.
 * Returns { out, inp } or null.
 */
export function prepareLiveAudio() {
  if (!liveSupported) return null;
  try {
    const out = new AC();
    const inp = new AC();
    out.resume?.();
    inp.resume?.();
    return { out, inp };
  } catch {
    return null;
  }
}

/** Ask our server for a single-use token (the API key never reaches the phone). */
export async function fetchLiveToken(headers) {
  try {
    const res = await fetch('/api/voice/live-token', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
      body: '{}',
      signal: AbortSignal.timeout?.(9000),
    });
    const r = await res.json();
    return r?.ok && r.url && r.model ? r : null;
  } catch {
    return null;
  }
}

const b64FromBytes = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const bytesFromB64 = (b64) => {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

/** Float32 samples at `rate` → 16 kHz little-endian PCM16 bytes. */
export function toPcm16k(input, rate) {
  const ratio = rate / 16000;
  const n = Math.floor(input.length / ratio);
  const out = new DataView(new ArrayBuffer(n * 2));
  for (let i = 0; i < n; i++) {
    // average the samples this one stands for (a simple low-pass, good enough for speech)
    const a = Math.floor(i * ratio);
    const b = Math.min(input.length, Math.floor((i + 1) * ratio)) || a + 1;
    let sum = 0;
    for (let j = a; j < b; j++) sum += input[j];
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
    out.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Uint8Array(out.buffer);
}

/**
 * Start a live conversation. Resolves a session { close(), sendText(text), done: Promise } once Gemini
 * is ready, or rejects (then use the fallback).
 *   audio: from prepareLiveAudio(); live: { url, model } from fetchLiveToken();
 *   system: instruction; tools: function declarations; runTool(name, args) → Promise<object>;
 *   onTurn(who: 'me'|'app', text); onState('listening'|'speaking'|'thinking'); idleMs: end after silence.
 */
export async function startLive({ audio, live, system, tools, runTool, onTurn, onState, voice = 'Kore', idleMs = 60000, greet = null }) {
  if (!audio || !live) throw new Error('no-live');
  const ws = new WebSocket(live.url);
  let closed = false;
  let stream = null;
  let proc = null;
  let src = null;
  let idleTimer = null;
  let resolveDone;
  const done = new Promise((r) => (resolveDone = r));
  const playing = new Set();
  let playAt = 0;
  let meText = '';
  let appText = '';

  const send = (obj) => {
    if (!closed && ws.readyState === 1) ws.send(JSON.stringify(obj));
  };
  const stopPlayback = () => {
    for (const s of playing) {
      try {
        s.stop();
      } catch {
        /* done */
      }
    }
    playing.clear();
    playAt = 0;
  };
  const flush = () => {
    if (meText.trim()) onTurn?.('me', meText.trim());
    if (appText.trim()) onTurn?.('app', appText.trim());
    meText = '';
    appText = '';
  };
  const bumpIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => close('idle'), idleMs);
  };
  const close = (why = 'closed') => {
    if (closed) return;
    closed = true;
    clearTimeout(idleTimer);
    flush();
    try {
      proc?.disconnect();
      src?.disconnect();
    } catch {
      /* gone */
    }
    stream?.getTracks().forEach((t) => t.stop());
    // let the last words finish playing before the sound stops
    const left = Math.max(0, (playAt - audio.out.currentTime) * 1000);
    setTimeout(() => {
      stopPlayback();
      audio.out.close?.().catch?.(() => {});
      audio.inp.close?.().catch?.(() => {});
    }, Math.min(left, 15000));
    try {
      ws.close();
    } catch {
      /* closed */
    }
    resolveDone(why);
  };

  const playChunk = (b64, mime) => {
    const rate = Number(/rate=(\d+)/.exec(mime ?? '')?.[1]) || 24000;
    const bytes = bytesFromB64(b64);
    const view = new DataView(bytes.buffer);
    const n = Math.floor(bytes.length / 2);
    if (!n) return;
    const buf = audio.out.createBuffer(1, n, rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 0x8000;
    const node = audio.out.createBufferSource();
    node.buffer = buf;
    node.connect(audio.out.destination);
    const now = audio.out.currentTime;
    playAt = Math.max(playAt, now + 0.03);
    node.start(playAt);
    playAt += buf.duration;
    playing.add(node);
    node.onended = () => {
      playing.delete(node);
      if (!playing.size) onState?.('listening');
    };
    onState?.('speaking');
  };

  const onMessage = async (data) => {
    let msg;
    try {
      const raw = typeof data === 'string' ? data : await data.text();
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.toolCall?.functionCalls?.length) {
      onState?.('thinking');
      // What the worker just said goes out BEFORE the tool runs (the entry keeps their own words).
      if (meText.trim()) {
        onTurn?.('me', meText.trim());
        meText = '';
      }
      bumpIdle();
      const functionResponses = [];
      for (const fc of msg.toolCall.functionCalls) {
        let response;
        try {
          response = await runTool(fc.name, fc.args ?? {});
        } catch (e) {
          response = { ok: false, problem: `tool error: ${e?.message ?? e}` };
        }
        functionResponses.push({ id: fc.id, name: fc.name, response });
      }
      send({ toolResponse: { functionResponses } });
      return;
    }
    const sc = msg.serverContent;
    if (sc) {
      if (sc.interrupted) stopPlayback(); // the worker started talking: stop at once
      if (sc.inputTranscription?.text) {
        meText += sc.inputTranscription.text;
        bumpIdle();
      }
      if (sc.outputTranscription?.text) appText += sc.outputTranscription.text;
      for (const p of sc.modelTurn?.parts ?? []) {
        if (p.inlineData?.data && /audio/.test(p.inlineData.mimeType ?? 'audio')) playChunk(p.inlineData.data, p.inlineData.mimeType);
      }
      if (sc.turnComplete) {
        flush();
        if (!playing.size) onState?.('listening');
      }
    }
    if (msg.goAway) close('goaway');
  };

  // ---- open and wait for setupComplete ----
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('live-timeout')), 8000);
    ws.onopen = () => send(buildLiveSetup({ model: live.model, system, tools, voice }));
    ws.onerror = () => {};
    ws.onclose = (e) => {
      clearTimeout(t);
      reject(new Error(`live-closed ${e?.code ?? ''} ${e?.reason ?? ''}`));
    };
    ws.onmessage = async (m) => {
      try {
        const raw = typeof m.data === 'string' ? m.data : await m.data.text();
        if (JSON.parse(raw)?.setupComplete) {
          clearTimeout(t);
          resolve();
        }
      } catch {
        /* wait */
      }
    };
  }).catch((e) => {
    closed = true;
    try {
      ws.close();
    } catch {
      /* closed */
    }
    throw e;
  });
  ws.onmessage = (m) => onMessage(m.data);
  ws.onclose = () => close('closed');

  // ---- mic → 16 kHz PCM → Gemini ----
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) {
    close('mic');
    const err = new Error(e?.name === 'NotAllowedError' ? 'denied' : 'mic-error');
    err.code = err.message;
    throw err;
  }
  src = audio.inp.createMediaStreamSource(stream);
  proc = audio.inp.createScriptProcessor(4096, 1, 1);
  proc.onaudioprocess = (ev) => {
    if (closed) return;
    const pcm = toPcm16k(ev.inputBuffer.getChannelData(0), audio.inp.sampleRate);
    send({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: b64FromBytes(pcm) } } });
  };
  src.connect(proc);
  // A ScriptProcessor only runs when connected to the output: through a muted gain.
  const mute = audio.inp.createGain();
  mute.gain.value = 0;
  proc.connect(mute);
  mute.connect(audio.inp.destination);
  onState?.('listening');
  bumpIdle();
  if (greet) send({ clientContent: { turns: [{ role: 'user', parts: [{ text: greet }] }], turnComplete: true } });

  return {
    close,
    done,
    sendText: (text) => send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } }),
  };
}
