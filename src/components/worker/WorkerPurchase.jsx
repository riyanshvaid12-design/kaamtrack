// Store / Supervisor phones: say a raw-material purchase, order or arrival (same voice flow as the
// owner's mic, src/lib/voicePurchase.js), and — for a supervisor — confirm the Store's purchases.
// Saves go to the server's worker endpoints (the owner PIN stays on the owner's devices).
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { joinUi } from '../../lib/i18nJoin.js';
import { api } from '../../lib/sync.js';
import { workerToken } from '../../lib/workerLock.js';
import { workerCloud } from '../../lib/cloudVoice.js';
import { LOCALES, ensureMicPermission, listen, recognitionSupported, speak, stopAll } from '../../lib/voice.js';
import { itemLabel, purchaseAnswer, purchaseRow, purchaseSpeech, purchaseTurn, purchasesToCheck } from '../../lib/voicePurchase.js';
import { canConfirmPurchases } from '../../lib/workerJoin.js';
import { IconCheck, IconMic } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

const toSay = (text) => String(text ?? '').replace(/₹\s?([\d,]+)/g, '$1 रुपये');

export default function WorkerPurchase({ worker }) {
  const { state, getLatest } = useStore();
  const J = joinUi(state.lang);
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState('idle'); // idle | listening | speaking
  const [interim, setInterim] = useState('');
  const [lines, setLines] = useState([]); // { from: 'me'|'app', text, tone? }
  const [typed, setTyped] = useState('');
  const flow = useRef(null);
  const run = useRef(0);
  useEffect(() => () => ((run.current += 1), stopAll()), []);
  // The production mic hands over a purchase sentence (src/lib/reportSession.js handOffPurchase).
  const talkRef = useRef(null);
  talkRef.current = talk;
  useEffect(() => {
    const onPurchase = (e) => {
      const text = String(e.detail?.text ?? '').trim();
      if (!text) return;
      setOpen(true);
      flow.current = null;
      talkRef.current?.(text);
    };
    window.addEventListener('kaamtrack:purchase', onPurchase);
    return () => window.removeEventListener('kaamtrack:purchase', onPurchase);
  }, []);

  const add = (from, text, tone) => text && setLines((l) => [...l.slice(-8), { from, text, tone }]);

  /** One sentence in → one answer out. Returns true while the purchase conversation continues. */
  async function respond(text, alive) {
    add('me', text);
    const st = getLatest();
    const r = purchaseTurn(flow.current, text, st, { lang, worker });
    let say;
    if (!r) {
      say = purchaseAnswer(text, st, lang) ?? J.notPurchase;
      flow.current = null;
    } else if (r.save) {
      flow.current = null;
      const { row } = purchaseRow(r.save, st);
      try {
        const res = await api.workerPurchase({ workerId: worker.id, token: workerToken.get(), kind: r.save.kind, row });
        say = res.ok ? `${purchaseSpeech(lang, 'saved', { flow: r.done, row: res.row })}${res.row?.toCheck ? ` ${J.savedToCheck}` : ''}` : J.saveFailed;
      } catch {
        say = J.saveFailed;
      }
    } else {
      flow.current = r.flow;
      say = r.say;
    }
    add('app', say);
    if (!alive()) return false;
    setPhase('speaking');
    await speak(toSay(say), LOCALES[lang]);
    return Boolean(flow.current);
  }

  async function talk(firstText) {
    const id = ++run.current;
    const alive = () => run.current === id;
    // A purchase said into the main production mic arrives here already written down.
    if (firstText && !(await respond(firstText, alive))) {
      if (alive()) setPhase('idle');
      return;
    }
    const perm = await ensureMicPermission();
    if (!perm.ok) return add('app', J.micNo, 'warn');
    for (let turn = 0; turn < 8 && alive(); turn++) {
      setPhase('listening');
      let heard;
      try {
        heard = await listen({ lang: LOCALES[lang], cloud: workerCloud(worker, workerToken.get()), silenceMs: 1800, startTimeoutMs: 8000, maxMs: 25000, onInterim: setInterim });
      } catch {
        add('app', J.micNo, 'warn');
        break;
      }
      setInterim('');
      if (!alive() || heard == null || !heard.trim()) break;
      if (!(await respond(heard, alive))) break;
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

  return (
    <section className={`${ui.card} overflow-hidden`}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-3 bg-gradient-to-r from-kesar-50 to-white px-4 py-3 text-left">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-kesar-500 text-white">
          <IconMic className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-bold text-slate-900">{J.buyTitle}</span>
          <span className="block truncate text-sm text-slate-600">{J.role[worker.role] ?? ''}</span>
        </span>
        <span className="text-slate-400">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-slate-200 p-4">
          <p className="text-sm text-slate-600">{J.buyHint}</p>
          {lines.length > 0 && (
            <ol className="space-y-2" aria-live="polite">
              {lines.map((l, i) => (
                <li key={i} className={`flex ${l.from === 'me' ? 'justify-end' : 'justify-start'}`}>
                  <p
                    className={`max-w-[88%] rounded-2xl px-3 py-2 text-base ${
                      l.from === 'me' ? 'rounded-br-md bg-kesar-600 text-white' : l.tone === 'warn' ? 'border border-amber-200 bg-amber-50 text-amber-900' : 'rounded-bl-md border border-slate-200 bg-white text-slate-900'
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
              onClick={phase === 'idle' ? () => talk() : halt}
              className={`inline-flex h-16 w-full items-center justify-center gap-3 rounded-2xl text-lg font-bold text-white shadow-md transition active:scale-[0.98] ${
                phase === 'listening' ? 'animate-pulse bg-red-600' : phase === 'speaking' ? 'bg-rani-600' : 'bg-kesar-600 hover:bg-kesar-700'
              }`}
            >
              <IconMic className="size-7" /> {phase === 'idle' ? J.buyTap : J.stop}
            </button>
          ) : (
            <p className={`rounded-md border p-3 text-sm ${ui.tone.warn}`}>{J.micNo}</p>
          )}
          <form onSubmit={sendTyped} className="flex gap-2">
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={J.buyType} className="h-12 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-base" />
            <button type="submit" disabled={!typed.trim()} className={`${ui.btnPrimary} h-12 px-4`}>
              {J.send}
            </button>
          </form>
          {canConfirmPurchases(worker) && <ToCheckList worker={worker} />}
        </div>
      )}
    </section>
  );
}

/** Supervisor: the Store's purchases waiting to be checked; add the rate and confirm. */
function ToCheckList({ worker }) {
  const { state } = useStore();
  const J = joinUi(state.lang);
  const [rates, setRates] = useState({});
  const [note, setNote] = useState('');
  const rows = purchasesToCheck(state);
  const confirm = async (r) => {
    setNote('');
    try {
      const res = await api.confirmPurchase({ workerId: worker.id, token: workerToken.get(), id: r.id, rate: rates[r.id] ?? (r.rate === '' ? null : r.rate) });
      if (!res.ok) setNote(J.saveFailed);
    } catch {
      setNote(J.saveFailed);
    }
  };
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
      <p className="text-base font-bold text-amber-950">{J.toCheckTitle}</p>
      <p className="text-sm text-amber-900">{J.toCheckHint}</p>
      {!rows.length ? (
        <p className="mt-2 text-sm text-slate-600">{J.noneToCheck}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white p-2">
              <span className="min-w-0 flex-1 text-base">
                <b>
                  {r.qty} {r.unit} {itemLabel(r.item, state.lang)}
                </b>
                {r.party ? ` · ${r.party}` : ''} <span className="text-xs text-slate-500">{r.byName ? J.by(r.byName) : ''}</span>
              </span>
              <input
                inputMode="decimal"
                placeholder={J.ratePlaceholder}
                value={rates[r.id] ?? (r.rate === '' || r.rate == null ? '' : String(r.rate))}
                onChange={(e) => setRates((x) => ({ ...x, [r.id]: e.target.value.replace(/[^\d.]/g, '') }))}
                className="h-11 w-24 rounded-md border border-slate-300 px-2 text-base tabular-nums"
              />
              <button type="button" onClick={() => confirm(r)} className={`${ui.btnSuccess} h-11 px-3`}>
                <IconCheck className="size-5" /> {J.confirm}
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="mt-2 text-sm font-semibold text-red-700">{note}</p>}
    </div>
  );
}
