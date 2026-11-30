// Tasks given to workers (by voice, from the "पूछिए" mic or a supervisor's phone) with live progress:
// each worker's own entries for that design + stage today count toward it ("200 में से 150").
// Read-only. Used on the owner dashboard and on a supervisor's worker screen.
import { useEffect, useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { taskBoard, taskWords } from '../../lib/voiceTask.js';
import { ui } from '../ui/tokens.js';

const COPY = {
  hi: {
    title: 'आज के दिए गए काम',
    desc: 'कारीगर की अपनी एंट्री से अपने-आप आगे बढ़ता है।',
    empty: 'आज कोई काम नहीं सौंपा। "पूछिए" दबाकर बोलिए: "रमेश, 200 कुर्ते की कटाई आज करो"।',
    of: (done, qty) => `${done} / ${qty}`,
    status: { done: 'पूरा', ok: 'ठीक चल रहा', slow: 'धीमा', behind: 'पीछे', upcoming: 'आगे का' },
    by: (n) => `${n} ने दिया`,
  },
  en: {
    title: "Today's tasks",
    desc: "Moves on by itself from each worker's own entries.",
    empty: 'No tasks given today. Tap "Ask" and say: "Ramesh, cut 200 kurtas today".',
    of: (done, qty) => `${done} / ${qty}`,
    status: { done: 'Done', ok: 'On track', slow: 'Slow', behind: 'Behind', upcoming: 'Later' },
    by: (n) => `from ${n}`,
  },
};
const TONE = {
  done: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  ok: 'bg-neel-50 text-neel-800 ring-neel-200',
  slow: 'bg-amber-50 text-amber-900 ring-amber-200',
  behind: 'bg-red-50 text-red-800 ring-red-200',
  upcoming: 'bg-slate-50 text-slate-700 ring-slate-200',
};
const BAR = { done: 'bg-emerald-500', ok: 'bg-neel-600', slow: 'bg-amber-500', behind: 'bg-red-500', upcoming: 'bg-slate-400' };

/** Re-render every minute so "slow / behind" follows the clock. */
export function useMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function TaskRows({ rows, state, lang, big = false }) {
  const C = COPY[lang];
  return (
    <ul className="divide-y divide-slate-100">
      {rows.map((r) => {
        const who = r.worker?.name?.[lang] || r.worker?.name?.hi || r.worker?.name?.en || `#${r.task.assignee}`;
        const byName = r.task.by ? r.task.byName?.[lang] || r.task.byName?.hi || r.task.byName?.en : '';
        return (
          <li key={r.task.id} className="px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className={`min-w-0 flex-1 ${big ? 'text-base' : 'text-[14px]'} text-slate-800`}>
                <b className="font-semibold text-slate-900">{who}</b> · {taskWords(r.task, state, lang, { withQty: false })}
                {byName && <span className="ml-1 text-xs text-slate-500">({C.by(byName)})</span>}
              </p>
              <span className={`${ui.pill} ring-1 ${TONE[r.status]}`}>{C.status[r.status]}</span>
              <span className="text-sm font-semibold tabular-nums text-slate-700">{C.of(r.done, r.qty)}</span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.pct}>
              <div className={`h-full rounded-full ${BAR[r.status]} transition-[width]`} style={{ width: `${r.pct}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function TaskBoard() {
  const { state } = useStore();
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const C = COPY[lang];
  const now = useMinute();
  const rows = taskBoard(state, { now });
  return (
    <section className={`${ui.card} mb-5 min-w-0`} aria-live="polite">
      <header className={ui.cardHeader}>
        <div className="min-w-0">
          <h2 className={ui.cardTitle}>{C.title}</h2>
          <p className="mt-0.5 text-xs text-slate-500">{C.desc}</p>
        </div>
      </header>
      {rows.length ? <TaskRows rows={rows} state={state} lang={lang} /> : <p className="px-4 py-3 text-[13px] text-slate-500">{C.empty}</p>}
    </section>
  );
}
