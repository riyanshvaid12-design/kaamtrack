// The demo's stand-in for the server: same validation rules, data kept in this browser only.
// Other tabs of the same browser stay in sync through the 'storage' event, so a worker tab and
// an owner tab update each other live during the demo, just like two phones on the real server.
import { applyRules, checkShape } from '../../server/rules.js';
import { DEMO_STATE_KEY, demoStorage } from './mode.js';
import { buildDemoState } from './seed.js';

let lastJson = null;

/** The demo data: what this browser saved last, else a freshly built factory. */
export function demoBoot() {
  const saved = demoStorage.load();
  if (saved?.ledger && saved?.products) return saved;
  const fresh = buildDemoState();
  demoPersist(fresh);
  return fresh;
}

export function demoPersist(data) {
  const json = JSON.stringify(data);
  if (json === lastJson) return;
  lastJson = json;
  try {
    localStorage.setItem(DEMO_STATE_KEY, json);
  } catch {
    /* storage full — the demo still works in memory */
  }
}

/** Build a new factory (the "Reset demo" button). */
export function demoReset() {
  const fresh = buildDemoState();
  demoPersist(fresh);
  return fresh;
}

/** Run entries through the server's rules, in order. Returns { accepted, refused }. */
export function demoAccept(state, events) {
  const accepted = [];
  const refused = [];
  let ledger = state.ledger;
  for (const e of events) {
    const shape = checkShape(e);
    const verdict = shape ? { ok: false, code: 'malformed' } : applyRules(e, { ...state, ledger });
    if (verdict.ok) {
      const ev = { ...verdict.event, receivedAt: Date.now() };
      accepted.push(ev);
      ledger = [...ledger, ev];
    } else refused.push({ id: e.id, code: verdict.code, raw: e.raw });
  }
  return { accepted, refused };
}

/** Changes made in another tab of this browser. Returns an unsubscribe function. */
export function demoSubscribe(onData) {
  const handler = (e) => {
    if (e.key !== DEMO_STATE_KEY || !e.newValue) return;
    try {
      lastJson = e.newValue;
      onData(JSON.parse(e.newValue));
    } catch {
      /* ignore */
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
