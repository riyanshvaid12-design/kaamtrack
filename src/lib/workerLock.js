// "This phone belongs to …": once a worker picks their name, the phone is locked to them
// (saved in this browser) until they log out. Every visit then opens straight to their screen.
// Pure + safe outside the browser (tests run in Node).
const KEY = 'kaamtrack:worker';
export const WORKER_LOCK_CHANGED = 'kt-worker-lock';

export function lockedWorker() {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v);
  } catch {
    return null;
  }
}

export function setLockedWorker(id) {
  try {
    if (id == null) globalThis.localStorage?.removeItem(KEY);
    else globalThis.localStorage?.setItem(KEY, String(id));
  } catch {
    /* storage blocked — the worker just picks again next time */
  }
  try {
    globalThis.dispatchEvent?.(new Event(WORKER_LOCK_CHANGED));
  } catch {
    /* no window */
  }
}

/** A phone/tablet or the installed app (not a desktop browser). */
export function onPhone() {
  try {
    const mm = globalThis.matchMedia;
    return Boolean(mm && (mm('(pointer: coarse)').matches || mm('(display-mode: standalone)').matches));
  } catch {
    return false;
  }
}

// The token the server gave this phone when the worker signed up (proves it for Store purchases).
const TOKEN_KEY = 'kaamtrack:workerToken';
export const workerToken = {
  get: () => {
    try {
      return globalThis.localStorage?.getItem(TOKEN_KEY) ?? null;
    } catch {
      return null;
    }
  },
  set: (token) => {
    try {
      if (token) globalThis.localStorage?.setItem(TOKEN_KEY, token);
      else globalThis.localStorage?.removeItem(TOKEN_KEY);
    } catch {
      /* ignore */
    }
  },
};
