// Gemini Live client (src/lib/liveAgent.js) against a pretend Gemini: setup → setupComplete,
// mic audio goes out as 16 kHz PCM, a toolCall runs our tool and the answer goes back with its id,
// spoken audio is played, transcripts become turns, and a session that never opens rejects (fallback).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const sent = [];
let server = null; // how the pretend Gemini answers
class FakeWS {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    FakeWS.last = this;
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    }, 1);
  }
  send(s) {
    const m = JSON.parse(s);
    sent.push(m);
    server?.(m, this);
  }
  emit(obj) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code: 1000, reason: '' });
  }
}
class FakeCtx {
  constructor() {
    this.sampleRate = 48000;
    this.currentTime = 0;
    this.destination = {};
    FakeCtx.made.push(this);
  }
  resume() {}
  close() {
    return Promise.resolve();
  }
  createBuffer(ch, n, rate) {
    const data = new Float32Array(n);
    return { duration: n / rate, getChannelData: () => data };
  }
  createBufferSource() {
    const node = { connect() {}, start: (at) => FakeCtx.played.push(at), stop() {} };
    return node;
  }
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }
  createScriptProcessor() {
    const p = { connect() {}, disconnect() {} };
    FakeCtx.proc = p;
    return p;
  }
  createGain() {
    return { gain: { value: 1 }, connect() {} };
  }
}
FakeCtx.made = [];
FakeCtx.played = [];
globalThis.window = { AudioContext: FakeCtx };
globalThis.WebSocket = FakeWS;
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } }, configurable: true });

const L = await import('../src/lib/liveAgent.js');

test('live client: opens, streams mic, runs a tool call, plays audio, reports turns', async () => {
  sent.length = 0;
  server = (m, ws) => {
    if (m.setup) setTimeout(() => ws.emit({ setupComplete: {} }), 1);
  };
  assert.equal(L.liveSupported, true);
  const audio = L.prepareLiveAudio();
  const turns = [];
  const calls = [];
  const s = await L.startLive({
    audio,
    live: { url: 'wss://x?access_token=t', model: 'gemini-test' },
    system: 'sys',
    tools: [{ name: 'record_work', description: 'd', parameters: { type: 'OBJECT', properties: {} } }],
    runTool: async (name, args) => (calls.push([name, args]), { ok: true, said: 'डिज़ाइन 7, बुनाई, 50 पीस' }),
    onTurn: (who, text) => turns.push([who, text]),
  });
  assert.equal(sent[0].setup.model, 'models/gemini-test');
  // mic → realtimeInput audio (48 kHz in → 16 kHz PCM16 out: 4096 samples → 1365 → 2730 bytes)
  FakeCtx.proc.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4096).fill(0.5) } });
  const audioMsg = sent.find((m) => m.realtimeInput);
  assert.equal(audioMsg.realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');
  assert.equal(Buffer.from(audioMsg.realtimeInput.audio.data, 'base64').length, 2730);
  // Gemini hears, calls the tool, talks
  const ws = FakeWS.last;
  ws.emit({ serverContent: { inputTranscription: { text: 'डिज़ाइन 7 बुनाई पचास' } } });
  ws.emit({ toolCall: { functionCalls: [{ id: 'c1', name: 'record_work', args: { design: '7', stage: 'बुनाई', good: 50 } }] } });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls, [['record_work', { design: '7', stage: 'बुनाई', good: 50 }]]);
  const reply = sent.find((m) => m.toolResponse);
  assert.equal(reply.toolResponse.functionResponses[0].id, 'c1');
  assert.equal(reply.toolResponse.functionResponses[0].response.ok, true);
  const pcm = Buffer.alloc(4800).toString('base64'); // 100 ms at 24 kHz
  ws.emit({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm } }] }, outputTranscription: { text: 'लिख दिया' } } });
  ws.emit({ serverContent: { turnComplete: true } });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(FakeCtx.played.length, 1);
  assert.deepEqual(turns, [['me', 'डिज़ाइन 7 बुनाई पचास'], ['app', 'लिख दिया']]);
  s.close('test');
  assert.equal(await s.done, 'test');
});

test('live client: a session Google closes before setupComplete rejects, so the old pipeline runs', async () => {
  server = (m, ws) => {
    if (m.setup) setTimeout(() => ws.close(), 1);
  };
  await assert.rejects(L.startLive({ audio: L.prepareLiveAudio(), live: { url: 'wss://x', model: 'bad-model' }, system: 's', tools: [], runTool: async () => ({}) }), /live-closed/);
});
