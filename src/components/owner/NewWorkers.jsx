// Owner dashboard alert: "नया कारीगर: रमेश, कटाई। मंज़ूर करें?" — approve by tap (or by voice in the
// "पूछिए" assistant: "हाँ, मेरा worker है"). Until then their entries are held "to check".
// Also: Store purchases waiting for a check, with the rate to add.
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { joinUi } from '../../lib/i18nJoin.js';
import { heldEvents, pendingWorkers, stagesText } from '../../lib/workerJoin.js';
import { itemLabel, purchasesToCheck } from '../../lib/voicePurchase.js';
import { IconCheck, IconUsers } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

export function NewWorkersCard() {
  const { state, approveWorker, rejectWorker } = useStore();
  const J = joinUi(state.lang);
  const [grant, setGrant] = useState({}); // workerId → give the requested role too
  const pending = pendingWorkers(state.workers);
  if (!pending.length) return null;
  const held = heldEvents(state.ledger);

  return (
    <section className={`${ui.card} mb-5 overflow-hidden border-amber-300`} aria-live="polite">
      <header className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-3">
        <IconUsers className="size-5 text-amber-700" />
        <h2 className="text-sm font-bold text-amber-950">{J.newWorkersTitle}</h2>
      </header>
      <ul className="divide-y divide-slate-100">
        {pending.map((w) => {
          const name = localName(w, state.lang) || `#${w.id}`;
          const n = held.filter((e) => e.workerId === w.id && e.type !== 'reversal').length;
          const give = grant[w.id] ?? true;
          return (
            <li key={w.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-slate-900">{J.newWorker(`${name} (#${w.id})`, stagesText(w, state.products, state.lang))}</p>
                <p className="text-[13px] text-slate-500">{J.heldCount(n)}</p>
                {w.requestedRole && (
                  <label className="mt-1 flex items-center gap-2 text-[13px] font-medium text-neel-800">
                    <input type="checkbox" checked={give} onChange={(e) => setGrant((g) => ({ ...g, [w.id]: e.target.checked }))} />
                    {J.grantRole(J.role[w.requestedRole])}
                  </label>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => approveWorker(w.id, w.requestedRole && give ? { role: w.requestedRole, requestedRole: null } : {})}
                  className={`${ui.btnSuccess} h-10 px-3 text-sm`}
                >
                  <IconCheck className="size-4" /> {J.approve}
                </button>
                <button type="button" onClick={() => rejectWorker(w.id)} className={`${ui.btnSecondary} h-10 px-3 text-sm`}>
                  {J.reject}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A thin strip on every owner page while someone waits for approval. */
export function PendingBanner() {
  const { state } = useStore();
  const J = joinUi(state.lang);
  const { pathname } = useLocation();
  const n = pendingWorkers(state.workers).length;
  if (!n || pathname.replace(/\/$/, '') === '/owner') return null; // the dashboard shows the full card
  return (
    <Link to="/owner" className="mb-4 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950 hover:bg-amber-100">
      <IconUsers className="size-4" /> {J.bannerPending(n)} →
    </Link>
  );
}

/** Owner: Store purchases waiting for a check — add the rate and confirm. */
export function PurchasesToCheck() {
  const { state, updateRow } = useStore();
  const J = joinUi(state.lang);
  const [rates, setRates] = useState({});
  const rows = purchasesToCheck(state);
  if (!rows.length) return null;
  const confirm = (r) => {
    const v = rates[r.id];
    const rate = v == null || v === '' ? r.rate : Number(v);
    updateRow('purchases', r.id, { toCheck: false, rate: rate === '' || rate == null ? '' : rate, checkedBy: 0, checkedAt: Date.now() });
  };
  return (
    <section className={`${ui.card} mb-4 overflow-hidden border-amber-300`}>
      <header className="border-b border-amber-200 bg-amber-50 px-4 py-3">
        <h2 className="text-sm font-bold text-amber-950">{J.toCheckTitle}</h2>
        <p className="text-[13px] text-amber-900">{J.toCheckHint}</p>
      </header>
      <ul className="divide-y divide-slate-100">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <span className="min-w-0 flex-1 text-sm">
              <b>
                {r.qty} {r.unit} {itemLabel(r.item, state.lang)}
              </b>
              {r.party ? ` · ${r.party}` : ''} · {r.date} <span className="text-xs text-slate-500">{r.byName ? J.by(r.byName) : ''}</span>
            </span>
            <input
              inputMode="decimal"
              placeholder={J.ratePlaceholder}
              value={rates[r.id] ?? (r.rate === '' || r.rate == null ? '' : String(r.rate))}
              onChange={(e) => setRates((x) => ({ ...x, [r.id]: e.target.value.replace(/[^\d.]/g, '') }))}
              className="h-9 w-24 rounded-md border border-slate-300 px-2 text-sm tabular-nums"
            />
            <button type="button" onClick={() => confirm(r)} className={`${ui.btnSuccess} h-9 px-3 text-sm`}>
              <IconCheck className="size-4" /> {J.confirm}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
