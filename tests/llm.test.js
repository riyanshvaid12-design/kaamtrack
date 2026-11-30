// Backup AI keys / providers (server/llm.js): a key at its limit never takes the AI down.
import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const k of Object.keys(process.env)) if (/^(GROQ_|OPENAI_|GEMINI_|AI_FALLBACK_)/.test(k)) delete process.env[k];
const LLM = await import('../server/llm.js');

const withFetch = async (fake, fn) => {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
};
const ok = (content) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const clean = () => {
  for (const k of Object.keys(process.env)) if (/^(GROQ_|OPENAI_|GEMINI_|AI_FALLBACK_)/.test(k)) delete process.env[k];
  LLM._resetLlm();
};

test('llm: providers are listed in order, duplicates dropped, quotes stripped', () => {
  clean();
  process.env.GROQ_API_KEY = '"k1"';
  process.env.GROQ_API_KEY_2 = 'k2';
  process.env.GROQ_API_KEYS = 'k2, k3';
  process.env.OPENAI_API_KEY = 'oa';
  assert.deepEqual(LLM.providers('chat').map((p) => p.id), ['groq1', 'groq2', 'groq3', 'openai']);
  assert.equal(LLM.providers('chat')[0].key, 'k1');
  assert.deepEqual(LLM.providers('stt').map((p) => p.id), ['groq1', 'groq2', 'groq3', 'openai']);
  process.env.GEMINI_API_KEY = 'g';
  assert.ok(LLM.providers('chat').some((p) => p.id === 'gemini'));
  assert.ok(!LLM.providers('stt').some((p) => p.id === 'gemini'));
  clean();
  assert.equal(LLM.hasProvider('chat'), false);
});

test('llm: a key at its limit (429) → the next key answers; it is skipped next time', async () => {
  clean();
  process.env.GROQ_API_KEY = 'k1';
  process.env.GROQ_API_KEY_2 = 'k2';
  const used = [];
  const fake = async (url, init) => {
    const key = init.headers.Authorization.slice(7);
    used.push(key);
    return key === 'k1' ? new Response('limit', { status: 429, headers: { 'retry-after': '60' } }) : ok('hello');
  };
  const r = await withFetch(fake, () => LLM.chat({ model: 'm', messages: [] }));
  assert.equal(r.ok, true);
  assert.equal(r.content, 'hello');
  assert.deepEqual(used, ['k1', 'k2']);
  used.length = 0;
  await withFetch(fake, () => LLM.chat({ model: 'm', messages: [] }));
  assert.deepEqual(used, ['k2'], 'the resting key is tried last, so the good one goes first');
});

test('llm: a backup vendor gets its own model and no Groq-only fields', async () => {
  clean();
  process.env.GROQ_API_KEY = 'k1';
  process.env.OPENAI_API_KEY = 'oa';
  process.env.OPENAI_MODEL = 'om';
  let sent = null;
  const r = await withFetch(async (url, init) => {
    if (init.headers.Authorization === 'Bearer k1') throw new TypeError('fetch failed');
    sent = JSON.parse(init.body);
    return ok('x');
  }, () => LLM.chat({ model: 'openai/gpt-oss-20b', reasoning_effort: 'low', include_reasoning: false, messages: [] }));
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'openai');
  assert.equal(sent.model, 'om');
  assert.equal('reasoning_effort' in sent, false);
  assert.equal('include_reasoning' in sent, false);
});

test('llm: a bad request (400) is not sent to the backups', async () => {
  clean();
  process.env.GROQ_API_KEY = 'k1';
  process.env.GROQ_API_KEY_2 = 'k2';
  let calls = 0;
  const r = await withFetch(async () => (calls++, new Response('bad', { status: 400 })), () => LLM.chat({ model: 'm', messages: [] }));
  assert.equal(r.ok, false);
  assert.equal(calls, 1);
});

test('llm: every provider down → error; no key → no-key', async () => {
  clean();
  assert.deepEqual(await LLM.chat({ model: 'm', messages: [] }), { ok: false, code: 'no-key' });
  process.env.GROQ_API_KEY = 'k1';
  process.env.GROQ_API_KEY_2 = 'k2';
  const r = await withFetch(async () => new Response('x', { status: 503 }), () => LLM.chat({ model: 'm', messages: [] }));
  assert.deepEqual(r, { ok: false, code: 'error', status: 503 });
  clean();
});

test('llm: speech-to-text falls back to the second key with the same Whisper model', async () => {
  clean();
  process.env.GROQ_API_KEY = 'k1';
  process.env.GROQ_API_KEY_2 = 'k2';
  const models = [];
  const r = await withFetch(
    async (url, init) => {
      models.push(init.body.get('model'));
      return init.headers.Authorization === 'Bearer k1' ? new Response('x', { status: 429 }) : new Response(JSON.stringify({ text: 'सौ पीस' }), { status: 200 });
    },
    () => LLM.speechToText((m) => { const f = new FormData(); f.append('model', m); return f; }, 'whisper-large-v3-turbo'),
  );
  assert.deepEqual(r, { ok: true, text: 'सौ पीस', provider: 'groq2' });
  assert.deepEqual(models, ['whisper-large-v3-turbo', 'whisper-large-v3-turbo']);
  clean();
});

test('llm: with a Gemini key Gemini answers first (thinking off); AI_PRIMARY=groq keeps Groq first', async () => {
  clean();
  process.env.GROQ_API_KEY = 'k1';
  process.env.GEMINI_API_KEY = 'g';
  assert.deepEqual(LLM.providers('chat').map((p) => p.id), ['gemini', 'groq1']);
  assert.deepEqual(LLM.providers('stt').map((p) => p.id), ['groq1'], 'listening stays on Groq Whisper');
  let sent = null;
  const r = await withFetch(async (url, init) => ((sent = { url: String(url), body: JSON.parse(init.body) }), ok('जी, आज 100 पीस बने।')), () =>
    LLM.chat({ model: 'openai/gpt-oss-20b', reasoning_effort: 'low', include_reasoning: false, messages: [] }),
  );
  assert.equal(r.provider, 'gemini');
  assert.match(sent.url, /generativelanguage/);
  assert.equal(sent.body.model, 'gemini-2.5-flash');
  assert.equal(sent.body.reasoning_effort, 'none');
  assert.equal('include_reasoning' in sent.body, false);
  process.env.AI_PRIMARY = 'groq';
  assert.deepEqual(LLM.providers('chat').map((p) => p.id), ['groq1', 'gemini']);
  delete process.env.AI_PRIMARY;
  clean();
});

test('llm: Gemini refuses a request (400) → Groq still answers', async () => {
  clean();
  process.env.GROQ_API_KEY = 'k1';
  process.env.GEMINI_API_KEY = 'g';
  const r = await withFetch(async (url) => (String(url).includes('generativelanguage') ? new Response('bad', { status: 400 }) : ok('groq')), () => LLM.chat({ model: 'm', messages: [] }));
  assert.deepEqual([r.ok, r.provider, r.content], [true, 'groq1', 'groq']);
  clean();
});
