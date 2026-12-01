// Talking to the KaamTrack server, plus the two things kept on the device:
//   outbox — confirmed entries not yet accepted by the server (survives refresh/offline)
//   cache  — the last state we saw, so the app opens even with no connection
const OUTBOX_KEY = 'kaamtrack:outbox:v1';
const CACHE_KEY = 'kaamtrack:cache:v1';
const TIMEOUT_MS = 6000;
const PIN_KEY = 'kaamtrack:ownerPin';
export const DEFAULT_PIN = '1234';

/** The owner PIN remembered on this device (null = not unlocked here yet). */
export const ownerPin = {
  get: () => {
    try {
      return localStorage.getItem(PIN_KEY);
    } catch {
      return null;
    }
  },
  set: (pin) => {
    try {
      localStorage.setItem(PIN_KEY, pin);
    } catch {
      /* ignore */
    }
  },
  clear: () => {
    try {
      localStorage.removeItem(PIN_KEY);
    } catch {
      /* ignore */
    }
  },
};
export const OWNER_LOCKED = 'kaamtrack:owner-locked';

async function request(path, options = {}) {
  // Owner-only calls (setup saves, demo reset, wage approvals) carry the PIN; the server ignores it elsewhere.
  const headers = { 'X-Owner-Pin': ownerPin.get() ?? DEFAULT_PIN };
  if (options.body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    cache: 'no-store',
    headers,
    signal: AbortSignal.timeout?.(options.timeout ?? TIMEOUT_MS),
    ...options,
  });
  const body = await res.json().catch(() => ({}));
  // The PIN was changed on another device: lock the owner pages here until it is entered again.
  if (res.status === 403 && body.code === 'wrong-pin' && typeof window !== 'undefined') {
    ownerPin.clear();
    window.dispatchEvent(new Event(OWNER_LOCKED));
  }
  return { status: res.status, ...body };
}

/** Network failures throw; HTTP answers (incl. 4xx) resolve with { status, ...body }. */
export const api = {
  state: async () => {
    const r = await request('/api/state');
    if (r.status !== 200) throw new Error(`state ${r.status}`);
    return r;
  },
  event: (event) => request('/api/event', { method: 'POST', body: JSON.stringify(event) }),
  setup: (setup) => request('/api/setup', { method: 'POST', body: JSON.stringify(setup) }),
  resetDemo: ({ big = false } = {}) => request('/api/reset-demo', { method: 'POST', body: JSON.stringify({ big }), timeout: 20000 }),
  ownerStatus: () => request('/api/owner/status'),
  ownerLogin: (pin) => request('/api/owner/login', { method: 'POST', body: JSON.stringify({ pin }) }),
  changePin: (newPin) => request('/api/owner/pin', { method: 'POST', body: JSON.stringify({ newPin }) }),
  // Worker phones: join code → sign up; Store / Supervisor purchases (see server/workerAccess.js).
  joinCheck: (code) => request('/api/join/check', { method: 'POST', body: JSON.stringify({ code }) }),
  join: (body) => request('/api/join', { method: 'POST', body: JSON.stringify(body) }),
  joinCode: () => request('/api/owner/join-code'),
  setJoinCode: (code) => request('/api/owner/join-code', { method: 'POST', body: JSON.stringify({ code }) }),
  // Optional Telegram alerts for the owner (server/telegram.js).
  telegram: () => request('/api/owner/telegram'),
  telegramConnect: () => request('/api/owner/telegram/connect', { method: 'POST' }),
  telegramTest: () => request('/api/owner/telegram/test', { method: 'POST' }),
  telegramDisconnect: () => request('/api/owner/telegram/disconnect', { method: 'POST' }),
  voiceLog: () => request('/api/voice/log'),
  aiTest: () => request('/api/voice/ai-test', { method: 'POST', body: '{}', timeout: 15000 }),
  telegramBriefing: (lang = 'hi') => request('/api/owner/telegram/briefing', { method: 'POST', body: JSON.stringify({ lang }) }),
  workerPurchase: (body) => request('/api/worker/purchase', { method: 'POST', body: JSON.stringify(body) }),
  workerTask: (body) => request('/api/worker/task', { method: 'POST', body: JSON.stringify(body) }),
  confirmPurchase: (body) => request('/api/worker/purchase-confirm', { method: 'POST', body: JSON.stringify(body) }),
  restore: (data) => request('/api/restore', { method: 'POST', body: JSON.stringify(data), timeout: 120000 }),
  /** The whole business as one Excel workbook (a tab per sheet) as a Blob. */
  workbook: async (range = 'month', lang = 'hi') => {
    const res = await fetch(`/api/export.xlsx?range=${encodeURIComponent(range)}&lang=${lang === 'en' ? 'en' : 'hi'}`, { cache: 'no-store', headers: { 'X-Owner-Pin': ownerPin.get() ?? DEFAULT_PIN } });
    if (!res.ok) throw new Error(`workbook ${res.status}`);
    return res.blob();
  },
  /** The full backup file (setup + ledger) as a Blob. */
  backup: async () => {
    const res = await fetch('/api/backup', { cache: 'no-store', headers: { 'X-Owner-Pin': ownerPin.get() ?? DEFAULT_PIN } });
    if (!res.ok) throw new Error(`backup ${res.status}`);
    return res.blob();
  },
};

/** Live updates from the server. Returns a function that closes the stream. */
export function openStream({ onOpen, onEvent, onSetup, onReset, onError }) {
  if (typeof EventSource === 'undefined') return null; // caller falls back to polling
  const es = new EventSource('/api/stream');
  const json = (fn) => (msg) => {
    try {
      fn(JSON.parse(msg.data));
    } catch {
      /* ignore malformed */
    }
  };
  es.addEventListener('hello', () => onOpen?.());
  es.addEventListener('event', json((d) => onEvent?.(d.event)));
  es.addEventListener('setup', json((d) => onSetup?.(d.setup)));
  es.addEventListener('reset', () => onReset?.());
  es.onerror = () => onError?.(); // EventSource reconnects by itself
  return () => es.close();
}

// ---------- local persistence ----------
const read = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full/blocked — still works in memory */
  }
};

export const outbox = {
  load: () => read(OUTBOX_KEY, []),
  save: (list) => write(OUTBOX_KEY, list),
};
export const cache = {
  load: () => read(CACHE_KEY, null),
  save: (data) => write(CACHE_KEY, data),
};
