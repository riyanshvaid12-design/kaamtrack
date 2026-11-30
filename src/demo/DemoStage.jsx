// /demo — the self-running voice demo for the video.
// Left: the phone (a worker signed in on their own phone, later the owner). Right: the owner's
// live dashboard, fed by the same store. Bottom: big bilingual captions + controls.
// Keys: Space = pause/play · → = next scene · ← = previous scene · R = restart · M = mute
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../lib/store.jsx';
import { localName } from '../lib/i18n.js';
import { effectiveEvents } from '../lib/validate.js';
import { briefing, orderStatuses } from '../lib/business.js';
import DashboardPage from '../screens/owner/DashboardPage.jsx';
import { SCENES, ownerAnswer, understandSale, understandWork } from './script.js';
import { estimateMs, hasHindiVoice, speakLine, stopSpeech, waitMs } from './speech.js';
import { exitDemo } from './mode.js';

class Cancelled extends Error {}
const n = new Intl.NumberFormat('en-IN');
const isHindi = (s) => /[ऀ-ॿ]/.test(s);
const pad = (x) => String(x).padStart(2, '0');
const hhmm = (ts) => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const STYLE = `
@keyframes kt-flash { 0% { background: #ffeccb; box-shadow: 0 0 0 3px #ffbb57; } 70% { background: #fff8ec; } 100% { background: transparent; box-shadow: none; } }
@keyframes kt-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes kt-ring { 0% { box-shadow: 0 0 0 0 rgba(23,156,139,.55); } 100% { box-shadow: 0 0 0 18px rgba(23,156,139,0); } }
.kt-flash { animation: kt-flash 4s ease-out; }
.kt-rise { animation: kt-rise .35s ease-out both; }
.kt-ring { animation: kt-ring 1.1s ease-out infinite; }
`;

export default function DemoStage() {
  const store = useStore();
  const { state, getLatest, appendEvents, resetDemo } = store;

  const [started, setStarted] = useState(false);
  const [scene, setScene] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [finished, setFinished] = useState(false);
  const [phone, setPhone] = useState({ role: 'worker', workerId: 7 });
  const [msgs, setMsgs] = useState([]);
  const [mic, setMic] = useState('idle'); // idle | listening | speaking
  const [caption, setCaption] = useState(null); // { who, main, sub }
  const [note, setNote] = useState(null); // { hi, en }
  const [card, setCard] = useState(null); // { title, sub, lines }
  const [flash, setFlash] = useState([]); // ledger ids just saved
  const [focus, setFocus] = useState(null); // 'order'

  const tokenRef = useRef(0);
  const pausedRef = useRef(false);
  const mutedRef = useRef(false);
  const phoneRef = useRef(phone);
  pausedRef.current = paused;
  mutedRef.current = muted;

  // ---------------- the director: helpers each scene uses ----------------
  const makeHelpers = useCallback(
    (token) => {
      const cancelled = () => token !== tokenRef.current;
      const guard = () => {
        if (cancelled()) throw new Cancelled();
      };
      const opts = { isCancelled: cancelled, isPaused: () => pausedRef.current };
      const wait = async (ms) => {
        guard();
        await waitMs(ms, opts);
        guard();
      };
      const add = (m) => setMsgs((list) => [...list, { id: `${Date.now()}-${Math.random()}`, ...m }]);
      const patchLast = (patch) => setMsgs((list) => list.map((m, i) => (i === list.length - 1 ? { ...m, ...patch } : m)));
      const nameOf = (id) => {
        const w = getLatest().workers.find((x) => x.id === id);
        return w ? `${localName(w, 'hi')} · ${w.name.en}` : '';
      };
      const speaker = () => (phoneRef.current.role === 'owner' ? 'मालिक · Owner' : nameOf(phoneRef.current.workerId));

      return {
        state: () => getLatest(),
        wait,
        card: async (title, sub, lines = []) => {
          guard();
          setCard({ title, sub, lines });
          setCaption(null);
          await wait(6500);
          setCard(null);
        },
        phone: async (role, workerId) => {
          guard();
          const next = { role, workerId };
          phoneRef.current = next;
          setPhone(next);
          await wait(500);
        },
        note: async (hi, en) => {
          guard();
          setNote({ hi, en });
          await wait(2600);
        },
        app: async (line, tone) => {
          guard();
          const lang = line.lang ?? 'hi';
          const text = line[lang];
          const sub = line[lang === 'hi' ? 'en' : 'hi'];
          add({ who: 'app', text, sub, tone });
          setCaption({ who: 'KaamTrack', main: text, sub });
          setMic('speaking');
          await speakLine(line.speech ?? text, { locale: lang === 'hi' ? 'hi-IN' : 'en-IN', who: 'app', muted: mutedRef.current, ...opts });
          setMic('idle');
          await wait(350);
        },
        user: async (text, sub, lang = isHindi(text) ? 'hi' : 'en') => {
          guard();
          setMic('listening');
          add({ who: 'user', text: '', full: text, sub, live: true });
          setCaption({ who: speaker(), main: text, sub });
          await wait(450);
          // Words appear as they are "heard", while the voice says them.
          const words = text.split(' ');
          const total = estimateMs(text) * 0.9;
          const typing = (async () => {
            for (let i = 1; i <= words.length; i++) {
              patchLast({ text: words.slice(0, i).join(' ') });
              await wait(total / words.length);
            }
          })();
          await Promise.all([typing, speakLine(text, { locale: lang === 'hi' ? 'hi-IN' : 'en-IN', who: 'person', muted: mutedRef.current, ...opts })]);
          patchLast({ text, live: false });
          setMic('idle');
          await wait(300);
        },
        work: async (text) => {
          guard();
          const r = understandWork(text, getLatest(), phoneRef.current.workerId);
          add({ who: 'card', fields: r.fields ?? [], ok: r.ok, kind: 'work' });
          await wait(900);
          return r;
        },
        sale: async (text) => {
          guard();
          const r = understandSale(text, getLatest(), phoneRef.current.workerId);
          add({ who: 'card', fields: r.fields ?? [], ok: r.ok, kind: 'sale' });
          await wait(900);
          return r;
        },
        save: async (entry) => {
          guard();
          const accepted = appendEvents([entry]) ?? [];
          setFlash(accepted.map((e) => e.id));
          add({ who: 'saved', ok: accepted.length > 0 });
          await wait(700);
        },
        ask: async (question, translation, focusOn = null) => {
          guard();
          const lang = isHindi(question) ? 'hi' : 'en';
          await (async () => {
            setMic('listening');
            add({ who: 'user', text: '', full: question, sub: translation, live: true });
            setCaption({ who: 'मालिक · Owner', main: question, sub: translation });
            await wait(400);
            const words = question.split(' ');
            const total = estimateMs(question) * 0.9;
            const typing = (async () => {
              for (let i = 1; i <= words.length; i++) {
                patchLast({ text: words.slice(0, i).join(' ') });
                await wait(total / words.length);
              }
            })();
            await Promise.all([typing, speakLine(question, { locale: lang === 'hi' ? 'hi-IN' : 'en-IN', who: 'person', muted: mutedRef.current, ...opts })]);
            patchLast({ text: question, live: false });
            setMic('idle');
          })();
          if (focusOn) setFocus(focusOn);
          await wait(500);
          const a = ownerAnswer(question, translation, getLatest());
          const other = a.lang === 'hi' ? 'en' : 'hi';
          const line = { lang: a.lang, [a.lang]: a.text, [other]: a.translation, speech: a.speech };
          guard();
          add({ who: 'app', text: a.text, sub: a.translation });
          setCaption({ who: 'KaamTrack', main: a.text, sub: a.translation });
          setMic('speaking');
          await speakLine(line.speech, { locale: a.lang === 'hi' ? 'hi-IN' : 'en-IN', who: 'app', muted: mutedRef.current, ...opts });
          setMic('idle');
          await wait(900);
        },
      };
    },
    [appendEvents, getLatest],
  );

  const runFrom = useCallback(
    async (start) => {
      const token = ++tokenRef.current;
      stopSpeech();
      setFinished(false);
      setPaused(false);
      for (let k = start; k < SCENES.length; k++) {
        if (token !== tokenRef.current) return;
        setScene(k);
        setMsgs([]);
        setNote(null);
        setFocus(null);
        setCaption(null);
        setMic('idle');
        try {
          await SCENES[k].run(makeHelpers(token));
          await waitMs(1100, { isCancelled: () => token !== tokenRef.current, isPaused: () => pausedRef.current });
        } catch (e) {
          if (e instanceof Cancelled) return;
          console.error('[demo]', e);
        }
      }
      if (token === tokenRef.current) setFinished(true);
    },
    [makeHelpers],
  );

  const restart = useCallback(async () => {
    tokenRef.current += 1;
    stopSpeech();
    await resetDemo(); // every take starts from the same fresh factory
    setStarted(true);
    setTimeout(() => runFrom(0), 300);
  }, [resetDemo, runFrom]);
  const go = useCallback((k) => runFrom(Math.max(0, Math.min(SCENES.length - 1, k))), [runFrom]);

  // Keyboard control (for recording).
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input, textarea')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!started) restart();
        else setPaused((p) => !p);
      } else if (e.key === 'ArrowRight') go(scene + 1);
      else if (e.key === 'ArrowLeft') go(scene - 1);
      else if (e.key === 'r' || e.key === 'R') restart();
      else if (e.key === 'm' || e.key === 'M') setMuted((m) => !m);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [started, scene, go, restart]);
  useEffect(
    () => () => {
      tokenRef.current += 1;
      stopSpeech();
    },
    [],
  );

  const current = SCENES[scene];
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-slate-100 text-slate-900">
      <style>{STYLE}</style>

      {/* Top bar */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4">
        <span className="grid size-7 place-items-center rounded-md bg-gradient-to-br from-neel-700 to-neel-900 text-sm font-bold text-kesar-300">क</span>
        <span className="font-semibold">कामट्रैक · KaamTrack</span>
        <span className="rounded-full bg-kesar-100 px-2.5 py-0.5 text-xs font-semibold text-kesar-800">डेमो · Voice demo</span>
        <div className="ml-4 hidden items-center gap-1 md:flex">
          {SCENES.map((s, i) => (
            <button
              key={s.id}
              type="button"
              title={`${s.title.hi} · ${s.title.en}`}
              onClick={() => (started ? go(i) : null)}
              className={`h-1.5 rounded-full transition-all ${i === scene ? 'w-8 bg-neel-600' : i < scene ? 'w-4 bg-neel-300' : 'w-4 bg-slate-200'}`}
            />
          ))}
        </div>
        <span className="ml-2 hidden truncate text-sm text-slate-500 lg:inline">
          {current.title.hi} · {current.title.en}
        </span>
        <div className="ml-auto flex items-center gap-2 text-sm">
          <Link to="/owner" className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100">
            मालिक ऐप · Owner app
          </Link>
          <Link to="/worker" className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100">
            कारीगर ऐप · Worker app
          </Link>
          <button type="button" onClick={exitDemo} className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-50">
            डेमो बंद · Exit demo
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-5 p-4 lg:p-5">
        {/* Phone */}
        <div className="flex w-[380px] shrink-0 flex-col items-center gap-3">
          <Phone phone={phone} workers={state.workers} business={state.business} msgs={msgs} mic={mic} />
        </div>

        {/* Owner live */}
        <div className="min-w-0 flex-1 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <OwnerLive state={state} flash={flash} focus={focus} />
        </div>
      </div>

      {/* Captions + controls */}
      <footer className="shrink-0 border-t border-slate-200 bg-slate-950 px-5 py-3 text-white">
        {note && (
          <p key={note.en} className="kt-rise mb-2 flex items-start gap-2 text-[15px] text-kesar-200">
            <span aria-hidden>💡</span>
            <span>
              {note.hi} <span className="text-kesar-100/70">· {note.en}</span>
            </span>
          </p>
        )}
        <div className="flex items-end gap-4">
          <div className="min-h-[3.75rem] min-w-0 flex-1">
            {caption ? (
              <div key={caption.main} className="kt-rise">
                <p className="text-xs font-semibold uppercase tracking-wider text-mor-300">{caption.who}</p>
                <p className="line-clamp-2 text-xl font-semibold leading-snug lg:text-2xl">{caption.main}</p>
                {caption.sub && <p className="line-clamp-2 text-[15px] text-slate-300">{caption.sub}</p>}
              </div>
            ) : (
              <p className="pt-4 text-slate-400">
                {started ? '…' : 'Space / ▶ दबाइए — डेमो अपने-आप चलेगा · Press ▶ and the demo runs by itself'}
              </p>
            )}
          </div>
          <Controls
            started={started}
            paused={paused}
            muted={muted}
            finished={finished}
            onPlay={() => (started ? setPaused((p) => !p) : restart())}
            onPrev={() => go(scene - 1)}
            onNext={() => go(scene + 1)}
            onRestart={restart}
            onMute={() => setMuted((m) => !m)}
          />
        </div>
      </footer>

      {/* Title card / start screen */}
      {(card || !started) && <TitleCard card={card} started={started} onStart={restart} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------
function Controls({ started, paused, muted, finished, onPlay, onPrev, onNext, onRestart, onMute }) {
  const btn = 'grid size-10 place-items-center rounded-full bg-white/10 text-lg hover:bg-white/20 disabled:opacity-30';
  return (
    <div className="flex shrink-0 items-center gap-2">
      <button type="button" className={btn} onClick={onRestart} title="फिर से शुरू · Restart (R)">⟲</button>
      <button type="button" className={btn} onClick={onPrev} disabled={!started} title="पिछला · Previous (←)">⏮</button>
      <button
        type="button"
        onClick={finished ? onRestart : onPlay}
        title="चलाएँ / रोकें · Play / pause (Space)"
        className="grid size-12 place-items-center rounded-full bg-kesar-400 text-xl text-kesar-950 hover:bg-kesar-300"
      >
        {!started || paused || finished ? '▶' : '❚❚'}
      </button>
      <button type="button" className={btn} onClick={onNext} disabled={!started} title="अगला · Next (→)">⏭</button>
      <button type="button" className={btn} onClick={onMute} title="आवाज़ · Voice (M)">{muted ? '🔇' : '🔊'}</button>
    </div>
  );
}

function TitleCard({ card, started, onStart }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-gradient-to-br from-neel-950 via-neel-900 to-mor-950 p-6 text-white">
      <div className="kt-rise max-w-3xl text-center">
        <div className="mx-auto mb-6 grid size-16 place-items-center rounded-2xl bg-gradient-to-br from-kesar-300 to-kesar-500 text-3xl font-bold text-neel-950 shadow-lg">क</div>
        <h1 className="text-4xl font-bold tracking-tight lg:text-6xl">{card?.title ?? 'कामट्रैक · KaamTrack'}</h1>
        <p className="mt-4 text-xl text-kesar-200 lg:text-2xl">{card?.sub ?? 'आवाज़ से चलने वाला उत्पादन ट्रैकर · Voice-first production tracker'}</p>
        <ul className="mx-auto mt-8 max-w-2xl space-y-2 text-left text-[17px] text-slate-200">
          {(card?.lines ?? []).map((l) => (
            <li key={l} className="flex gap-3">
              <span className="text-kesar-300">●</span>
              {l}
            </li>
          ))}
        </ul>
        {!started && (
          <>
            <button
              type="button"
              onClick={onStart}
              className="mt-10 inline-flex items-center gap-3 rounded-full bg-kesar-400 px-8 py-4 text-xl font-semibold text-kesar-950 shadow-lg hover:bg-kesar-300"
            >
              ▶ डेमो शुरू करें · Start demo
            </button>
            <p className="mt-5 text-sm text-slate-300">
              Space = रोकें/चलाएँ · → अगला · ← पिछला · R फिर से · M आवाज़ — F11 for full screen
            </p>
            {!hasHindiVoice() && (
              <p className="mx-auto mt-3 max-w-lg text-sm text-amber-200">
                इस ब्राउज़र में हिंदी आवाज़ नहीं मिली — हिंदी लाइनें सिर्फ़ स्क्रीन पर दिखेंगी। Chrome में Google हिन्दी आवाज़ आती है। · No Hindi voice in
                this browser; Hindi lines will show as captions only (Chrome has one).
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------
function Phone({ phone, workers, business, msgs, mic }) {
  const owner = phone.role === 'owner';
  const worker = workers.find((w) => w.id === phone.workerId);
  const end = useRef(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs]);

  return (
    <div className="relative flex h-full max-h-[800px] w-full flex-col overflow-hidden rounded-[2.4rem] border-[10px] border-slate-900 bg-slate-50 shadow-2xl">
      <div className="absolute left-1/2 top-1.5 z-10 h-5 w-24 -translate-x-1/2 rounded-full bg-slate-900" />
      {/* App header */}
      <div className={`shrink-0 px-5 pb-4 pt-8 text-white ${owner ? 'bg-gradient-to-br from-neel-700 to-neel-900' : 'bg-gradient-to-br from-mor-600 to-mor-800'}`}>
        <p className="text-xs font-medium uppercase tracking-wider text-white/70">{owner ? 'मालिक · Owner' : 'कारीगर · Worker'}</p>
        {owner ? (
          <p className="text-lg font-semibold">{business?.owner ? `${business.owner} जी` : business?.name}</p>
        ) : (
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-full bg-white/15 text-lg font-bold">{localName(worker, 'hi')?.[0]}</span>
            <div>
              <p className="text-lg font-semibold leading-tight">
                {localName(worker, 'hi')} <span className="font-normal text-white/70">· {worker?.name.en}</span>
              </p>
              <p className="text-xs text-white/70">ID {worker?.id} · इस फ़ोन पर लॉग-इन · signed in on this phone</p>
            </div>
          </div>
        )}
      </div>

      {/* Conversation */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {msgs.map((m) => (
          <Bubble key={m.id} m={m} owner={owner} />
        ))}
        <div ref={end} />
      </div>

      {/* Mic */}
      <div className="flex shrink-0 flex-col items-center gap-1 border-t border-slate-200 bg-white pb-5 pt-3">
        <div
          className={`grid size-16 place-items-center rounded-full text-white shadow-lg transition ${
            mic === 'listening' ? `kt-ring ${owner ? 'bg-neel-600' : 'bg-mor-600'}` : mic === 'speaking' ? 'bg-kesar-500' : owner ? 'bg-neel-700' : 'bg-mor-700'
          }`}
        >
          <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
        </div>
        <p className="text-xs font-medium text-slate-500">
          {mic === 'listening' ? 'सुन रहा हूँ… · Listening…' : mic === 'speaking' ? 'बोल रहा हूँ… · Speaking…' : 'बोलने के लिए दबाइए · Tap to speak'}
        </p>
      </div>
    </div>
  );
}

function Bubble({ m, owner }) {
  if (m.who === 'user') {
    return (
      <div className="kt-rise flex justify-end">
        <div className={`max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2.5 text-white shadow-sm ${owner ? 'bg-neel-600' : 'bg-mor-600'}`}>
          <p className="text-[15px] font-medium leading-snug">
            {m.text}
            {m.live && <span className="ml-1 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-white/80 align-middle" />}
          </p>
          {!m.live && m.sub && <p className="mt-1 text-xs text-white/70">{m.sub}</p>}
        </div>
      </div>
    );
  }
  if (m.who === 'app') {
    const warn = m.tone === 'warn';
    return (
      <div className="kt-rise flex justify-start">
        <div className={`max-w-[90%] rounded-2xl rounded-bl-sm border px-3.5 py-2.5 shadow-sm ${warn ? 'border-red-200 bg-red-50 text-red-900' : 'border-slate-200 bg-white text-slate-900'}`}>
          <p className="text-[15px] leading-snug">{m.text}</p>
          {m.sub && <p className={`mt-1 text-xs ${warn ? 'text-red-700/80' : 'text-slate-500'}`}>{m.sub}</p>}
        </div>
      </div>
    );
  }
  if (m.who === 'card') {
    return (
      <div className={`kt-rise rounded-xl border p-3 ${m.ok ? 'border-kesar-300 bg-kesar-50' : 'border-red-200 bg-red-50'}`}>
        <p className={`mb-2 text-[11px] font-semibold uppercase tracking-wider ${m.ok ? 'text-kesar-800' : 'text-red-700'}`}>
          {m.ok ? 'समझा · Understood' : 'जाँच में रुका · Blocked by the check'}
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {m.fields.map((f) => (
            <div key={f.k.en} className="contents">
              <dt className="text-slate-500">
                {f.k.hi} <span className="text-slate-400">/ {f.k.en}</span>
              </dt>
              <dd className={`font-semibold tabular-nums ${f.tone === 'bad' ? 'text-rani-700' : f.tone === 'ok' ? 'text-emerald-700' : 'text-slate-900'}`}>{f.v}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  if (m.who === 'saved') {
    return (
      <div className="kt-rise flex justify-center">
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${m.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
          {m.ok ? '✓ लेजर में दर्ज · Saved to the ledger' : '✕ दर्ज नहीं हुआ · Not saved'}
        </span>
      </div>
    );
  }
  return null;
}

// ------------------------------------------------------------------------------------------
function useDelta(value, ms = 5000) {
  const prev = useRef(value);
  const [delta, setDelta] = useState(null);
  useEffect(() => {
    if (prev.current !== value && typeof value === 'number' && typeof prev.current === 'number') {
      setDelta(value - prev.current);
      const t = setTimeout(() => setDelta(null), ms);
      prev.current = value;
      return () => clearTimeout(t);
    }
    prev.current = value;
    return undefined;
  }, [value, ms]);
  return delta;
}

function Kpi({ label, value, raw, money, hint, tone }) {
  const delta = useDelta(raw);
  return (
    <div className={`relative rounded-lg border p-3 ${delta ? 'kt-flash border-kesar-300' : 'border-slate-200'} ${tone === 'warn' ? 'bg-amber-50/50' : 'bg-white'}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
      {delta ? (
        <span className="kt-rise absolute right-2 top-2 rounded-full bg-kesar-400 px-2 py-0.5 text-xs font-bold text-kesar-950">
          {delta > 0 ? '+' : ''}
          {money ? `₹${n.format(delta)}` : n.format(delta)}
        </span>
      ) : null}
    </div>
  );
}

function OwnerLive({ state, flash, focus }) {
  const b = useMemo(() => briefing(state, 'today', 'hi'), [state]);
  const orders = useMemo(() => orderStatuses(state, 'hi').filter(Boolean), [state]);
  const feed = useMemo(
    () =>
      effectiveEvents(state.ledger)
        .filter((e) => e.type === 'work' || e.type === 'sale' || e.type === 'receive')
        .sort((a, b2) => b2.ts - a.ts)
        .slice(0, 8),
    [state.ledger],
  );
  const open = orders
    .filter((o) => o.status !== 'delivered')
    .sort((a, b2) => (b2.number === '12') - (a.number === '12') || b2.overdue - a.overdue || String(a.due).localeCompare(String(b2.due)))
    .slice(0, 7);
  const workerName = (id) => localName(state.workers.find((w) => w.id === id), 'hi') || `#${id}`;

  return (
    <div>
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 bg-white/95 px-5 py-3 backdrop-blur">
        <span className="relative flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
        </span>
        <h2 className="font-semibold">मालिक का डैशबोर्ड · Owner dashboard</h2>
        <span className="text-sm text-slate-500">लाइव · live — {state.business?.name}</span>
      </div>

      <div className="space-y-5 p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
          <Kpi label="आज बने · Made today" raw={b.piecesMade} value={n.format(b.piecesMade)} hint={`${b.entries} एंट्री · entries`} />
          <Kpi label="ख़राब · Rejected" raw={b.rejected} value={n.format(b.rejected)} hint="आज · today" tone={b.rejected ? 'warn' : undefined} />
          <Kpi label="कारीगर · Workers" raw={b.activeWorkers} value={`${b.activeWorkers}/${b.workers}`} hint="आज काम किया · active today" />
          <Kpi label="आज की सेल · Sales today" raw={b.revenue} money value={`₹${n.format(b.revenue)}`} hint={`${n.format(b.salesQty)} पीस`} />
          <Kpi label="तैयार स्टॉक · Ready stock" raw={b.readyTotal} value={n.format(b.readyTotal)} hint={`₹${n.format(b.readyValue)}`} />
          <Kpi label="खुले ऑर्डर · Open orders" raw={b.ordersOpen} value={n.format(b.ordersOpen)} hint={`${b.ordersOverdue} देर से · overdue`} tone={b.ordersOverdue ? 'warn' : undefined} />
        </div>

        <div className="grid gap-5 xl:grid-cols-2">
          <section className="rounded-lg border border-slate-200">
            <h3 className="border-b border-slate-200 px-4 py-2.5 text-sm font-semibold">🎙 ताज़ा एंट्री · Latest voice entries</h3>
            <ul className="divide-y divide-slate-100">
              {feed.map((e) => (
                <li key={e.id} className={`flex items-center gap-3 px-4 py-2 text-sm ${flash.includes(e.id) ? 'kt-flash' : ''}`}>
                  <span className="w-11 shrink-0 tabular-nums text-slate-400">{hhmm(e.ts)}</span>
                  <span className="w-20 shrink-0 truncate font-medium">{workerName(e.workerId)}</span>
                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-600">D{e.productCode}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-600">
                    {e.type === 'sale' ? `बिक्री · ${e.party || ''}` : `${localName({ name: e.stageName }, 'hi')}${e.type === 'receive' ? ' · मिले' : ''}`}
                  </span>
                  <span className="shrink-0 text-right font-semibold tabular-nums">
                    {e.type === 'work' && (
                      <>
                        {e.good}
                        {e.rejected ? <span className="ml-1 text-rani-600">−{e.rejected}</span> : null}
                      </>
                    )}
                    {e.type === 'receive' && e.received}
                    {e.type === 'sale' && <span className="text-emerald-700">₹{n.format(e.amount ?? 0)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className={`rounded-lg border ${focus === 'order' ? 'kt-flash border-kesar-300' : 'border-slate-200'}`}>
            <h3 className="border-b border-slate-200 px-4 py-2.5 text-sm font-semibold">📦 खुले ऑर्डर · Open orders</h3>
            <ul className="divide-y divide-slate-100">
              {open.map((o) => (
                <li key={o.id} className={`px-4 py-2 text-sm ${focus === 'order' && o.number === '12' ? 'bg-kesar-50' : ''}`}>
                  <div className="flex items-center gap-2">
                    <span className="w-9 shrink-0 font-semibold tabular-nums">#{o.number}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {o.customer} <span className="text-slate-400">· D{o.code}</span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
                        o.overdue ? 'bg-red-100 text-red-800' : o.status === 'complete' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {o.overdue ? 'देर · overdue' : o.status === 'complete' ? 'तैयार · ready' : 'बन रहा · making'}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-neel-500 transition-all duration-700" style={{ width: `${Math.min(100, o.pct)}%` }} />
                    </div>
                    <span className="w-24 shrink-0 text-right text-xs tabular-nums text-slate-500">
                      {n.format(o.made)}/{n.format(o.qty)} · {o.pct}%
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <details className="rounded-lg border border-slate-200">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">पूरा डैशबोर्ड · Full dashboard (the real owner page)</summary>
          <div className="border-t border-slate-200 p-4">
            <DashboardPage />
          </div>
        </details>
      </div>
    </div>
  );
}
