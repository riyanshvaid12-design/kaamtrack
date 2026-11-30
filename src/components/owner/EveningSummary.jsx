// The evening summary, built by the app itself at the owner's time (default 7 PM, set on the
// dashboard's summary card or in Business setup). Once a day, when that time has come and an owner
// page is open (or opens later that evening):
//   • a phone/browser notification (if the owner allowed notifications) — tapping it opens the app;
//   • always, a banner on the owner pages with "Telegram पर भेजें" (to the owner's connected chat;
//     the server also sends it there by itself at the summary time) and "सुनिए".
// Nothing is written to the ledger or setup here.
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { eveningSummary, summaryDue, timeLabel } from '../../lib/eveningSummary.js';
import { api } from '../../lib/sync.js';
import { summaryTime } from '../../lib/voiceTask.js';
import { toSpeech } from '../../lib/ownerAssistant.js';
import { LOCALES, speak, stopAll } from '../../lib/voice.js';
import { IconAlert, IconX } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

export const EVENING_COPY = {
  hi: {
    title: 'शाम का सारांश तैयार है',
    listen: 'सुनिए',
    stop: 'रोकें',
    telegram: 'Telegram पर भेजें',
    telegramBusy: 'भेज रहे हैं…',
    telegramSent: '✓ Telegram पर भेज दिया',
    telegramNotConnected: 'Telegram जुड़ा नहीं है — डेटा और PIN में जोड़िए।',
    telegramError: 'नहीं भेज सके, फिर कोशिश कीजिए।',
    close: 'बंद करें',
    notifyOn: 'फ़ोन पर सूचना चालू करें',
    notifyOnHint: 'हर शाम सारांश की सूचना आएगी (ऐप खुला या फ़ोन की होम-स्क्रीन पर लगा हो)।',
    notifyBlocked: 'सूचना बंद है — ब्राउज़र की सेटिंग में इस साइट के लिए Notifications चालू कीजिए।',
    at: (t) => `रोज़ ${t} बजे`,
    change: 'समय',
  },
  en: {
    title: 'Evening summary is ready',
    listen: 'Listen',
    stop: 'Stop',
    telegram: 'Send to Telegram',
    telegramBusy: 'Sending…',
    telegramSent: '✓ Sent to Telegram',
    telegramNotConnected: 'Telegram is not connected — connect it in Data & PIN.',
    telegramError: 'Could not send, try again.',
    close: 'Close',
    notifyOn: 'Turn on phone notifications',
    notifyOnHint: 'You will get the summary every evening (with the app open or added to the home screen).',
    notifyBlocked: 'Notifications are blocked — allow Notifications for this site in the browser settings.',
    at: (t) => `Daily at ${t}`,
    change: 'Time',
  },
};

const SHOWN_KEY = 'kaamtrack:evening-shown'; // the day the notification/banner last came up
const CLOSED_KEY = 'kaamtrack:evening-closed'; // the day the owner closed the banner
const read = (k) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
};
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

export const notifySupported = () => typeof window !== 'undefined' && 'Notification' in window;

/** Show a system notification (through the service worker when there is one, so a tap opens the app). */
async function notify(title, body) {
  if (!notifySupported() || Notification.permission !== 'granted') return false;
  const opts = { body, tag: 'kt-evening', icon: '/icon-192.png', badge: '/icon-192.png', data: { url: '/owner?evening=1' } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg?.showNotification) {
      await reg.showNotification(title, opts);
      return true;
    }
  } catch {
    /* fall through to a page notification */
  }
  try {
    const n = new Notification(title, opts);
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

/** Ask for notification permission (must come from a tap). Returns the new permission. */
export async function askNotify() {
  if (!notifySupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** "सुनिए" for any text: one speaker at a time; stops when the component goes away. */
export function useSpeaker(lang) {
  const [speaking, setSpeakingState] = useState(false);
  const ref = useRef(false);
  const set = (v) => {
    ref.current = v;
    setSpeakingState(v);
  };
  useEffect(() => () => ref.current && stopAll(), []);
  const toggle = async (text) => {
    if (ref.current) {
      stopAll();
      set(false);
      return;
    }
    set(true);
    try {
      await speak(toSpeech(text, lang), LOCALES[lang]);
    } finally {
      set(false);
    }
  };
  return { speaking, toggle };
}

/** On every owner page: fires the day's evening notification once, and shows the banner. */
export default function EveningSummary() {
  const { state } = useStore();
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const C = EVENING_COPY[lang];
  const { search } = useLocation();
  const [due, setDue] = useState(() => summaryDue(state.business));
  const [closed, setClosed] = useState(() => read(CLOSED_KEY) === today());
  const { speaking, toggle } = useSpeaker(lang);
  const stateRef = useRef(state);
  stateRef.current = state;
  const opened = /[?&]evening=1/.test(search); // came from tapping the notification

  // Check the clock every 30 s (the time may also change in setup meanwhile).
  useEffect(() => {
    const tick = () => {
      const st = stateRef.current;
      const isDue = summaryDue(st.business);
      setDue(isDue);
      if (!isDue) {
        if (read(CLOSED_KEY) !== today()) setClosed(false);
        return;
      }
      if (read(SHOWN_KEY) === today()) return;
      write(SHOWN_KEY, today());
      const l = st.lang === 'en' ? 'en' : 'hi';
      const s = eveningSummary(st, l);
      notify(s.title, s.lines.map((x) => x.text).join(' ')).catch(() => {});
    };
    tick();
    const t = setInterval(tick, 30000);
    return () => clearInterval(t);
  }, [state.business?.summaryTime]);

  useEffect(() => {
    if (opened) setClosed(false);
  }, [opened]);

  if ((!due && !opened) || (closed && !opened)) return null;
  const s = eveningSummary(state, lang);

  const close = () => {
    write(CLOSED_KEY, today());
    setClosed(true);
    stopAll();
  };

  return (
    <section className={`${ui.card} mb-5 overflow-hidden border-kesar-300`} aria-live="polite">
      <header className="flex flex-wrap items-center gap-2 border-b border-kesar-200 bg-gradient-to-r from-kesar-50 to-white px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold text-slate-900">{C.title}</h2>
          <p className="text-xs text-slate-500">{s.title}</p>
        </div>
        <button type="button" onClick={close} aria-label={C.close} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100">
          <IconX className="size-4" />
        </button>
      </header>
      <ul className="space-y-1 px-4 py-3 text-[14px] leading-relaxed">
        {s.lines.map((l) => (
          <li key={l.key} className={`flex gap-2 ${l.tone === 'warn' ? 'font-medium text-amber-950' : 'text-slate-700'}`}>
            {l.tone === 'warn' ? <IconAlert className="mt-1 size-4 shrink-0 text-amber-500" /> : <span className="mt-0.5 text-slate-400">•</span>}
            <span>{l.text}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 py-3">
        <TelegramButton lang={lang} />
        <button type="button" onClick={() => toggle(s.speech)} className={`${ui.btnSecondary} h-10 px-4 text-sm`}>
          {speaking ? C.stop : C.listen}
        </button>
        <NotifyButton lang={lang} />
      </div>
    </section>
  );
}

/**
 * "Telegram पर भेजें": the summary goes to the owner's connected Telegram chat right now (it also
 * goes there by itself at the summary time). Not connected → says where to connect.
 */
export function TelegramButton({ lang, className = '' }) {
  const C = EVENING_COPY[lang];
  const [state, setState] = useState('idle'); // idle | busy | sent | not-connected | error
  const send = async () => {
    setState('busy');
    try {
      const r = await api.telegramBriefing(lang);
      setState(r.ok ? 'sent' : r.code === 'not-connected' || r.code === 'no-token' ? 'not-connected' : 'error');
    } catch {
      setState('error');
    }
  };
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${className}`}>
      <button type="button" disabled={state === 'busy'} onClick={send} className={`${ui.btnPrimary} h-10 px-4 text-sm`}>
        ✈️ {state === 'busy' ? C.telegramBusy : C.telegram}
      </button>
      {state === 'sent' && <span className="text-xs font-medium text-emerald-700">{C.telegramSent}</span>}
      {state === 'not-connected' && <span className="text-xs text-amber-800">{C.telegramNotConnected}</span>}
      {state === 'error' && <span className="text-xs text-red-700">{C.telegramError}</span>}
    </span>
  );
}

/** "फ़ोन पर सूचना चालू करें" — only while the browser can show notifications and hasn't been asked. */
export function NotifyButton({ lang, quiet = false }) {
  const C = EVENING_COPY[lang];
  const [perm, setPerm] = useState(() => (notifySupported() ? Notification.permission : 'unsupported'));
  if (perm === 'granted' || perm === 'unsupported') return null;
  if (perm === 'denied') return quiet ? null : <p className="text-xs text-slate-500">{C.notifyBlocked}</p>;
  return (
    <button type="button" title={C.notifyOnHint} onClick={async () => setPerm(await askNotify())} className={`${ui.btnSecondary} h-10 px-4 text-sm`}>
      🔔 {C.notifyOn}
    </button>
  );
}

/** The owner's summary time, editable in place: "रोज़ शाम 7:00 बजे [19:00]". */
export function SummaryTimeField() {
  const { state, setBusiness } = useStore();
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const C = EVENING_COPY[lang];
  const t = summaryTime(state.business);
  return (
    <label className="inline-flex items-center gap-2 text-xs text-slate-600">
      <span>{C.at(timeLabel(t, lang))}</span>
      <input
        type="time"
        aria-label={C.change}
        value={t}
        onChange={(e) => /^\d{2}:\d{2}$/.test(e.target.value) && setBusiness({ summaryTime: e.target.value })}
        className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs tabular-nums"
      />
    </label>
  );
}
