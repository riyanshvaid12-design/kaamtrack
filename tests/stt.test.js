// AI voice: Groq Whisper speech-to-text (server/stt.js) with a MOCKED Groq — no key, no network.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GROQ_API_KEY = ''; // a real .env on this computer must not switch it on here
const STT = await import('../server/stt.js');
const { createSpeechDetector, workerCloud, ownerCloud } = await import('../src/lib/cloudVoice.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');
const { parseReport } = await import('../src/lib/parse.js');

// ---------------------------------------------------------------- pure parts
test('vocabulary prompt: this factory\'s workers, stages and Hindi number words, kept short', () => {
  const setup = seedSetup();
  const p = STT.vocabularyPrompt({ ...setup, workers: [...setup.workers, { id: 99, name: { hi: 'छुपा', en: '' }, status: 'rejected' }] }, 'hi');
  assert.ok(p.includes('रमेश'), p);
  assert.ok(p.includes('डेढ़ सौ'));
  const stage = setup.products[0].stages[0].name.hi;
  assert.ok(p.includes(stage), 'stage names are in the prompt');
  assert.ok(!p.includes('छुपा'), 'a rejected worker is left out');
  // Groq refuses a prompt over 896 UTF-8 bytes (each Devanagari letter is 3): that broke every Hindi clip.
  assert.ok(Buffer.byteLength(p) <= STT.PROMPT_MAX_BYTES, `prompt is ${Buffer.byteLength(p)} bytes`);
  const many = { ...setup, workers: Array.from({ length: 200 }, (_, i) => ({ id: i + 1, name: { hi: `कारीगर नंबर ${i + 1}`, en: '' } })) };
  assert.ok(Buffer.byteLength(STT.vocabularyPrompt(many, 'hi')) <= STT.PROMPT_MAX_BYTES, 'a big factory still fits');
});

test('Whisper "hearing" things in silence never becomes an entry', () => {
  for (const t of ['Thank you.', 'Thanks for watching!', 'धन्यवाद।', 'सब्सक्राइब करें', '...', '  ']) assert.equal(STT.cleanTranscript(t), '', t);
  assert.equal(STT.cleanTranscript('  बुनाई के   50 पीस  '), 'बुनाई के 50 पीस');
});

test('speech detector: room noise is not speech; a quiet voice above it is', () => {
  const d = createSpeechDetector();
  let started = false;
  for (let i = 0; i < 20; i++) started = d.push(0.002 + (i % 3) * 0.0005) || started; // quiet room
  assert.equal(started, false);
  for (let i = 0; i < 3; i++) started = d.push(0.02) || started; // someone speaks softly
  assert.equal(started, true);
  // One click is not speech.
  const e = createSpeechDetector();
  for (let i = 0; i < 10; i++) e.push(0.002);
  assert.equal(e.push(0.05), false);
});

test('who may use AI voice from a phone: approved workers and the owner', () => {
  assert.equal(workerCloud({ id: 50, status: 'pending' }, 't'), undefined);
  assert.equal(workerCloud({ id: 50, status: 'rejected' }, 't'), undefined);
  assert.equal(workerCloud(null, 't'), undefined);
  assert.deepEqual(workerCloud({ id: 7 }, 'tok').headers, { 'X-Worker-Id': '7', 'X-Worker-Token': 'tok' });
  assert.equal(ownerCloud('1234').headers['X-Owner-Pin'], '1234');
});

test('rate limiter: N per window per user', () => {
  const ok = STT.createLimiter(3, 60000);
  assert.deepEqual([ok('a'), ok('a'), ok('a'), ok('a'), ok('b')], [true, true, true, false, true]);
});

test('Hinglish numbers as Whisper writes them reach the parser right', () => {
  const st = seedSetup();
  const ctx = { products: st.products, workers: st.workers, expect: null, knownWorkerId: 7 };
  const r = parseReport('bunai sade teen sau piece ho gaye', ctx);
  assert.equal(r.good ?? r.fields?.good, 350, JSON.stringify(r));
  assert.equal((parseReport('sawa sau piece bunai', ctx).good ?? null), 125);
});

// ---------------------------------------------------------------- transcribe() with a mocked fetch
async function withFetch(fake, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

test('transcribe: no key → no-key, and Groq is never called', async () => {
  process.env.GROQ_API_KEY = '';
  let called = false;
  const r = await withFetch(async () => ((called = true), new Response('{}')), () => STT.transcribe(Buffer.from('x'), 'audio/mp4'));
  assert.deepEqual(r, { ok: false, code: 'no-key' });
  assert.equal(called, false);
});

test('transcribe: sends the clip, model, Hindi hint and vocabulary to Groq; key stays in the header', async () => {
  process.env.GROQ_API_KEY = 'test-key';
  try {
    let seen;
    const r = await withFetch(
      async (url, init) => {
        seen = { url, auth: init.headers.Authorization, form: init.body };
        return new Response(JSON.stringify({ text: ' बुनाई के साढ़े तीन सौ पीस ' }), { status: 200 });
      },
      () => STT.transcribe(Buffer.alloc(2000, 1), 'audio/mp4', { lang: 'hi', prompt: 'कारीगर: रमेश' }),
    );
    assert.deepEqual(r, { ok: true, text: 'बुनाई के साढ़े तीन सौ पीस', provider: 'groq1' });
    assert.match(seen.url, /audio\/transcriptions$/);
    assert.equal(seen.auth, 'Bearer test-key');
    assert.equal(seen.form.get('model'), 'whisper-large-v3');
    assert.equal(seen.form.get('language'), 'hi');
    assert.equal(seen.form.get('prompt'), 'कारीगर: रमेश');
    assert.equal(seen.form.get('file').name, 'clip.m4a'); // iPhone Safari records audio/mp4
    // English: Whisper detects the language itself (en-IN speakers mix Hindi words).
    await withFetch(
      async (url, init) => ((seen = init.body), new Response('{"text":"ok"}')),
      () => STT.transcribe(Buffer.alloc(10, 1), 'audio/webm;codecs=opus', { lang: 'en' }),
    );
    assert.equal(seen.get('language'), null);
    assert.equal(seen.get('file').name, 'clip.webm');
  } finally {
    process.env.GROQ_API_KEY = '';
  }
});

test('transcribe: a Groq error or a slow answer → a code, so the phone falls back', async () => {
  process.env.GROQ_API_KEY = 'test-key';
  process.env.GROQ_STT_TIMEOUT_MS = '50';
  try {
    const err = await withFetch(async () => new Response('nope', { status: 500 }), () => STT.transcribe(Buffer.from('abc'), 'audio/webm'));
    assert.deepEqual(err, { ok: false, code: 'error', status: 500 });
    const slow = await withFetch(
      (url, init) =>
        new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
      () => STT.transcribe(Buffer.from('abc'), 'audio/webm'),
    );
    assert.deepEqual(slow, { ok: false, code: 'timeout' });
    const down = await withFetch(async () => {
      throw new TypeError('fetch failed');
    }, () => STT.transcribe(Buffer.from('abc'), 'audio/webm'));
    assert.deepEqual(down, { ok: false, code: 'error' });
  } finally {
    process.env.GROQ_API_KEY = '';
    delete process.env.GROQ_STT_TIMEOUT_MS;
  }
});

// ---------------------------------------------------------------- the server, end to end (mock Groq)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function mockGroq() {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1');
      calls.push({ auth: req.headers.authorization, body });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ text: 'bunai sade teen sau piece' }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ calls, url: `http://127.0.0.1:${server.address().port}/v1/audio/transcriptions`, close: () => server.close() })));
}

async function startServer(env) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-stt-'));
  const port = 39000 + Math.floor(Math.random() * 900);
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    env: { ...process.env, PORT: String(port), HTTPS: '0', DATA_DIR: dataDir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 15000);
    child.stdout.on('data', (d) => String(d).includes('KaamTrack is running') && (clearTimeout(t), resolve()));
    child.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  });
  const base = `http://127.0.0.1:${port}`;
  const json = async (res) => ({ status: res.status, ...(await res.json()) });
  return {
    get: async (p) => json(await fetch(base + p)),
    post: async (p, body, headers = {}) => json(await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })),
    clip: async (headers, bytes = 4000, lang = 'hi') =>
      json(await fetch(`${base}/api/voice/transcribe?lang=${lang}`, { method: 'POST', headers: { 'Content-Type': 'audio/mp4', ...headers }, body: Buffer.alloc(bytes, 7) })),
    stop: () => (child.kill(), fs.rmSync(dataDir, { recursive: true, force: true })),
  };
}

test('server without a key: AI voice is off and phones keep the browser mic', async () => {
  const srv = await startServer({ GROQ_API_KEY: '' });
  try {
    assert.equal((await srv.get('/api/voice/status')).whisper, false);
    assert.equal((await srv.clip({ 'X-Owner-Pin': '1234' })).code, 'no-key');
  } finally {
    srv.stop();
  }
});

test('server with a key: owner and approved workers get text; others are refused; size and rate limited', async () => {
  const groq = await mockGroq();
  const srv = await startServer({ GROQ_API_KEY: 'test-key', GROQ_STT_URL: groq.url });
  try {
    assert.equal((await srv.get('/api/voice/status')).whisper, true);
    // Nobody / a wrong PIN / an unknown worker → refused, and Groq is not called.
    assert.equal((await srv.clip({})).status, 403);
    assert.equal((await srv.clip({ 'X-Owner-Pin': '0000' })).status, 403);
    assert.equal((await srv.clip({ 'X-Worker-Id': '999' })).status, 403);
    assert.equal(groq.calls.length, 0);
    // The owner.
    const own = await srv.clip({ 'X-Owner-Pin': '1234' });
    assert.deepEqual([own.status, own.ok, own.text], [200, true, 'bunai sade teen sau piece']);
    assert.equal(groq.calls[0].auth, 'Bearer test-key');
    assert.match(groq.calls[0].body, /whisper-large-v3/);
    assert.match(groq.calls[0].body, /filename="clip\.m4a"/);
    // A worker the owner added (no phone token yet) works by id, like their entries do.
    assert.equal((await srv.clip({ 'X-Worker-Id': '12' })).ok, true);
    // A new sign-up is pending → refused until the owner approves.
    const st = await srv.get('/api/state');
    const stage = `${st.products[0].id}/${st.products[0].stages[0].id}`;
    const j = await srv.post('/api/join', { code: '4321', name: 'नया कारीगर', stages: [stage], requestedRole: 'worker' });
    const pendingId = j.worker?.id;
    assert.ok(pendingId, JSON.stringify(j));
    assert.equal((await srv.clip({ 'X-Worker-Id': String(pendingId), 'X-Worker-Token': j.token })).status, 403);
    // Too big a clip.
    assert.equal((await srv.clip({ 'X-Owner-Pin': '1234' }, 3 * 1024 * 1024 + 10)).code, 'too-big');
    // Empty clip.
    assert.equal((await srv.clip({ 'X-Owner-Pin': '1234' }, 0)).code, 'empty');
    // Rate limit: 30 a minute per user.
    let last;
    for (let i = 0; i < 31; i++) last = await srv.clip({ 'X-Worker-Id': '7' }, 100);
    assert.equal(last.status, 429);
    assert.equal(last.code, 'busy');
  } finally {
    srv.stop();
    groq.close();
  }
});

test('transcribe: a 400 with the prompt is retried once without it (the words are not lost)', async () => {
  process.env.GROQ_API_KEY = 'test-key';
  const real = globalThis.fetch;
  const prompts = [];
  globalThis.fetch = async (url, init) => {
    prompts.push(init.body.get('prompt'));
    return prompts.length === 1 ? new Response('{"error":{"code":"invalid_prompt"}}', { status: 400 }) : new Response(JSON.stringify({ text: 'सौ पीस' }), { status: 200 });
  };
  try {
    const r = await STT.transcribe(Buffer.from('abc'), 'audio/webm', { prompt: 'बुनाई' });
    assert.equal(r.ok, true);
    assert.equal(r.text, 'सौ पीस');
    assert.deepEqual(prompts, ['बुनाई', null]);
  } finally {
    globalThis.fetch = real;
    process.env.GROQ_API_KEY = '';
  }
});

test('Wispr Flow first (when WISPR_API_KEY is set) for a WAV clip; any Wispr failure → Groq Whisper', async () => {
  process.env.GROQ_API_KEY = 'test-key';
  process.env.WISPR_API_KEY = 'wispr-key';
  const real = globalThis.fetch;
  const calls = [];
  let wisprStatus = 200;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('wisprflow')) {
      return wisprStatus === 200 ? new Response(JSON.stringify({ id: 'x', text: 'सौ पीस हो गए' }), { status: 200 }) : new Response('{"detail":"no"}', { status: wisprStatus });
    }
    return new Response(JSON.stringify({ text: 'ग्रोक ने लिखा' }), { status: 200 });
  };
  try {
    assert.equal(STT.wisprEnabled(), true);
    let r = await STT.transcribe(Buffer.from('RIFFfake'), 'audio/wav', { lang: 'hi', words: ['रमेश'] });
    assert.deepEqual(r, { ok: true, text: 'सौ पीस हो गए', provider: 'wispr' });
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.audio, Buffer.from('RIFFfake').toString('base64'));
    assert.deepEqual(body.language, ['hi']);
    assert.deepEqual(body.context.dictionary_context, ['रमेश']);
    assert.equal(calls[0].init.headers.Authorization, 'Bearer wispr-key');
    wisprStatus = 500;
    calls.length = 0;
    r = await STT.transcribe(Buffer.from('RIFFfake'), 'audio/wav', { lang: 'hi' });
    assert.equal(r.text, 'ग्रोक ने लिखा');
    assert.equal(calls.length, 2, 'Wispr, then Groq');
    calls.length = 0;
    r = await STT.transcribe(Buffer.from('webm'), 'audio/webm', { lang: 'hi' });
    assert.equal(calls.length, 1, 'not a WAV → straight to Groq');
  } finally {
    globalThis.fetch = real;
    process.env.GROQ_API_KEY = '';
    delete process.env.WISPR_API_KEY;
  }
});
