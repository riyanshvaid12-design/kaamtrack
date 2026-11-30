// First time on a phone: factory join code → name (by voice, typing as a fallback) → line of work
// (one or more stages) → role request. Replaces the old "pick your name" list. A new sign-up is a
// PENDING worker: the owner gets "New worker: Ramesh, cutting. Approve?" and, until then, this
// worker's entries are held "to check" (kept, but not counted in wages and stock).
// The phone then stays locked to this worker until they log out (as before).
import { useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { joinUi } from '../../lib/i18nJoin.js';
import { api } from '../../lib/sync.js';
import { workerToken } from '../../lib/workerLock.js';
import { LOCALES, ensureMicPermission, listen, recognitionSupported, stopAll } from '../../lib/voice.js';
import { findWorkerByName, ROLES, stageKey } from '../../lib/workerJoin.js';
import { workableProducts } from '../../lib/validate.js';
import { IconCheck, IconMic } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

const big = 'h-14 w-full rounded-xl border-2 border-slate-300 bg-white px-4 text-xl font-semibold text-slate-900 outline-none focus:border-mor-500 focus:ring-4 focus:ring-mor-100';
const primary = 'inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-mor-600 text-lg font-bold text-white shadow-md transition hover:bg-mor-700 active:scale-[0.98] disabled:bg-slate-300';
const secondary = 'inline-flex h-12 items-center justify-center rounded-xl border-2 border-slate-300 bg-white px-4 text-base font-bold text-slate-700 transition hover:bg-slate-50';

export default function WorkerJoin({ onJoined }) {
  const { state, adoptWorker } = useStore();
  const J = joinUi(state.lang);
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const [step, setStep] = useState('code'); // code | name | claim | stages | role
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [stages, setStages] = useState([]);
  const [role, setRole] = useState('worker');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [hearing, setHearing] = useState(false);
  const [interim, setInterim] = useState('');
  const [match, setMatch] = useState(null); // an existing worker with this name

  const products = workableProducts(state.products);
  const steps = ['code', 'name', 'stages', 'role'];
  const index = Math.max(0, steps.indexOf(step === 'claim' ? 'name' : step)) + 1;

  const failText = (r) => (r?.code === 'too-many' ? J.codeTooMany : r?.code === 'wrong-code' ? J.codeWrong : J.joinFailed);

  const checkCode = async (e) => {
    e?.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await api.joinCheck(code.trim());
      if (r.ok) setStep('name');
      else setError(failText(r));
    } catch {
      setError(J.offline);
    } finally {
      setBusy(false);
    }
  };

  const hear = async () => {
    if (hearing) {
      stopAll();
      setHearing(false);
      return;
    }
    setError('');
    const perm = await ensureMicPermission();
    if (!perm.ok) return setError(J.micNo);
    setHearing(true);
    try {
      const heard = await listen({ lang: LOCALES[lang], silenceMs: 1500, startTimeoutMs: 8000, maxMs: 12000, onInterim: setInterim });
      if (heard) setName(cleanName(heard));
    } catch {
      setError(J.micNo);
    } finally {
      setHearing(false);
      setInterim('');
    }
  };

  const nameDone = (e) => {
    e?.preventDefault();
    const n = name.trim();
    if (n.length < 2) return setError(J.nameShort);
    setError('');
    const old = findWorkerByName(state.workers, n);
    if (old) {
      setMatch(old);
      setStep('claim');
    } else setStep('stages');
  };

  const finish = async (body) => {
    setBusy(true);
    setError('');
    try {
      const r = await api.join({ code: code.trim(), ...body });
      if (!r.ok || !r.worker) return setError(r.code === 'wrong-code' || r.code === 'too-many' ? failText(r) : J.joinFailed);
      workerToken.set(r.token);
      adoptWorker(r.worker);
      onJoined(r.worker.id);
    } catch {
      setError(J.offline);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (key) => setStages((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]));

  return (
    <section className={`${ui.card} mx-auto max-w-xl p-4 sm:p-6`}>
      <p className="text-xs font-bold uppercase tracking-wider text-mor-700">{J.step(index, steps.length)}</p>

      {step === 'code' && (
        <form onSubmit={checkCode} className="mt-2 space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">{J.codeTitle}</h2>
          <p className="text-base text-slate-600">{J.codeHint}</p>
          <input
            className={`${big} text-center text-3xl tracking-[0.4em] tabular-nums`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            aria-label={J.codeTitle}
            autoFocus
          />
          <button type="submit" className={primary} disabled={busy || code.length < 4}>
            {J.next} →
          </button>
        </form>
      )}

      {step === 'name' && (
        <form onSubmit={nameDone} className="mt-2 space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">{J.nameTitle}</h2>
          <p className="text-base text-slate-600">{J.nameHint}</p>
          {recognitionSupported && (
            <button
              type="button"
              onClick={hear}
              className={`inline-flex h-20 w-full items-center justify-center gap-3 rounded-2xl text-xl font-bold text-white shadow-md transition active:scale-[0.98] ${
                hearing ? 'animate-pulse bg-red-600' : 'bg-mor-600 hover:bg-mor-700'
              }`}
            >
              <IconMic className="size-8" /> {hearing ? interim || J.listening : J.sayName}
            </button>
          )}
          <input className={big} value={name} onChange={(e) => setName(e.target.value)} placeholder={J.namePlaceholder} aria-label={J.namePlaceholder} maxLength={60} />
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={() => setStep('code')}>
              ← {J.back}
            </button>
            <button type="submit" className={primary} disabled={name.trim().length < 2}>
              {J.next} →
            </button>
          </div>
        </form>
      )}

      {step === 'claim' && match && (
        <div className="mt-2 space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">{J.isThisYou(localName(match, state.lang) || name, match.id)}</h2>
          <p className="text-base text-slate-600">{J.isThisYouHint}</p>
          <button type="button" className={primary} disabled={busy} onClick={() => finish({ claimId: match.id })}>
            <IconCheck className="size-6" /> {J.yesMe}
          </button>
          <button type="button" className={`${secondary} w-full`} onClick={() => setStep('stages')}>
            {J.notMe}
          </button>
        </div>
      )}

      {step === 'stages' && (
        <div className="mt-2 space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">{J.stagesTitle}</h2>
          <p className="text-base text-slate-600">{J.stagesHint}</p>
          {products.map((p) => (
            <div key={p.id}>
              {products.length > 1 && <p className={`${ui.label} mb-1.5`}>{localName(p, state.lang)}</p>}
              <div className="grid grid-cols-2 gap-2">
                {p.stages.map((s) => {
                  const key = stageKey(p.id, s.id);
                  const on = stages.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggle(key)}
                      aria-pressed={on}
                      className={`flex min-h-14 items-center gap-2 rounded-xl border-2 px-3 py-2 text-left text-lg font-bold transition active:scale-[0.98] ${
                        on ? 'border-mor-600 bg-mor-600 text-white' : 'border-slate-200 bg-white text-slate-800 hover:border-mor-300'
                      }`}
                    >
                      <span className={`grid size-6 shrink-0 place-items-center rounded-md border-2 ${on ? 'border-white bg-white text-mor-700' : 'border-slate-300'}`}>
                        {on && <IconCheck className="size-4" />}
                      </span>
                      <span className="min-w-0 truncate">{localName(s, state.lang)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={() => setStep('name')}>
              ← {J.back}
            </button>
            <button type="button" className={primary} onClick={() => (setError(''), setStep('role'))}>
              {J.next} →
            </button>
          </div>
        </div>
      )}

      {step === 'role' && (
        <div className="mt-2 space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">{J.roleTitle}</h2>
          <p className="text-base text-slate-600">{J.roleHint}</p>
          <div className="grid gap-2">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                aria-pressed={role === r}
                className={`flex h-14 items-center gap-3 rounded-xl border-2 px-4 text-left text-lg font-bold transition ${
                  role === r ? 'border-mor-600 bg-mor-50 text-mor-900' : 'border-slate-200 bg-white text-slate-800'
                }`}
              >
                <span className={`size-5 shrink-0 rounded-full border-2 ${role === r ? 'border-[6px] border-mor-600' : 'border-slate-300'}`} />
                {J.roleAsk[r]}
              </button>
            ))}
          </div>
          {!stages.length && role === 'worker' && <p className="text-base font-semibold text-amber-800">{J.pickStage}</p>}
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={() => setStep('stages')}>
              ← {J.back}
            </button>
            <button
              type="button"
              className={primary}
              disabled={busy || (!stages.length && role === 'worker')}
              onClick={() => finish({ name: name.trim(), stages, requestedRole: role })}
            >
              {busy ? J.joining : `✓ ${J.join}`}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className={`mt-4 rounded-xl border px-3 py-2.5 text-base font-semibold ${ui.tone.error}`} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** "मेरा नाम रमेश है" → "रमेश"; "my name is Ramesh" → "Ramesh". */
export function cleanName(heard) {
  let s = String(heard ?? '').trim().replace(/[.,!?।]+$/g, '');
  s = s.replace(/^(मेरा नाम|मेरा नाम है|मैं|मै|नाम|my name is|i am|i'm|this is|mera naam|main)\s+/i, '');
  s = s.replace(/\s+(है|हूँ|हूं|hai|hoon|hun)$/i, '');
  return s
    .split(/\s+/)
    .slice(0, 4)
    .map((w) => (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}
