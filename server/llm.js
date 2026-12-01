// One place for every AI call, with backup keys and backup providers, so the app never goes down
// because one key hit its limit.
//
// Order tried (only the ones that are set):
//   1. GROQ_API_KEY, then GROQ_API_KEY_2 … GROQ_API_KEY_9, and any in GROQ_API_KEYS (comma-separated)
//   2. AI_FALLBACK_URL + AI_FALLBACK_KEY + AI_FALLBACK_MODEL   (any OpenAI-compatible chat endpoint:
//      Cerebras, OpenRouter, Together, …)                      — chat only
//   3. GEMINI_API_KEY  (+ GEMINI_MODEL, default gemini-2.5-flash) — chat only
//   4. OPENAI_API_KEY  (+ OPENAI_MODEL, default gpt-4.1-mini; OPENAI_STT_MODEL, default whisper-1)
//
// A provider that answers 429 (limit), 401/403 (bad key), 404 (model gone), 5xx or a network error is
// skipped for a while and the next one is tried at once. A timeout also moves on, within the time
// budget. A bad request (400) is not retried elsewhere: the next provider would refuse it too.
// Keys never leave the server and are never logged.

const GROQ_CHAT_URL = () => process.env.GROQ_API_URL || 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_STT_URL = () => process.env.GROQ_STT_URL || 'https://api.groq.com/openai/v1/audio/transcriptions';

function groqKeys() {
  const list = [process.env.GROQ_API_KEY];
  for (let i = 2; i <= 9; i++) list.push(process.env[`GROQ_API_KEY_${i}`]);
  list.push(...String(process.env.GROQ_API_KEYS || '').split(','));
  return [...new Set(list.map((k) => String(k ?? '').trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean))];
}

/** Every provider that can do `kind` ('chat' | 'stt'), in the order they are tried. */
export function providers(kind = 'chat') {
  const out = groqKeys().map((key, i) => ({
    id: `groq${i + 1}`,
    vendor: 'groq',
    key,
    url: kind === 'stt' ? GROQ_STT_URL() : GROQ_CHAT_URL(),
  }));
  if (kind === 'chat') {
    const fbKey = (process.env.AI_FALLBACK_KEY || '').trim();
    const fbUrl = (process.env.AI_FALLBACK_URL || '').trim();
    const fbModel = (process.env.AI_FALLBACK_MODEL || '').trim();
    if (fbKey && fbUrl && fbModel) out.push({ id: 'fallback', vendor: 'other', key: fbKey, url: fbUrl, model: fbModel });
    const gem = (process.env.GEMINI_API_KEY || '').trim().replace(/^(['"])(.*)\1$/, '$2'); // a key pasted in quotes still works
    if (gem) {
      const g = {
        id: 'gemini',
        vendor: 'gemini',
        key: gem,
        url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        // Flash, not Pro: Pro takes seconds per answer, too slow for a live voice turn.
        model: (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim(),
      };
      // With a Gemini key, Gemini is the brain FIRST (warmer, more human replies); Groq is the backup.
      // AI_PRIMARY=groq keeps Groq first.
      if ((process.env.AI_PRIMARY || 'gemini').trim().toLowerCase() === 'groq') out.push(g);
      else out.unshift(g);
    }
  }
  const oa = (process.env.OPENAI_API_KEY || '').trim();
  if (oa)
    out.push({
      id: 'openai',
      vendor: 'other',
      key: oa,
      url: kind === 'stt' ? 'https://api.openai.com/v1/audio/transcriptions' : 'https://api.openai.com/v1/chat/completions',
      model: kind === 'stt' ? (process.env.OPENAI_STT_MODEL || 'whisper-1').trim() : (process.env.OPENAI_MODEL || 'gpt-4.1-mini').trim(),
    });
  return out;
}

export const hasProvider = (kind = 'chat') => providers(kind).length > 0;

// ---------- skip a provider for a while after it fails ----------
const resting = new Map(); // `${kind}:${id}:${key tail}` -> until (ms)
const restKey = (kind, p) => `${kind}:${p.id}:${p.key.slice(-6)}`;
const isResting = (kind, p) => (resting.get(restKey(kind, p)) ?? 0) > Date.now();
function rest(kind, p, status, retryAfter) {
  const ms =
    status === 401 || status === 403 ? 10 * 60000 : status === 404 ? 10 * 60000 : status === 429 ? Math.min(Math.max(Number(retryAfter) * 1000 || 30000, 5000), 5 * 60000) : 20000;
  resting.set(restKey(kind, p), Date.now() + ms);
}
export const _resetLlm = () => resting.clear();

const RETRY = (status) => status === 401 || status === 403 || status === 404 || status === 408 || status === 409 || status === 429 || status >= 500;

/** Groq-only request fields that other vendors refuse. */
function forVendor(body, p) {
  if (p.vendor === 'groq') return body;
  const { reasoning_effort, include_reasoning, ...rest } = body;
  // Gemini 2.5 Flash "thinks" by default (slow): off for live voice. GEMINI_THINKING=low|medium turns it on.
  if (p.vendor === 'gemini') return { ...rest, model: p.model, reasoning_effort: (process.env.GEMINI_THINKING || 'none').trim() };
  return { ...rest, model: p.model };
}

/**
 * Try each provider until one answers. send(p, signal) does the request and returns a Response.
 * Resolves { ok:true, res, provider } or { ok:false, code: 'no-key'|'timeout'|'error', status? }.
 */
// The last AI calls (which brain answered, how fast), shown in Data & PIN → Voice log.
const aiLog = [];
export const aiLogEntries = () => aiLog.slice().reverse();
const note = (e) => {
  aiLog.push({ at: new Date().toISOString(), ...e });
  if (aiLog.length > 60) aiLog.splice(0, aiLog.length - 60);
};

async function tryAll(kind, timeoutMs, send, label) {
  const t0 = Date.now();
  // Providers resting after an earlier failure are tried last: say so, or a skipped one looks silent.
  const resting = providers(kind).filter((p) => isResting(kind, p)).map((p) => p.id);
  const { fails, ...r } = await tryAllInner(kind, timeoutMs, send, label);
  note({ label, provider: r.provider ?? null, ms: Date.now() - t0, ok: r.ok, code: r.ok ? undefined : `${r.code}${r.status ? ' ' + r.status : ''}`, ...(fails ? { fails } : {}), ...(resting.length ? { resting } : {}) });
  return r;
}

async function tryAllInner(kind, timeoutMs, send, label) {
  const all = providers(kind);
  if (!all.length) return { ok: false, code: 'no-key' };
  // Rested providers go last (still tried if nothing else is left).
  const order = [...all.filter((p) => !isResting(kind, p)), ...all.filter((p) => isResting(kind, p))];
  const deadline = Date.now() + timeoutMs + Math.min(timeoutMs, 4000); // a little extra time for a backup
  let last = { ok: false, code: 'error' };
  const fails = [];
  const done = (r) => (fails.length ? { ...r, fails } : r);
  for (const [i, p] of order.entries()) {
    const left = deadline - Date.now();
    if (i > 0 && left < 400) break; // the first provider always gets its full time
    const perTry = i === 0 ? timeoutMs : Math.min(timeoutMs, left);
    try {
      const res = await send(p, AbortSignal.timeout(perTry));
      if (res.ok) return done({ ok: true, res, provider: p.id });
      // Why it failed, for the owner's Voice log (the vendor's short error text; never the key).
      let why = '';
      try {
        why = String((await res.text()) ?? '').replace(/\s+/g, ' ').slice(0, 160);
      } catch {
        /* no body */
      }
      console.warn(`[ai] ${label}: ${p.id} answered ${res.status} ${why}`);
      fails.push(`${p.id} ${res.status}${why ? `: ${why}` : ''}`);
      last = { ok: false, code: 'error', status: res.status };
      // A 400 from one vendor (e.g. a field it doesn't know) may still work at another vendor.
      const nextVendor = order[i + 1]?.vendor;
      if (!RETRY(res.status) && !(res.status === 400 && nextVendor && nextVendor !== p.vendor)) return done(last);
      rest(kind, p, res.status, res.headers?.get?.('retry-after'));
    } catch (e) {
      const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      console.warn(`[ai] ${label}: ${p.id} ${timeout ? 'timed out' : 'failed'}`);
      fails.push(`${p.id} ${timeout ? 'timeout' : 'network'}`);
      last = { ok: false, code: timeout ? 'timeout' : 'error' };
      rest(kind, p, 0);
    }
  }
  return done(last);
}

/**
 * A chat completion with fallback. body is the Groq-style body (model, messages, …).
 * Resolves { ok:true, content, provider } or { ok:false, code }.
 */
export async function chat(body, { timeoutMs = 6000, label = 'chat' } = {}) {
  const r = await tryAll(
    'chat',
    timeoutMs,
    (p, signal) =>
      fetch(p.url, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
        body: JSON.stringify(forVendor(body, p)),
      }),
    label,
  );
  if (!r.ok) return r;
  try {
    const json = await r.res.json();
    return { ok: true, content: String(json?.choices?.[0]?.message?.content ?? ''), provider: r.provider };
  } catch {
    return { ok: false, code: 'error' };
  }
}

/**
 * Speech to text with fallback. makeForm(model) builds the multipart body for one provider.
 * Resolves { ok:true, text, provider } or { ok:false, code }.
 */
export async function speechToText(makeForm, groqModel, { timeoutMs = 6000 } = {}) {
  const r = await tryAll(
    'stt',
    timeoutMs,
    (p, signal) => fetch(p.url, { method: 'POST', body: makeForm(p.vendor === 'groq' ? groqModel : p.model), signal, headers: { Authorization: `Bearer ${p.key}` } }),
    'whisper',
  );
  if (!r.ok) return r;
  try {
    const json = await r.res.json();
    return { ok: true, text: String(json?.text ?? ''), provider: r.provider };
  } catch {
    return { ok: false, code: 'error' };
  }
}

/**
 * Owner's "Test AI" button: one tiny JSON request to EACH chat provider, no fallback, no resting.
 * Resolves [{ id, ok, ms, status?, why? }] (vendor error text, never the key).
 */
export async function testProviders({ timeoutMs = 8000 } = {}) {
  const body = {
    model: (process.env.GROQ_ENTRY_MODEL || 'openai/gpt-oss-20b').trim(),
    temperature: 0,
    max_tokens: 300,
    reasoning_effort: 'low',
    include_reasoning: false,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'Return JSON only: {"ok": true}' },
      { role: 'user', content: 'test' },
    ],
  };
  return Promise.all(
    providers('chat').map(async (p) => {
      const t0 = Date.now();
      try {
        const res = await fetch(p.url, {
          method: 'POST',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
          body: JSON.stringify(forVendor(body, p)),
        });
        const text = String((await res.text().catch(() => '')) ?? '');
        if (res.ok) return { id: p.id, ok: true, ms: Date.now() - t0, ...(p.model ? { model: p.model } : {}) };
        return { id: p.id, ok: false, ms: Date.now() - t0, status: res.status, why: text.replace(/\s+/g, ' ').slice(0, 200), ...(p.model ? { model: p.model } : {}) };
      } catch (e) {
        const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
        return { id: p.id, ok: false, ms: Date.now() - t0, why: timeout ? 'timeout' : 'network error' };
      }
    }),
  );
}

/** For the log line at start-up: how many backups are ready (no keys shown). */
export const providerSummary = () => {
  const c = providers('chat').map((p) => p.id);
  const s = providers('stt').map((p) => p.id);
  return `chat: ${c.join(' → ') || 'none'}; voice: ${s.join(' → ') || 'none'}`;
};
