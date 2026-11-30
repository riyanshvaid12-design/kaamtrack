// Gemini's voice (server/tts.js): off without a key; WAV out; repeated sentences cached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
delete process.env.GEMINI_API_KEY;
const TTS = await import('../server/tts.js');

test('tts: off without GEMINI_API_KEY', async () => {
  delete process.env.GEMINI_API_KEY;
  assert.equal(TTS.ttsEnabled(), false);
  assert.deepEqual(await TTS.synthesize('नमस्ते'), { ok: false, code: 'off' });
});

test('tts: Gemini PCM → WAV; the same sentence comes from the cache; failures give a code', async () => {
  process.env.GEMINI_API_KEY = 'g';
  const real = globalThis.fetch;
  let calls = 0;
  let sent = null;
  globalThis.fetch = async (url, init) => {
    calls++;
    sent = { url: String(url), body: JSON.parse(init.body), key: init.headers['x-goog-api-key'] };
    const pcm = Buffer.alloc(4800).toString('base64');
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm } }] } }] }), { status: 200 });
  };
  try {
    const r = await TTS.synthesize('हाँ बोलिए', 'hi');
    assert.equal(r.ok, true);
    assert.equal(r.wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(r.wav.readUInt32LE(24), 24000);
    assert.equal(r.wav.length, 44 + 4800);
    assert.match(sent.url, /gemini-2\.5-flash-preview-tts:generateContent$/);
    assert.equal(sent.key, 'g');
    assert.deepEqual(sent.body.generationConfig.responseModalities, ['AUDIO']);
    assert.match(sent.body.contents[0].parts[0].text, /हाँ बोलिए/);
    const again = await TTS.synthesize('हाँ बोलिए', 'hi');
    assert.equal(again.cached, true);
    assert.equal(calls, 1);
    globalThis.fetch = async () => new Response('no', { status: 429 });
    assert.deepEqual(await TTS.synthesize('कुछ नया', 'hi'), { ok: false, code: 'error', status: 429 });
  } finally {
    globalThis.fetch = real;
    delete process.env.GEMINI_API_KEY;
  }
});
