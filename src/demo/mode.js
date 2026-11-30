// DEMO MODE switch. Demo mode runs the whole app on a big seeded factory that lives ONLY in this
// browser (localStorage key below) — it never reads from or writes to the shared server, so real
// data is never touched.
//   Turn on:  open /demo, or any page with ?demo=1
//   Turn off: ?demo=0, or the "Exit demo" button in the demo bar
const FLAG_KEY = 'kaamtrack:demo';
export const DEMO_STATE_KEY = 'kaamtrack:demo:state:v1';

function detect() {
  if (typeof window === 'undefined') return false;
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.has('demo')) {
      const on = q.get('demo') !== '0';
      if (on) localStorage.setItem(FLAG_KEY, '1');
      else {
        localStorage.removeItem(FLAG_KEY);
        if (localStorage.getItem('kaamtrack:demo:pinAuto')) {
          localStorage.removeItem('kaamtrack:ownerPin'); // the PIN demo mode filled in, not the owner's
          localStorage.removeItem('kaamtrack:demo:pinAuto');
        }
      }
      return on;
    }
    if (window.location.pathname.startsWith('/demo')) {
      localStorage.setItem(FLAG_KEY, '1');
      return true;
    }
    return localStorage.getItem(FLAG_KEY) === '1';
  } catch {
    return window.location.pathname.startsWith('/demo') || /[?&]demo=1/.test(window.location.search);
  }
}

/** Decided once, before the store starts. */
export const DEMO = detect();

// Owner pages ask for a PIN once per device (default 1234). In demo mode, open them without the
// prompt — only if no PIN is saved yet, and the auto-filled one is removed again on exit.
const PIN_KEY = 'kaamtrack:ownerPin';
const PIN_AUTO = 'kaamtrack:demo:pinAuto';
if (DEMO) {
  try {
    if (!localStorage.getItem(PIN_KEY)) {
      localStorage.setItem(PIN_KEY, '1234');
      localStorage.setItem(PIN_AUTO, '1');
    }
  } catch {
    /* ignore */
  }
}

export const demoStorage = {
  load() {
    try {
      const raw = localStorage.getItem(DEMO_STATE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  save(data) {
    try {
      localStorage.setItem(DEMO_STATE_KEY, JSON.stringify(data));
    } catch {
      /* storage full — the demo still works in memory */
    }
  },
  clear() {
    try {
      localStorage.removeItem(DEMO_STATE_KEY);
    } catch {
      /* ignore */
    }
  },
};

/** Leave demo mode and go back to the real (server) data. */
export function exitDemo() {
  try {
    localStorage.removeItem(FLAG_KEY);
    if (localStorage.getItem(PIN_AUTO)) {
      localStorage.removeItem(PIN_KEY);
      localStorage.removeItem(PIN_AUTO);
    }
  } catch {
    /* ignore */
  }
  window.location.href = '/?demo=0';
}
