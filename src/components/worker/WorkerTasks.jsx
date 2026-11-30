// Tasks on the worker screen.
//   MyTasks    — every worker: "आज आपका काम: … 200 में से 150 हुआ". Read aloud once when a new task
//                shows up (and on "सुनिए"); the worker's normal voice entries count toward it.
//   TaskAssign — supervisors: give a task by voice or typing, same words as the owner's "पूछिए" mic:
//                "रमेश, 200 कुर्ते की कटाई आज करो" → read back → "हाँ". Saved through the server's
//                supervisor endpoint (the owner PIN stays on the owner's devices). Also shows the team's progress.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { api } from '../../lib/sync.js';
import { workerToken } from '../../lib/workerLock.js';
import { workerCloud } from '../../lib/cloudVoice.js';
import { LOCALES, ensureMicPermission, listen, recognitionSupported, speak, stopAll } from '../../lib/voice.js';
import { taskBoard, taskTurn, taskWords, workerTaskSpeech } from '../../lib/voiceTask.js';
import { TaskRows, useMinute } from '../owner/TaskBoard.jsx';
import { IconMic } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

const COPY = {
  hi: {
    mine: 'आज आपका काम',
    left: (n) => `${n} बाकी`,
    done: 'पूरा हो गया — शाबाश!',
    listen: 'सुनिए',
    of: (d, q) => `${q} में से ${d} हुआ`,
    hint: 'इस काम की एंट्री रोज़ की तरह बोलिए — अपने-आप जुड़ जाएगी।',
    assignTitle: 'काम सौंपिए',
    assignHint: 'जैसे: “रमेश, शर्मा ऑर्डर की 200 कुर्ते की कटाई आज करो” · “सलमा को 100 साड़ी की पैकिंग कल करनी है”',
    tap: 'माइक दबाकर काम बोलिए',
    stop: 'रोकें',
    type: 'या यहाँ लिखिए…',
    send: 'भेजें',
    notTask: 'यह काम सौंपना समझ नहीं आया। ऐसे बोलिए: “रमेश, 200 कुर्ते की कटाई आज करो”।',
    failed: 'सेव नहीं हो पाया। इंटरनेट देखकर फिर बोलिए।',
    micNo: 'इस फ़ोन पर आवाज़ पहचान नहीं है — नीचे लिखिए।',
    team: 'आज टीम के काम',
  },
  en: {
    mine: 'Your task today',
    left: (n) => `${n} left`,
    done: 'Done — well done!',
    listen: 'Listen',
    of: (d, q) => `${d} of ${q} done`,
    hint: 'Say your entries as usual — they count toward this task by themselves.',
    assignTitle: 'Give a task',
    assignHint: 'Like: “Ramesh, cut 200 kurtas for the Sharma order today” · “Salma, pack 100 sarees tomorrow”',
    tap: 'Tap the mic and say the task',
    stop: 'Stop',
    type: 'Or type here…',
    send: 'Send',
    notTask: "That didn't sound like a task. Say: “Ramesh, cut 200 kurtas today”.",
    failed: "Couldn't save. Check the internet and say it again.",
    micNo: 'No speech recognition on this phone — type below.',
    team: "Team's tasks today",
  },
};

const HEARD_KEY = 'kaamtrack:tasks-heard';
const heard = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(HEARD_KEY) || '[]'));
  } catch {
    return new Set();
  }
};
const markHeard = (ids) => {
  try {
    localStorage.setItem(HEARD_KEY, JSON.stringify([...new Set([...heard(), ...ids])].slice(-200)));
  } catch {
    /* ignore */
  }
};

/** The worker's own tasks for today. `idle` = the voice entry isn't listening or talking right now. */
export function MyTasks({ worker, idle }) {
  const { state } = useStore();
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const C = COPY[lang];
  const now = useMinute();
  const rows = taskBoard(state, { now }).filter((r) => r.task.assignee === worker.id);
  const ids = rows.map((r) => r.task.id).join(',');

  // A task this phone hasn't read out yet: say it once the screen is quiet.
  useEffect(() => {
    if (!idle || !rows.length) return undefined;
    const fresh = rows.filter((r) => !heard().has(r.task.id));
    if (!fresh.length) return undefined;
    const t = setTimeout(() => {
      markHeard(rows.map((r) => r.task.id));
      speak(workerTaskSpeech(worker, state, lang), LOCALES[lang]).catch?.(() => {});
    }, 1200);
    return () => clearTimeout(t);
  }, [ids, idle]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rows.length) return null;
  return (
    <section className={`${ui.card} overflow-hidden border-kesar-300`} aria-live="polite">
      <header className="flex items-center gap-3 border-b border-kesar-200 bg-gradient-to-r from-kesar-50 to-white px-4 py-3">
        <span aria-hidden className="text-xl">📋</span>
        <h2 className="min-w-0 flex-1 text-lg font-bold text-slate-900">{C.mine}</h2>
        <button
          type="button"
          onClick={() => {
            stopAll();
            speak(workerTaskSpeech(worker, state, lang), LOCALES[lang]);
          }}
          className={`${ui.btnSecondary} h-10 px-3 text-base`}
        >
          🔊 {C.listen}
        </button>
      </header>
      <ul className="divide-y divide-slate-100">
        {rows.map((r) => (
          <li key={r.task.id} className="px-4 py-3">
            <p className="text-lg font-semibold leading-snug text-slate-900">{taskWords(r.task, state, lang)}</p>
            <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100">
              <div className={`h-full rounded-full ${r.left === 0 ? 'bg-emerald-500' : 'bg-kesar-500'}`} style={{ width: `${r.pct}%` }} />
            </div>
            <p className={`mt-1 text-base font-semibold tabular-nums ${r.left === 0 ? 'text-emerald-700' : 'text-slate-700'}`}>
              {C.of(r.done, r.qty)}
              {r.left === 0 ? ` · ${C.done}` : ` · ${C.left(r.left)}`}
            </p>
          </li>
        ))}
      </ul>
      <p className="border-t border-slate-100 px-4 py-2 text-sm text-slate-500">{C.hint}</p>
    </section>
  );
}

/** Supervisor: give tasks by voice, and see the team's progress. */
export function TaskAssign({ worker }) {
  const { state, getLatest } = useStore();
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const C = COPY[lang];
  const now = useMinute();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState('idle');
  const [interim, setInterim] = useState('');
  const [lines, setLines] = useState([]);
  const [typed, setTyped] = useState('');
  const flow = useRef(null);
  const run = useRef(0);
  useEffect(() => () => ((run.current += 1), stopAll()), []);
  const add = (from, text, tone) => text && setLines((l) => [...l.slice(-8), { from, text, tone }]);

  /** One sentence in → one answer out. Returns true while the task conversation continues. */
  async function respond(text, alive) {
    add('me', text);
    const r = taskTurn(flow.current, text, getLatest(), { lang, by: worker });
    let say;
    if (!r) {
      say = C.notTask;
      flow.current = null;
    } else if (r.save) {
      flow.current = null;
      try {
        const { assignee, productId, stageId, qty, date, orderId, raw } = r.save;
        const res = await api.workerTask({ workerId: worker.id, token: workerToken.get(), task: { assignee, productId, stageId, qty, date, orderId }, raw });
        say = res.ok ? r.say : C.failed;
      } catch {
        say = C.failed;
      }
    } else {
      flow.current = r.flow;
      say = r.say;
    }
    add('app', say);
    if (!alive()) return false;
    setPhase('speaking');
    await speak(say, LOCALES[lang]);
    return Boolean(flow.current);
  }

  async function talk() {
    const id = ++run.current;
    const alive = () => run.current === id;
    const perm = await ensureMicPermission();
    if (!perm.ok) return add('app', C.micNo, 'warn');
    for (let turn = 0; turn < 8 && alive(); turn++) {
      setPhase('listening');
      let said;
      try {
        said = await listen({ lang: LOCALES[lang], cloud: workerCloud(worker, workerToken.get()), silenceMs: 1400, startTimeoutMs: 8000, maxMs: 25000, onInterim: setInterim });
      } catch {
        add('app', C.micNo, 'warn');
        break;
      }
      setInterim('');
      if (!alive() || said == null || !said.trim()) break;
      if (!(await respond(said, alive))) break;
    }
    if (alive()) setPhase('idle');
  }
  const halt = () => {
    run.current += 1;
    stopAll();
    setPhase('idle');
    setInterim('');
  };
  const sendTyped = async (e) => {
    e.preventDefault();
    const q = typed.trim();
    if (!q) return;
    halt();
    setTyped('');
    const id = run.current;
    await respond(q, () => run.current === id);
    if (run.current === id) setPhase('idle');
  };

  const team = taskBoard(state, { now });
  return (
    <section className={`${ui.card} overflow-hidden`}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-3 bg-gradient-to-r from-neel-50 to-white px-4 py-3 text-left">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-neel-700 text-white">
          <IconMic className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-bold text-slate-900">{C.assignTitle}</span>
          {team.length > 0 && <span className="block truncate text-sm text-slate-600">{C.team}: {team.length}</span>}
        </span>
        <span className="text-slate-400">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-slate-200 p-4">
          <p className="text-sm text-slate-600">{C.assignHint}</p>
          {lines.length > 0 && (
            <ol className="space-y-2" aria-live="polite">
              {lines.map((l, i) => (
                <li key={i} className={`flex ${l.from === 'me' ? 'justify-end' : 'justify-start'}`}>
                  <p
                    className={`max-w-[88%] rounded-2xl px-3 py-2 text-base ${
                      l.from === 'me' ? 'rounded-br-md bg-neel-700 text-white' : l.tone === 'warn' ? 'border border-amber-200 bg-amber-50 text-amber-900' : 'rounded-bl-md border border-slate-200 bg-white text-slate-900'
                    }`}
                  >
                    {l.text}
                  </p>
                </li>
              ))}
            </ol>
          )}
          {interim && <p className="rounded-xl border-2 border-dashed border-red-300 bg-red-50 px-3 py-2 text-base text-red-900">{interim}</p>}
          {recognitionSupported ? (
            <button
              type="button"
              onClick={phase === 'idle' ? talk : halt}
              className={`inline-flex h-16 w-full items-center justify-center gap-3 rounded-2xl text-lg font-bold text-white shadow-md transition active:scale-[0.98] ${
                phase === 'listening' ? 'animate-pulse bg-red-600' : phase === 'speaking' ? 'bg-rani-600' : 'bg-neel-700 hover:bg-neel-800'
              }`}
            >
              <IconMic className="size-7" /> {phase === 'idle' ? C.tap : C.stop}
            </button>
          ) : (
            <p className={`rounded-md border p-3 text-sm ${ui.tone.warn}`}>{C.micNo}</p>
          )}
          <form onSubmit={sendTyped} className="flex gap-2">
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={C.type} className="h-12 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-base" />
            <button type="submit" disabled={!typed.trim()} className={`${ui.btnPrimary} h-12 px-4`}>
              {C.send}
            </button>
          </form>
          {team.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-slate-200">
              <p className="bg-slate-50 px-4 py-2 text-sm font-bold text-slate-700">{C.team}</p>
              <TaskRows rows={team} state={state} lang={lang} big />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
