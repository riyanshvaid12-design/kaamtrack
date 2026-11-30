// App store, shared by the worker terminal and the owner side.
//
// The SERVER is the single source of truth (see /server). This store:
//  - opens instantly from the last cached state, then loads GET /api/state;
//  - stays live via the /api/stream push (falls back to polling every 2 s);
//  - appends confirmed entries optimistically AND to a persisted outbox, then POSTs them —
//    if the server is unreachable they wait ("offline — will sync") and are never lost;
//  - saves setup edits to POST /api/setup (debounced) — only the rows this phone changed since it
//    last heard from the server, so two phones editing at once don't wipe each other's rows.
// The production ledger is APPEND-ONLY: there is no action that edits or removes a shared entry.
// (DROP_EVENT only removes a LOCAL optimistic copy that the server refused to accept.)
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { STRINGS } from './i18n.js';
import { getDevice } from './device.js';
import { SETUP_KEYS, seedState, stampEvent, uid } from './ledgerShape.js';
import { api, cache, openStream, outbox } from './sync.js';
import { diffSetup, isEmptyPatch } from './setupPatch.js';
// Demo mode (/demo or ?demo=1): a big seeded factory kept in this browser only — never the server.
import { DEMO } from '../demo/mode.js';
import { demoAccept, demoBoot, demoPersist, demoReset, demoSubscribe } from '../demo/demoStore.js';

export { uid };

const LANG_KEY = 'kaamtrack:lang';
const pickSetup = (s) => Object.fromEntries(SETUP_KEYS.map((k) => [k, s[k] ?? (k === 'business' ? {} : [])]));
const pickShared = (s) => ({ ...pickSetup(s), ledger: s.ledger });

/** Server ledger + our not-yet-accepted entries (deduped by id). */
function mergeLedger(serverLedger, pending) {
  const known = new Set(serverLedger.map((e) => e.id));
  return [...serverLedger, ...pending.filter((e) => !known.has(e.id))];
}

function initialState() {
  let lang = 'hi';
  try {
    lang = localStorage.getItem(LANG_KEY) || 'hi';
  } catch {
    /* ignore */
  }
  if (DEMO) {
    const demo = demoBoot();
    return { ...pickSetup(demo), ledger: demo.ledger, lang, sync: { status: 'live', pending: 0, refused: [] } };
  }
  const pending = outbox.load();
  // Last known data if we have it; otherwise the same demo seed the server uses (offline first run).
  const base = cache.load() ?? seedState({ id: 'local', label: 'offline seed' });
  return {
    ...pickSetup(base),
    ledger: mergeLedger(base.ledger ?? [], pending),
    lang,
    sync: { status: 'connecting', pending: pending.length, refused: [] },
  };
}

const move = (list, index, dir) => {
  const to = index + dir;
  if (index < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
};
const mapProduct = (state, id, fn) => ({ ...state, products: state.products.map((p) => (p.id === id ? fn(p) : p)) });

function reducer(state, a) {
  switch (a.type) {
    case 'SET_LANG':
      return { ...state, lang: a.lang };

    // ---- sync ----
    case 'SERVER_STATE':
      return {
        ...state,
        ...(a.keepSetup ? {} : pickSetup(a.data)),
        ledger: mergeLedger(a.data.ledger, a.pending),
      };
    case 'REMOTE_EVENT': {
      // Upsert: our own entry comes back with the server's authoritative version.
      const i = state.ledger.findIndex((e) => e.id === a.event.id);
      if (i < 0) return { ...state, ledger: [...state.ledger, a.event] };
      const ledger = [...state.ledger];
      ledger[i] = a.event;
      return { ...state, ledger };
    }
    case 'REMOTE_SETUP':
      return { ...state, ...pickSetup({ ...state, ...a.setup }) };
    case 'APPEND':
      return { ...state, ledger: [...state.ledger, ...a.events] };
    case 'DROP_EVENT': // the server refused it, so it never entered the shared ledger
      return { ...state, ledger: state.ledger.filter((e) => e.id !== a.id) };
    case 'SYNC':
      return { ...state, sync: { ...state.sync, ...a.patch } };
    case 'REFUSED':
      return { ...state, sync: { ...state.sync, refused: [...state.sync.refused, a.item] } };
    case 'CLEAR_REFUSED':
      return { ...state, sync: { ...state.sync, refused: [] } };

    // ---- setup: business ----
    case 'SET_BUSINESS':
      return { ...state, business: { ...state.business, ...a.patch } };

    // ---- setup: products & their stages ----
    case 'PRODUCT_ADD':
      return { ...state, products: [...state.products, a.product] };
    case 'PRODUCT_UPDATE':
      return mapProduct(state, a.id, (p) => ({ ...p, ...a.patch }));
    case 'PRODUCT_REMOVE':
      return { ...state, products: state.products.filter((p) => p.id !== a.id) };
    case 'STAGE_ADD':
      return mapProduct(state, a.productId, (p) => ({ ...p, stages: [...p.stages, a.stage] }));
    case 'STAGE_UPDATE':
      return mapProduct(state, a.productId, (p) => ({
        ...p,
        stages: p.stages.map((s) => (s.id === a.stageId ? { ...s, ...a.patch } : s)),
      }));
    case 'STAGE_MOVE':
      return mapProduct(state, a.productId, (p) => ({
        ...p,
        stages: move(p.stages, p.stages.findIndex((s) => s.id === a.stageId), a.dir),
      }));
    case 'STAGE_REMOVE':
      return mapProduct(state, a.productId, (p) => ({ ...p, stages: p.stages.filter((s) => s.id !== a.stageId) }));

    // ---- setup: workers (an ID can't change once it has ledger entries — enforced in setup) ----
    case 'WORKER_ADD':
      return { ...state, workers: [...state.workers, a.worker] };
    case 'WORKER_UPDATE':
      return { ...state, workers: state.workers.map((w) => (w.id === a.id ? { ...w, ...a.patch } : w)) };
    case 'WORKER_REMOVE':
      return { ...state, workers: state.workers.filter((w) => w.id !== a.id) };

    // ---- owner sheets: sales / purchases ----
    case 'ROW_ADD':
      return { ...state, [a.sheet]: [...state[a.sheet], a.row] };
    case 'ROW_UPDATE':
      return { ...state, [a.sheet]: state[a.sheet].map((r) => (r.id === a.id ? { ...r, ...a.patch } : r)) };
    case 'ROW_REMOVE':
      return { ...state, [a.sheet]: state[a.sheet].filter((r) => r.id !== a.id) };

    default:
      return state;
  }
}

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);

  // Latest state for long-running callers (the voice loop) and the sync engine.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const pendingRef = useRef(DEMO ? [] : outbox.load()); // confirmed entries not yet accepted by the server
  const setupDirty = useRef(false); // local setup edits not yet saved
  const setupBase = useRef(null); // the setup as last received from the server (what our edits are diffed against)
  const setupEdits = useRef(0); // bumps on every local setup edit
  const flushing = useRef(false);
  const setSync = useCallback((patch) => dispatch({ type: 'SYNC', patch }), []);

  // ---------- server sync ----------
  const refresh = useCallback(async () => {
    const data = await api.state(); // throws when unreachable
    if (!setupDirty.current) setupBase.current = pickSetup(data);
    dispatch({ type: 'SERVER_STATE', data, pending: pendingRef.current, keepSetup: setupDirty.current });
    setSync({ status: 'live' });
  }, [setSync]);

  /** Send queued entries (in order) and any unsaved setup. Stops at the first network failure. */
  const flush = useCallback(async () => {
    if (DEMO || flushing.current) return; // demo mode never talks to the server
    flushing.current = true;
    try {
      while (pendingRef.current.length) {
        const event = pendingRef.current[0];
        let r;
        try {
          r = await api.event(event);
        } catch {
          setSync({ status: 'offline' });
          return; // keep it queued
        }
        if (r.status >= 500) {
          setSync({ status: 'offline' });
          return;
        }
        pendingRef.current = pendingRef.current.slice(1);
        outbox.save(pendingRef.current);
        if (r.ok) dispatch({ type: 'REMOTE_EVENT', event: r.event });
        else {
          // Well-formed but refused (e.g. another device used those pieces first) — tell the user.
          dispatch({ type: 'DROP_EVENT', id: event.id });
          dispatch({ type: 'REFUSED', item: { id: event.id, code: r.code ?? r.error, raw: event.raw } });
        }
      }
      if (setupDirty.current) {
        try {
          const sent = pickSetup(stateRef.current);
          const edits = setupEdits.current;
          const base = setupBase.current;
          const patch = base ? diffSetup(base, sent) : null;
          let r = patch ? (isEmptyPatch(patch) ? { ok: true } : await api.setup({ _patch: patch })) : await api.setup(sent);
          // An older server that doesn't know patches: send the whole setup, as before.
          if (patch && !r.ok && r.status === 400 && /unknown setup keys/.test(r.error ?? '')) r = await api.setup(sent);
          if (r.ok) {
            if (setupEdits.current === edits) {
              // Nothing new typed meanwhile: take the server's merged setup (it has other phones' rows too).
              setupDirty.current = false;
              const merged = r.setup ? pickSetup(r.setup) : sent;
              setupBase.current = merged;
              if (r.setup) dispatch({ type: 'REMOTE_SETUP', setup: merged });
            } else setupBase.current = sent; // more edits are waiting; they go next, diffed against what was just saved
          }
        } catch {
          setSync({ status: 'offline' });
          return;
        }
      }
    } finally {
      flushing.current = false;
      setSync({ pending: pendingRef.current.length });
    }
  }, [setSync]);

  useEffect(() => {
    if (DEMO) return demoSubscribe((data) => dispatch({ type: 'SERVER_STATE', data, pending: [], keepSetup: false }));
    let streamOpen = false;
    const sync = async () => {
      try {
        await refresh();
        await flush();
      } catch {
        setSync({ status: 'offline' });
      }
    };
    const close = openStream({
      onOpen: () => {
        streamOpen = true;
        sync(); // (re)connected: catch up on anything missed, then send our queue
      },
      onEvent: (event) => {
        if (event) dispatch({ type: 'REMOTE_EVENT', event });
      },
      onSetup: (setup) => {
        if (setupDirty.current) return;
        setupBase.current = pickSetup({ ...setupBase.current, ...setup });
        dispatch({ type: 'REMOTE_SETUP', setup });
      },
      onReset: () => sync(),
      onError: () => {
        streamOpen = false;
        setSync({ status: 'offline' });
      },
    });
    sync();
    // Fallback: poll every 2 s whenever the live stream isn't connected.
    const timer = setInterval(() => !streamOpen && sync(), 2000);
    return () => {
      close?.();
      clearInterval(timer);
    };
  }, [refresh, flush, setSync]);

  // Keep a local copy so the app opens offline; remember the language per device.
  useEffect(() => (DEMO ? demoPersist(pickShared(state)) : cache.save(pickShared(state))), [state.ledger, state.business, state.products, state.workers, state.sales, state.purchases, state.orders, state.purchaseOrders]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      localStorage.setItem(LANG_KEY, state.lang);
    } catch {
      /* ignore */
    }
  }, [state.lang]);

  // ---------- writes ----------
  /** Confirmed ledger entries: show at once, queue durably, then send. */
  const appendEvents = useCallback(
    (events) => {
      const device = getDevice();
      const stamped = events.map((e) => stampEvent(stateRef.current, e, device));
      if (DEMO) {
        // Same rules the server runs, applied here; nothing leaves this browser.
        const { accepted, refused } = demoAccept(stateRef.current, stamped);
        stateRef.current = { ...stateRef.current, ledger: [...stateRef.current.ledger, ...accepted] };
        dispatch({ type: 'APPEND', events: accepted });
        refused.forEach((item) => dispatch({ type: 'REFUSED', item }));
        return accepted;
      }
      stateRef.current = { ...stateRef.current, ledger: [...stateRef.current.ledger, ...stamped] };
      dispatch({ type: 'APPEND', events: stamped });
      pendingRef.current = [...pendingRef.current, ...stamped];
      outbox.save(pendingRef.current);
      setSync({ pending: pendingRef.current.length });
      flush();
      return stamped;
    },
    [flush, setSync],
  );
  const appendEvent = useCallback((e) => appendEvents([e])[0], [appendEvents]);

  const actions = useMemo(() => {
    let timer = null;
    // Setup edits apply locally at once and are saved to the server shortly after (debounced).
    const local = (action) => {
      setupDirty.current = true;
      setupEdits.current += 1;
      dispatch(action);
      clearTimeout(timer);
      timer = setTimeout(() => flush(), 500);
    };
    return {
      setLang: (lang) => dispatch({ type: 'SET_LANG', lang }),
      setBusiness: (patch) => local({ type: 'SET_BUSINESS', patch }),

      addProduct: (product) =>
        local({
          type: 'PRODUCT_ADD',
          product: { id: uid('p'), name: { hi: '', en: '' }, keywords: [], targetQty: 0, stages: [], ...product },
        }),
      updateProduct: (id, patch) => local({ type: 'PRODUCT_UPDATE', id, patch }),
      removeProduct: (id) => local({ type: 'PRODUCT_REMOVE', id }),

      addStage: (productId, stage) =>
        local({ type: 'STAGE_ADD', productId, stage: { id: uid('s'), name: { hi: '', en: '' }, keywords: [], rate: '', ...stage } }),
      updateStage: (productId, stageId, patch) => local({ type: 'STAGE_UPDATE', productId, stageId, patch }),
      moveStage: (productId, stageId, dir) => local({ type: 'STAGE_MOVE', productId, stageId, dir }),
      removeStage: (productId, stageId) => local({ type: 'STAGE_REMOVE', productId, stageId }),

      addWorker: (worker) => local({ type: 'WORKER_ADD', worker }),
      updateWorker: (id, patch) => local({ type: 'WORKER_UPDATE', id, patch }),
      removeWorker: (id) => local({ type: 'WORKER_REMOVE', id }),

      addRow: (sheet, row) => local({ type: 'ROW_ADD', sheet, row: { id: uid('row'), ...row } }),
      updateRow: (sheet, id, patch) => local({ type: 'ROW_UPDATE', sheet, id, patch }),
      removeRow: (sheet, id) => local({ type: 'ROW_REMOVE', sheet, id }),

      clearRefused: () => dispatch({ type: 'CLEAR_REFUSED' }),

      /** A worker phone that just signed up: show its new worker row at once (the server already has it). */
      adoptWorker: (worker) => {
        const put = (list) => [...(list ?? []).filter((w) => w.id !== worker.id), worker];
        if (setupBase.current) setupBase.current = { ...setupBase.current, workers: put(setupBase.current.workers) };
        stateRef.current = { ...stateRef.current, workers: put(stateRef.current.workers) };
        dispatch({ type: 'REMOTE_SETUP', setup: { workers: put(stateRef.current.workers) } });
      },

      /** Demo only: the server archives the current data and reseeds; every device reloads. */
      resetDemo: async ({ big = false } = {}) => {
        if (DEMO) {
          dispatch({ type: 'SERVER_STATE', data: demoReset(), pending: [], keepSetup: false });
          return;
        }
        pendingRef.current = [];
        outbox.save([]);
        setupDirty.current = false;
        setupBase.current = null;
        try {
          await api.resetDemo({ big });
          await refresh();
        } catch {
          setSync({ status: 'offline' });
        }
      },
    };
  }, [flush, refresh, setSync]);

  // The owner says "yes, my worker": mark them approved, and append the one ledger event that
  // makes the entries held for them count (see workerJoin.js). "No" keeps their entries held.
  const approveWorker = useCallback(
    (id, patch = {}) => {
      actions.updateWorker(id, { status: 'approved', ...patch });
      appendEvent({ type: 'worker-approve', workerId: 0, payee: id, raw: '[owner approved worker]' });
    },
    [actions, appendEvent],
  );
  const rejectWorker = useCallback((id) => actions.updateWorker(id, { status: 'rejected' }), [actions]);

  const value = useMemo(
    () => ({ state, t: STRINGS[state.lang], appendEvent, appendEvents, getLatest: () => stateRef.current, ...actions, approveWorker, rejectWorker }),
    [state, actions, appendEvent, appendEvents, approveWorker, rejectWorker],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside <StoreProvider>');
  return ctx;
}
