// Building blocks of the worker screen: first-time "whose phone", the hello + today strip,
// the little spoken conversation, the confirm card, and today's entries with undo.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { avatarTone, rupees, workerUi } from '../../lib/i18nWorker.js';
import { formatTime } from '../../lib/sheets.js';
import { joinUi } from '../../lib/i18nJoin.js';
import { isPending, roleOf, stagesText } from '../../lib/workerJoin.js';
import { IconAlert, IconBox, IconCheck, IconHistory, IconLayers, IconMic, IconSwitch, IconX } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

function Avatar({ worker, lang, size = 'size-12 text-xl' }) {
  const name = localName(worker, lang) || '?';
  return (
    <span className={`grid ${size} shrink-0 place-items-center rounded-full bg-gradient-to-br font-bold text-white shadow-sm ${avatarTone(worker?.id)}`}>
      {name.slice(0, 1)}
    </span>
  );
}

/** First visit on a phone: big name tiles. The pick is remembered on this phone. */
export function WorkerPicker({ onPick }) {
  const { state } = useStore();
  const w = workerUi(state.lang);
  return (
    <section className={`${ui.card} p-4 sm:p-5`}>
      <h2 className="text-2xl font-bold tracking-tight text-slate-900">{w.whosePhone}</h2>
      <p className="mt-1 text-base text-slate-600">{w.whosePhoneHint}</p>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {state.workers.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => onPick(x.id)}
            className="flex items-center gap-3 rounded-xl border-2 border-slate-200 bg-white p-3 text-left transition hover:border-mor-400 hover:bg-mor-50 active:scale-[0.98]"
          >
            <Avatar worker={x} lang={state.lang} />
            <span className="min-w-0">
              <span className="block truncate text-lg font-bold text-slate-900">{localName(x, state.lang) || `#${x.id}`}</span>
              <span className="block text-sm tabular-nums text-slate-500">#{x.id}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Stat({ label, value, tone }) {
  return (
    <div className={`min-w-0 rounded-xl px-2.5 py-2 sm:px-3 sm:py-2.5 ${tone}`}>
      <p className="truncate text-xs font-semibold opacity-80">{label}</p>
      <p className="mt-0.5 truncate text-xl font-bold tabular-nums tracking-tight min-[380px]:text-2xl sm:text-3xl">{value}</p>
    </div>
  );
}

/** ⋮ menu with "log out" (behind a confirm) — the phone stays locked to the worker until then. */
function WorkerMenu({ name, onLogout }) {
  const { state } = useStore();
  const w = workerUi(state.lang);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={w.menu}
        aria-expanded={open}
        className="grid size-11 place-items-center rounded-full bg-white/15 text-white ring-1 ring-white/30 transition hover:bg-white/25"
      >
        <svg viewBox="0 0 24 24" fill="currentColor" className="size-6" aria-hidden>
          <circle cx="12" cy="5" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="12" cy="19" r="1.9" />
        </svg>
      </button>
      {open && (
        <>
          <button type="button" aria-label="close" className="fixed inset-0 z-30 cursor-default" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-40 mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-slate-800 shadow-xl">
            <button
              type="button"
              onClick={() => (setOpen(false), setConfirm(true))}
              className="flex w-full items-center gap-3 px-4 py-3 text-left text-base font-semibold text-red-700 hover:bg-red-50"
            >
              <IconSwitch className="size-5" /> {w.logout}
            </button>
            <Link to="/owner" className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-slate-600 hover:bg-slate-50">
              <IconLayers className="size-5" /> {w.ownerPage}
            </Link>
          </div>
        </>
      )}
      {confirm && (
        <div className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={w.logoutTitle}>
          <button type="button" aria-label="close" className="absolute inset-0 bg-slate-900/50" onClick={() => setConfirm(false)} />
          <div className="relative w-full max-w-sm rounded-2xl bg-white p-5 text-slate-900 shadow-2xl">
            <p className="text-xl font-bold">{w.logoutTitle}</p>
            <p className="mt-2 text-base text-slate-600">{w.logoutText(name)}</p>
            <div className="mt-5 grid gap-2">
              <button
                type="button"
                onClick={() => (setConfirm(false), onLogout())}
                className="h-14 rounded-xl bg-red-600 text-lg font-bold text-white transition hover:bg-red-700 active:scale-[0.98]"
              >
                {w.logoutYes}
              </button>
              <button
                type="button"
                onClick={() => setConfirm(false)}
                className="h-14 rounded-xl border-2 border-slate-300 bg-white text-lg font-bold text-slate-700 transition hover:bg-slate-50"
              >
                {w.keep}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** "नमस्ते, गीता" + today's pieces and earnings + the ⋮ menu (log out). */
export function WorkerHello({ workerId, tally, onLogout }) {
  const { state } = useStore();
  const w = workerUi(state.lang);
  const me = state.workers.find((x) => x.id === workerId);
  if (!me) return null;
  return (
    <section className={`${ui.card} overflow-hidden`}>
      <div className="flex items-center gap-3 bg-gradient-to-r from-mor-700 to-mor-600 px-4 py-3 text-white">
        <Avatar worker={me} lang={state.lang} size="size-12 text-xl ring-2 ring-white/40" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xl font-bold tracking-tight">{w.hello(localName(me, state.lang))}</p>
          <p className="truncate text-sm text-mor-100">
            {w.thisPhone} · #{me.id}
            {stagesText(me, state.products, state.lang) && ` · ${stagesText(me, state.products, state.lang)}`}
            {roleOf(me) !== 'worker' && ` · ${joinUi(state.lang).role[roleOf(me)]}`}
          </p>
        </div>
        <WorkerMenu name={localName(me, state.lang)} onLogout={onLogout} />
      </div>
      {isPending(me) && (
        <div className="flex items-start gap-2.5 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-amber-950" role="status">
          <span className="text-xl" aria-hidden>
            ⏳
          </span>
          <div className="min-w-0">
            <p className="text-base font-bold">{joinUi(state.lang).waitingTitle}</p>
            <p className="text-sm">{joinUi(state.lang).waitingText}</p>
            {me.requestedRole && <p className="mt-0.5 text-sm font-semibold">{joinUi(state.lang).roleRequested(joinUi(state.lang).role[me.requestedRole])}</p>}
          </div>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2 p-2.5 sm:p-3">
        <Stat label={w.todayPieces} value={tally.good} tone="bg-mor-50 text-mor-900" />
        <Stat label={w.todayEarned} value={`₹${rupees(tally.earned)}`} tone="bg-kesar-50 text-kesar-900" />
        {tally.received > 0 && tally.rejected === 0 ? (
          <Stat label={w.todayReceived} value={tally.received} tone="bg-neel-50 text-neel-900" />
        ) : (
          <Stat label={w.todayRejected} value={tally.rejected} tone={tally.rejected ? 'bg-red-50 text-red-900' : 'bg-slate-50 text-slate-700'} />
        )}
      </div>
    </section>
  );
}

/** The spoken back-and-forth as chat bubbles: app on the left, the worker on the right. */
export function Conversation({ turns, live }) {
  const { state } = useStore();
  const w = workerUi(state.lang);
  const shown = (turns ?? []).slice(-4);
  if (!shown.length && !live) return null;
  return (
    <ol className="flex w-full flex-col gap-2" aria-live="polite">
      {shown.map((turn, i) => {
        const me = turn.who === 'me';
        return (
          <li key={`${turn.at}-${i}`} className={`flex ${me ? 'justify-end' : 'justify-start'}`}>
            <p
              className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-left text-base leading-snug shadow-xs ${
                me ? 'rounded-br-md bg-mor-600 text-white' : 'rounded-bl-md border border-slate-200 bg-white text-slate-900'
              } ${i < shown.length - 2 ? 'opacity-60' : ''}`}
            >
              <span className={`mb-0.5 block text-[11px] font-semibold uppercase tracking-wide ${me ? 'text-mor-100' : 'text-kesar-700'}`}>
                {me ? w.you : w.app}
              </span>
              {turn.text}
            </p>
          </li>
        );
      })}
      {live && (
        <li className="flex justify-end">
          <p className="max-w-[85%] rounded-2xl rounded-br-md border-2 border-dashed border-red-300 bg-red-50 px-3.5 py-2 text-left text-base text-red-900">
            <span className="mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-red-600">{w.you}</span>
            {live}
          </p>
        </li>
      )}
    </ol>
  );
}

function Tile({ icon: Icon, label, value, tone = 'bg-slate-50 text-slate-900' }) {
  return (
    <div className={`flex min-w-0 items-center gap-2.5 rounded-xl px-3 py-2.5 ${tone}`}>
      <Icon className="size-6 shrink-0 opacity-70" />
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold opacity-70">{label}</span>
        <span className="block truncate text-xl font-bold tabular-nums">{value}</span>
      </span>
    </div>
  );
}

/** Read-back before saving: icons + big numbers + big yes / no. Warns about doubtful entries. */
export function ConfirmCard({ pending, asking, onAnswer, dockButtons = false }) {
  const { state, t } = useStore();
  const w = workerUi(state.lang);
  const { lang, products } = state;
  const e = pending.event;
  const product = products.find((p) => p.id === e.productId);
  const stage = product?.stages.find((s) => s.id === e.stageId);
  const design = product ? (product.code ? t.designCode(product.code) : localName(product, lang)) : '';
  const duplicate = asking === 'duplicate';
  const warn = duplicate ? t.duplicateQuestion : pending.warning;

  return (
    <div className={`w-full rounded-2xl border-2 p-4 text-left ${warn ? 'border-amber-300 bg-amber-50/60' : 'border-mor-300 bg-mor-50/60'}`}>
      <p className={`text-xs font-bold uppercase tracking-wider ${warn ? 'text-amber-800' : 'text-mor-700'}`}>
        {warn ? w.checkThis : w.confirmTitle}
      </p>
      {warn && (
        <p className="mt-2 flex items-start gap-2 rounded-lg bg-amber-100 px-3 py-2 text-base font-semibold text-amber-950" role="alert">
          <IconAlert className="mt-0.5 size-5 shrink-0 text-amber-600" />
          {warn}
        </p>
      )}

      {(e.type === 'work' || e.type === 'receive') && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Tile icon={IconLayers} label={t.stage} value={localName(stage, lang)} />
          <Tile icon={IconBox} label={t.product} value={design} />
          {e.type === 'work' ? (
            <>
              <Tile icon={IconCheck} label={t.good} value={e.good} tone="bg-emerald-50 text-emerald-900" />
              <Tile
                icon={IconX}
                label={t.rejected}
                value={e.rejected ? `${e.rejected}${e.reason ? ` · ${e.reason}` : ''}` : 0}
                tone={e.rejected ? 'bg-red-50 text-red-900' : 'bg-slate-50 text-slate-500'}
              />
            </>
          ) : (
            <Tile icon={IconCheck} label={t.received} value={e.received} tone="col-span-2 bg-neel-50 text-neel-900" />
          )}
        </div>
      )}
      <p className="mt-3 text-lg font-semibold leading-snug text-slate-900">{pending.readback}</p>

      <div className={`mt-4 grid-cols-2 gap-3 ${dockButtons ? 'hidden lg:grid' : 'grid'}`}>
        <button
          type="button"
          onClick={() => onAnswer('yes')}
          className="inline-flex h-16 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-lg font-bold text-white shadow-md transition hover:bg-emerald-700 active:scale-[0.98]"
        >
          <IconCheck className="size-7" /> {w.yes}
        </button>
        <button
          type="button"
          onClick={() => onAnswer('no')}
          className="inline-flex h-16 items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white text-lg font-bold text-slate-700 transition hover:bg-slate-50 active:scale-[0.98]"
        >
          <IconX className="size-7" /> {w.no}
        </button>
      </div>
    </div>
  );
}

/** Big green "saved" card with what it earned. */
export function SavedCard({ message, last, onNew }) {
  const { state } = useStore();
  const w = workerUi(state.lang);
  return (
    <div className="w-full rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 text-left" role="status">
      <div className="flex items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white shadow">
          <IconCheck className="size-8" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xl font-bold text-emerald-900">{w.savedTitle}</p>
          {last?.flag && <p className="text-sm font-semibold text-amber-800">⚑ {w.flaggedOwner}</p>}
        </div>
        {last?.earned > 0 && <span className="text-2xl font-bold tabular-nums text-kesar-700">{w.earnedNow(rupees(last.earned))}</span>}
      </div>
      <p className="mt-2 text-base text-emerald-950">{message}</p>
      <button type="button" onClick={onNew} className={`${ui.btnSecondary} mt-3 h-11 w-full text-base`}>
        <IconMic className="size-5" /> {w.newEntry}
      </button>
    </div>
  );
}

/** Today's entries as cards (not a table), newest first; the latest can be undone. */
export function MyEntries({ tally, onUndo, busy }) {
  const { state, t } = useStore();
  const w = workerUi(state.lang);
  const { lang } = state;
  const entries = tally.entries;

  return (
    <section className={ui.card}>
      <header className={ui.cardHeader}>
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <IconHistory className="size-5 text-mor-600" /> {w.myEntries}
        </h2>
        <span className={`${ui.pill} bg-mor-50 text-mor-800`}>{entries.filter((e) => e.live).length}</span>
      </header>
      {!entries.length ? (
        <p className="p-4 text-base text-slate-500">{w.noEntries}</p>
      ) : (
        <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-y-auto">
          {entries.map((e, i) => {
            const design = e.productCode ? t.designCode(e.productCode) : localName(e.productName, lang);
            const what =
              e.type === 'work'
                ? [w.good(e.good), e.rejected ? w.rejected(e.rejected) : null].filter(Boolean).join(' · ')
                : e.type === 'receive'
                  ? w.received(e.received)
                  : e.type === 'sale'
                    ? `${e.qty} ${t.pieces}`
                    : '';
            const tone = e.type === 'work' ? 'bg-mor-100 text-mor-700' : e.type === 'receive' ? 'bg-neel-100 text-neel-700' : 'bg-kesar-100 text-kesar-700';
            return (
              <li key={e.id} className={`flex items-center gap-3 px-4 py-3 ${e.live || e.held ? '' : 'opacity-50'}`}>
                <span className={`grid size-10 shrink-0 place-items-center rounded-full ${tone}`}>
                  {e.type === 'receive' ? <IconBox className="size-5" /> : <IconLayers className="size-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-base font-bold text-slate-900 ${e.live || e.held ? '' : 'line-through'}`}>
                    {localName(e.stageName, lang) || t.types[e.type]} <span className="font-medium text-slate-500">· {design}</span>
                  </p>
                  <p className="truncate text-sm text-slate-600">
                    <span className="tabular-nums">{formatTime(e.ts)}</span> · {what}
                    {!e.live && !e.held && ` · ${w.cancelled}`}
                    {e.held && <span className="ml-1.5 rounded bg-amber-100 px-1.5 text-xs font-semibold text-amber-800">⏳ {joinUi(lang).heldTag}</span>}
                    {e.flag && e.live && <span className="ml-1.5 rounded bg-amber-100 px-1.5 text-xs font-semibold text-amber-800">⚑ {w.flagLabel[e.flag.code] ?? '⚑'}</span>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {e.earned > 0 && e.live && <span className="text-base font-bold tabular-nums text-kesar-700">₹{rupees(e.earned)}</span>}
                  {i === 0 && (e.live || e.held) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onUndo}
                      className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-40"
                    >
                      ↶ {w.undo}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Countdown shown while a clear voice entry is about to save itself. */
export function AutoSaveBar({ until, total, onCancel, onSaveNow }) {
  const { state } = useStore();
  const w = workerUi(state.lang);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, until - now);
  return (
    <div className="w-full">
      <style>{'@keyframes kt-shrink { from { width: 100% } to { width: 0% } }'}</style>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-lg font-bold text-emerald-800">{w.savingIn(Math.ceil(left / 1000))}</p>
        <p className="truncate text-xs text-slate-500">{w.savingHint}</p>
      </div>
      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-emerald-100">
        <div key={until} className="h-full rounded-full bg-emerald-500" style={{ animation: `kt-shrink ${Math.max(left, 0)}ms linear forwards` }} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-xl border-2 border-red-300 bg-white text-lg font-bold text-red-700 transition active:scale-[0.98]"
        >
          <IconX className="size-6" /> {w.cancel}
        </button>
        <button
          type="button"
          onClick={onSaveNow}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-lg font-bold text-white transition active:scale-[0.98]"
        >
          <IconCheck className="size-6" /> {w.saveNow}
        </button>
      </div>
    </div>
  );
}

/** Big yes / no for the thumb (phones). */
export function YesNoButtons({ onAnswer }) {
  const { state } = useStore();
  const w = workerUi(state.lang);
  return (
    <div className="grid w-full grid-cols-2 gap-3">
      <button
        type="button"
        onClick={() => onAnswer('yes')}
        className="inline-flex h-16 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-xl font-bold text-white shadow-md transition active:scale-[0.98]"
      >
        <IconCheck className="size-7" /> {w.yes}
      </button>
      <button
        type="button"
        onClick={() => onAnswer('no')}
        className="inline-flex h-16 items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white text-xl font-bold text-slate-700 transition active:scale-[0.98]"
      >
        <IconX className="size-7" /> {w.no}
      </button>
    </div>
  );
}
