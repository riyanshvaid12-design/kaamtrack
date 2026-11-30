// Owner dashboard "at a glance": key numbers, stage pipeline, order progress, alerts and a live voice feed.
// Read-only. Every number comes from the existing derivations (validate.js / business.js / sheets.js).
import { useEffect, useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { briefing, materialAlerts, readyStock } from '../../lib/business.js';
import { stageBalances, workEvents } from '../../lib/validate.js';
import { inPreset, disputeNotes, bottleneckNotes } from '../../lib/sheets.js';
import { qualityAlerts } from '../../lib/quality.js';
import { dashStrings } from '../../lib/i18nDashboard.js';
import { flaggedEntries } from '../../lib/workerStats.js';
import { IconAlert, IconBox, IconCheck, IconChevron, IconMic, IconSales, IconUsers } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

const n = new Intl.NumberFormat('en-IN');
const rupee = (v) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(v || 0)}`;
const rateOf = (stage) => (Number.isFinite(Number(stage?.rate)) ? Number(stage.rate) : 0);

const TONES = {
  neel: { icon: 'bg-neel-50 text-neel-700 ring-neel-100', bar: 'bg-neel-600' },
  mor: { icon: 'bg-mor-50 text-mor-700 ring-mor-100', bar: 'bg-mor-600' },
  kesar: { icon: 'bg-kesar-50 text-kesar-700 ring-kesar-100', bar: 'bg-kesar-500' },
  emerald: { icon: 'bg-emerald-50 text-emerald-700 ring-emerald-100', bar: 'bg-emerald-600' },
  red: { icon: 'bg-red-50 text-red-600 ring-red-100', bar: 'bg-red-500' },
  slate: { icon: 'bg-slate-100 text-slate-500 ring-slate-200', bar: 'bg-slate-400' },
};

function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function StatCard({ icon, label, value, hint, tone = 'neel' }) {
  const T = TONES[tone];
  return (
    <div className={`${ui.card} flex items-start gap-2.5 px-3 py-3 sm:gap-3 sm:px-4 sm:py-3.5`}>
      <span className={`grid size-9 shrink-0 place-items-center rounded-lg ring-1 ${T.icon}`}>{icon}</span>
      <div className="min-w-0">
        <p className="truncate text-xs font-medium text-slate-500">{label}</p>
        <p className="mt-0.5 truncate text-xl font-semibold tabular-nums tracking-tight text-slate-900 sm:text-2xl">{value}</p>
        {hint && <p className="mt-0.5 truncate text-xs text-slate-400">{hint}</p>}
      </div>
    </div>
  );
}

function Card({ title, desc, right, children, className = '' }) {
  return (
    <section className={`${ui.card} min-w-0 ${className}`}>
      <header className={ui.cardHeader}>
        <div className="min-w-0">
          <h2 className={ui.cardTitle}>{title}</h2>
          {desc && <p className="mt-0.5 text-xs text-slate-500">{desc}</p>}
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

const safeStock = (state) => {
  try {
    return readyStock(state);
  } catch {
    return [];
  }
};

/** One product's stages as a left-to-right chain of boxes. */
function Pipeline({ product, ledger, lang, D, inStock = null }) {
  const rows = stageBalances(ledger, product);
  const cells = rows.map((r, i) => ({
    id: r.stage.id,
    name: localName(r.stage, lang),
    waiting: i === 0 ? r.available : r.available + r.awaiting,
    done: r.good,
  }));
  const neckIdx = cells.reduce((best, c, i) => (i > 0 && c.waiting > 0 && (best < 0 || c.waiting > cells[best].waiting) ? i : best), -1);
  const max = Math.max(1, ...cells.map((c) => c.waiting));
  const finished = rows.length ? rows[rows.length - 1].good : 0;
  const pct = product.targetQty ? Math.min(100, Math.round((finished / product.targetQty) * 100)) : 0;

  return (
    <div className="px-4 py-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[13px] font-semibold text-slate-800">
          {localName(product, lang)}
          {product.code && <span className="ml-1.5 font-normal text-slate-400">#{product.code}</span>}
        </p>
        <p className="text-xs tabular-nums text-slate-500">
          {D.finished}: <span className="font-semibold text-emerald-700">{n.format(finished)}</span> / {n.format(product.targetQty)} ({pct}%)
        </p>
      </div>
      <div className="-mx-1 flex items-stretch gap-1 overflow-x-auto px-1 pb-1">
        {cells.map((c, i) => {
          const neck = i === neckIdx;
          return (
            <div key={c.id} className="flex min-w-[5.5rem] flex-1 items-center gap-1">
              {i > 0 && <IconChevron className="size-3 shrink-0 text-slate-300" />}
              <div
                className={`min-w-0 flex-1 rounded-md border px-2 py-1.5 ${
                  neck ? 'border-kesar-300 bg-kesar-50 ring-2 ring-kesar-100' : 'border-slate-200 bg-white'
                }`}
              >
                <p className={`truncate text-[11px] font-semibold ${neck ? 'text-kesar-800' : 'text-slate-600'}`} title={c.name}>
                  {c.name}
                </p>
                <p className={`text-lg font-semibold tabular-nums leading-tight ${c.waiting ? 'text-slate-900' : 'text-slate-300'}`}>
                  {n.format(c.waiting)}
                </p>
                <p className="truncate text-[10px] text-slate-400">
                  {i === 0 ? D.notStarted : D.waiting} · {n.format(c.done)} {D.done}
                </p>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100">
                  <div className={`h-full rounded-full ${neck ? 'bg-kesar-500' : 'bg-neel-500'}`} style={{ width: `${(c.waiting / max) * 100}%` }} />
                </div>
              </div>
            </div>
          );
        })}
        <div className="flex min-w-[5rem] flex-1 items-center gap-1">
          <IconChevron className="size-3 shrink-0 text-slate-300" />
          <div className="min-w-0 flex-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1.5">
            <p className="text-[11px] font-semibold text-emerald-800">{D.finished}</p>
            <p className="text-lg font-semibold tabular-nums leading-tight text-emerald-700">{n.format(finished)}</p>
            {inStock != null ? (
              // Finished pieces sit in the godown until sold: the real stock you can sell now.
              <p className="mt-0.5 text-[10px] font-semibold text-emerald-800" title={D.inGodownHint}>
                {D.inGodown}: <span className="tabular-nums">{n.format(inStock)}</span>
              </p>
            ) : (
              <IconCheck className="size-3.5 text-emerald-500" />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function OrderRow({ o, D }) {
  const made = Math.min(o.qty, o.made);
  const deliveredPct = o.qty ? (Math.min(o.qty, o.delivered) / o.qty) * 100 : 0;
  const readyPct = o.qty ? (Math.max(0, made - o.delivered) / o.qty) * 100 : 0;
  return (
    <li className="px-4 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="min-w-0 truncate text-[13px] font-medium text-slate-800">
          #{o.number} · {o.customer}
          <span className="ml-1.5 font-normal text-slate-400">{o.product}</span>
        </p>
        <p className="flex items-center gap-2 text-xs tabular-nums text-slate-500">
          <span>
            {n.format(made)}/{n.format(o.qty)} · {o.pct}%
          </span>
          {o.overdue ? (
            <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-700 ring-1 ring-red-200">{D.overdue}</span>
          ) : o.behind ? (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200">
              {D.behind}
              {o.behindDays ? ` ${D.daysShort(o.behindDays)}` : ''} · {D.due} {o.due}
            </span>
          ) : (
            o.due && <span className="text-slate-400">{D.due} {o.due}</span>
          )}
        </p>
      </div>
      <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full bg-emerald-600" style={{ width: `${deliveredPct}%` }} />
        <div className="h-full bg-mor-400" style={{ width: `${readyPct}%` }} />
      </div>
    </li>
  );
}

function feedLine(e, state, D) {
  const { lang, products } = state;
  const product = products.find((p) => p.id === e.productId);
  const stage = product?.stages.find((s) => s.id === e.stageId);
  const pName = localName(product ?? e.productName, lang);
  const sName = localName(stage ?? e.stageName, lang);
  if (e.type === 'work') return { text: D.work(e.good, e.rejected, sName, pName), tone: e.rejected ? 'kesar' : 'mor' };
  if (e.type === 'receive') return { text: D.receive(e.received, e.shortfall, sName), tone: e.shortfall ? 'red' : 'neel' };
  if (e.type === 'sale') return { text: D.sale(e.qty, pName, rupee(e.amount), e.party), tone: 'emerald' };
  if (e.type === 'reversal') return { text: D.reversal, tone: 'slate' };
  return null;
}

function VoiceFeed({ state, D, now }) {
  const reversed = new Set(state.ledger.filter((e) => e.type === 'reversal').map((e) => e.reverses));
  const items = state.ledger
    .slice(-40)
    .reverse()
    .map((e) => ({ e, line: feedLine(e, state, D) }))
    .filter((x) => x.line)
    .slice(0, 10);

  return (
    <Card
      title={D.feedTitle}
      desc={D.feedDesc}
      right={
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
          </span>
          {D.live}
        </span>
      }
    >
      {items.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-slate-400">{D.feedEmpty}</p>
      ) : (
        <ul className="max-h-[26rem] divide-y divide-slate-100 overflow-y-auto">
          {items.map(({ e, line }, i) => {
            const worker = state.workers.find((w) => w.id === e.workerId);
            const who = localName(worker ?? e.workerName, state.lang) || (e.workerId ? `#${e.workerId}` : '');
            const raw = String(e.raw ?? '').replace(/^\[[^\]]*\]$/, '');
            const gone = reversed.has(e.id);
            return (
              <li key={e.id} className={`flex gap-3 px-4 py-2.5 ${i === 0 ? 'bg-mor-50/40' : ''}`}>
                <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ring-1 ${TONES[line.tone].icon}`}>
                  <IconMic className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                    <span className="font-semibold text-slate-700">{who}</span>
                    <span className="text-slate-400">{D.ago(Math.max(0, Math.floor((now - e.ts) / 60000)))}</span>
                  </p>
                  <p className={`text-[13px] ${gone ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                    {line.text}
                    {gone && <span className="ml-1.5 text-xs no-underline">({D.cancelled})</span>}
                  </p>
                  {raw && <p className="mt-0.5 truncate text-xs italic text-slate-400">“{raw}”</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Entries a worker confirmed despite a warning (unusual count, many rejects, duplicate). */
function ToCheck({ items, state, D, now }) {
  return (
    <Card
      title={D.checkTitle}
      desc={D.checkDesc}
      right={<span className="rounded-full bg-kesar-50 px-2 py-0.5 text-[11px] font-semibold text-kesar-800 ring-1 ring-kesar-200">{items.length}</span>}
    >
      <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
        {items.map((e) => {
          const worker = state.workers.find((w) => w.id === e.workerId);
          const who = localName(worker ?? e.workerName, state.lang) || (e.workerId ? `#${e.workerId}` : '');
          const line = feedLine(e, state, D);
          return (
            <li key={e.id} className="flex gap-2.5 px-4 py-2.5">
              <IconAlert className="mt-0.5 size-4 shrink-0 text-kesar-600" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                  <span className="font-semibold text-slate-700">{who}</span>
                  <span className="text-slate-400">{D.ago(Math.max(0, Math.floor((now - e.ts) / 60000)))}</span>
                </p>
                {line && <p className="text-[13px] text-slate-800">{line.text}</p>}
                <p className="mt-0.5 text-xs font-medium text-kesar-800">{D.flagReason(e.flag)}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export default function DashboardOverview() {
  const { state, t } = useStore();
  const { lang } = state;
  const D = dashStrings(lang);
  const now = useNow();
  const b = briefing(state, 'today', lang);
  const stockById = new Map(safeStock(state).map((r) => [r.productId, r.ready]));

  // Wages earned today: good pieces × that stage's rate (same rule as the workers sheet).
  const stageByKey = new Map(state.products.flatMap((p) => p.stages.map((s) => [`${p.id}/${s.id}`, s])));
  const today = inPreset(workEvents(state.ledger), 'today');
  const wagesToday = today.reduce((a, e) => a + e.good * rateOf(stageByKey.get(`${e.productId}/${e.stageId}`)), 0);

  const alerts = [
    ...disputeNotes(state, t),
    ...b.orders.filter((o) => o.overdue).map((o) => ({ tone: 'dispute', text: D.overdueOrder(o.number, o.customer) })),
    ...b.orders.filter((o) => o.behind).map((o) => ({ tone: 'warn', text: D.behindOrder(o.number, o.customer, o.behindDays, o.daysLeft) })),
    ...bottleneckNotes(state, t).filter((x) => x.tone !== 'ok'),
    ...b.ready.filter((r) => r.ready <= 0).map((r) => ({ tone: 'warn', text: D.outOfStock(r.product) })),
    ...materialAlerts(state, lang), // raw material short / running low for open orders
    ...qualityAlerts(state, new Date(), lang), // stuck lots, reject spikes
  ];
  const flagged = flaggedEntries(state.ledger).slice().reverse();
  const attention = alerts.length + flagged.length;
  const serious = alerts.filter((a) => a.tone === 'dispute').length;
  const openOrders = b.orders.filter((o) => o.status !== 'delivered');
  const products = state.products.filter((p) => p.stages?.length);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard icon={<IconUsers className="size-4.5" />} tone="mor" label={D.kOutput} value={n.format(b.piecesMade)} hint={D.kOutputHint(b.activeWorkers, b.workers)} />
        <StatCard icon={<IconBox className="size-4.5" />} tone="neel" label={D.kReady} value={rupee(b.readyValue)} hint={D.kReadyHint(n.format(b.readyTotal))} />
        <StatCard icon={<IconSales className="size-4.5" />} tone="emerald" label={D.kSales} value={rupee(b.revenue)} hint={D.kSalesHint(n.format(b.salesQty))} />
        <StatCard icon={<span className="text-base font-bold leading-none">₹</span>} tone="kesar" label={D.kWages} value={rupee(wagesToday)} hint={D.kWagesHint(n.format(b.rejected))} />
        <div className="col-span-2 md:col-span-1">
          <StatCard
            icon={attention ? <IconAlert className="size-4.5" /> : <IconCheck className="size-4.5" />}
            tone={serious ? 'red' : attention ? 'kesar' : 'emerald'}
            label={D.kAlerts}
            value={n.format(attention)}
            hint={D.kAlertsHint(attention)}
          />
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="min-w-0 space-y-5 xl:col-span-2">
          {products.length > 0 && (
            <Card title={D.pipeTitle} desc={D.pipeDesc}>
              <div className="divide-y divide-slate-100">
                {products.map((p) => (
                  <Pipeline key={p.id} product={p} ledger={state.ledger} lang={lang} D={D} inStock={stockById.get(p.id) ?? null} />
                ))}
              </div>
            </Card>
          )}

          <Card title={D.ordersTitle} desc={D.ordersDesc}>
            {b.orders.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-slate-400">{D.noOrders}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {[...openOrders, ...b.orders.filter((o) => o.status === 'delivered')].map((o) => (
                  <OrderRow key={o.id} o={o} D={D} />
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-5">
          <Card title={D.alertsTitle}>
            {alerts.length === 0 ? (
              <p className="flex items-center gap-2 px-4 py-4 text-[13px] text-emerald-700">
                <IconCheck className="size-4" />
                {D.allGood}
              </p>
            ) : (
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                {alerts.map((a, i) => (
                  <li key={i} className="flex items-start gap-2.5 px-4 py-2 text-[13px]">
                    <IconAlert className={`mt-0.5 size-4 shrink-0 ${a.tone === 'dispute' ? 'text-red-500' : 'text-amber-500'}`} />
                    <span className={a.tone === 'dispute' ? 'font-medium text-red-800' : 'text-slate-700'}>{a.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {flagged.length > 0 && <ToCheck items={flagged} state={state} D={D} now={now} />}

          <VoiceFeed state={state} D={D} now={now} />
        </div>
      </div>
    </div>
  );
}
