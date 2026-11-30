// Report "sheets" as plain data, rendered by the shared DataTable and exported as CSV from it.
// Everything here is rebuilt from the append-only ledger on every render.
//   section: { title?, columns, rows, total?: (visibleRows) => totalRow }
//   column:  { key, label, type: 'text'|'int'|'money'|'pct', group?, input?, options? }
//   row:     { [key]: value, _flag?: 'warn' | 'muted' }
import { localName } from './i18n.js';
import { bottleneckOf, disputes, effectiveEvents, finishedCount, flowRows, reconcile, stageBalances, workEvents } from './validate.js';
import { openingOf, soldQty } from './business.js';
import { stockStrings } from './i18nStock.js';

// ---------- dates & ranges (local time) ----------
const pad = (n) => String(n).padStart(2, '0');
export const toDateInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayInput = () => toDateInput(new Date());
export const formatTime = (ts) => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const formatStamp = (ts) => `${toDateInput(new Date(ts))} ${formatTime(ts)}`;

/** Filter events by a preset: 'today' | 'week' | 'month' | 'all'. */
export function inPreset(events, preset, now = new Date()) {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const from =
    preset === 'today' ? dayStart
    : preset === 'week' ? dayStart - 6 * 86400000
    : preset === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    : -Infinity;
  return events.filter((e) => e.ts >= from);
}

// ---------- number formatting ----------
const intFmt = new Intl.NumberFormat('en-IN');
const moneyFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
// 'flag' = a count that is normally 0 and is highlighted when not (e.g. disputed pieces).
export const isNumeric = (type) => type === 'int' || type === 'money' || type === 'pct' || type === 'flag';
export function formatCell(value, type) {
  if (value == null || value === '') return '';
  if (type === 'int' || type === 'flag') return intFmt.format(value);
  if (type === 'money') return `₹${moneyFmt.format(value)}`;
  if (type === 'pct') return `${value}%`;
  return String(value);
}

const rateOf = (stage) => (Number.isFinite(Number(stage?.rate)) ? Number(stage.rate) : 0);
export const sum = (rows, key) => rows.reduce((n, r) => n + (Number(r[key]) || 0), 0);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const sumKeys = (rows, keys) => Object.fromEntries(keys.map((k) => [k, sum(rows, k)]));


// ---------- Stage flow (ONE builder for the worker board, stock-by-stage and per-stage) ----------
/**
 * Rows reconcile both ways: received = good + rejected + waiting; good = passed on + in handover + disputed.
 * opts.withProduct adds a grouped product column (owner sheets); opts.withMoney adds rate & wages.
 */
export function flowSheet(state, t, products, { withProduct = false, withMoney = false } = {}) {
  const { ledger, lang } = state;
  const c = t.col;
  const rows = products
    .filter((p) => p.stages.length)
    .flatMap((p) => {
      const neck = bottleneckOf(ledger, p);
      return flowRows(ledger, p).map((r) => ({
        id: `${p.id}/${r.stage.id}`,
        product: localName(p, lang) || t.untitled,
        no: r.index + 1,
        stage: localName(r.stage, lang),
        received: r.received,
        good: r.good,
        rejected: r.rejected,
        passedOn: r.passedOn,
        inHandover: r.inHandover,
        waiting: r.waiting,
        disputed: r.disputed,
        rate: rateOf(r.stage),
        wages: r.good * rateOf(r.stage),
        _flag: neck?.stage.id === r.stage.id ? 'warn' : undefined,
      }));
    });
  const columns = [
    ...(withProduct ? [{ key: 'product', label: c.product, type: 'text', group: true }] : []),
    { key: 'no', label: c.no, type: 'int', width: 'w-12' },
    { key: 'stage', label: c.stage, type: 'text' },
    { key: 'received', label: c.receivedIn, type: 'int' },
    { key: 'good', label: c.goodDone, type: 'int' },
    { key: 'rejected', label: c.rejected, type: 'int' },
    { key: 'passedOn', label: c.passedOn, type: 'int' },
    { key: 'inHandover', label: c.inHandover, type: 'int' },
    { key: 'waiting', label: c.waitingHere, type: 'int' },
    { key: 'disputed', label: c.disputed, type: 'flag' },
    ...(withMoney
      ? [
          { key: 'rate', label: c.rate, type: 'money' },
          { key: 'wages', label: c.wages, type: 'money' },
        ]
      : []),
  ];
  return {
    columns,
    rows,
    // Summing "received"/"good" across stages would double count, so totals show only where pieces ARE.
    total: (rs) => ({
      [withProduct ? 'product' : 'stage']: c.total,
      ...sumKeys(rs, ['rejected', 'inHandover', 'waiting', 'disputed', ...(withMoney ? ['wages'] : [])]),
    }),
    reconciliation: products.filter((p) => p.stages.length).map((p) => ({ product: p, ...reconcile(ledger, p) })),
  };
}

/** "Order 200 = 121 waiting + 70 in handover + 5 rejected + 4 disputed + 0 finished ✓" */
export function reconcileNotes(state, t, products) {
  return products
    .filter((p) => p.stages.length)
    .map((p) => {
      const r = reconcile(state.ledger, p);
      return { tone: r.ok ? 'ok' : 'dispute', text: t.reconcile({ ...r, product: localName(p, state.lang) }) };
    });
}

// ---------- Stock ----------
function stockSummaryRows(state, t) {
  const { ledger, products, sales, lang } = state;
  return products
    .filter((p) => p.stages.length)
    .map((p) => {
      const rows = stageBalances(ledger, p);
      const finished = finishedCount(ledger, p);
      const sold = soldQty({ ...state, sales: sales ?? [] }, p.id); // owner-entered + spoken sales
      return {
        id: p.id,
        product: localName(p, lang) || t?.untitled || '',
        target: p.targetQty,
        notStarted: rows[0]?.available ?? 0,
        awaiting: sum(rows, 'awaiting'),
        inProcess: rows.slice(1).reduce((n, r) => n + r.available, 0),
        rejected: sum(rows, 'rejected'),
        disputed: sum(rows, 'disputed'),
        finished,
        sold,
        inStock: openingOf(p) + finished - sold,
        progress: pct(finished, p.targetQty),
      };
    });
}

export function kpis(state) {
  const stock = stockSummaryRows(state);
  const today = inPreset(workEvents(state.ledger), 'today');
  return {
    target: sum(stock, 'target'),
    inProcess: sum(stock, 'inProcess'),
    awaiting: sum(stock, 'awaiting'),
    finished: sum(stock, 'finished'),
    inStock: sum(stock, 'inStock'),
    rejected: sum(stock, 'rejected'),
    activeToday: new Set(today.map((e) => e.workerId)).size,
    workers: state.workers.length,
    todayPieces: sum(today, 'good'),
    products: state.products.length,
  };
}

export function stockSheet(state, t) {
  const { products } = state;
  const c = t.col;
  const byStage = flowSheet(state, t, products, { withProduct: true });

  const summaryKeys = ['target', 'notStarted', 'awaiting', 'inProcess', 'rejected', 'disputed', 'finished', 'sold', 'inStock'];
  return {
    notes: [...disputeNotes(state, t), ...bottleneckNotes(state, t)],
    summary: {
      title: t.stockSummary,
      columns: [
        { key: 'product', label: c.product, type: 'text' },
        { key: 'target', label: c.target, type: 'int' },
        { key: 'notStarted', label: c.notStarted, type: 'int' },
        { key: 'awaiting', label: c.awaiting, type: 'int' },
        { key: 'inProcess', label: c.inProcess, type: 'int' },
        { key: 'rejected', label: c.rejected, type: 'int' },
        { key: 'disputed', label: c.disputed, type: 'int' },
        { key: 'finished', label: c.finished, type: 'int' },
        { key: 'sold', label: c.sold, type: 'int' },
        { key: 'inStock', label: c.inStock, type: 'int' },
        { key: 'progress', label: c.progress, type: 'pct' },
      ],
      rows: stockSummaryRows(state, t),
      total: (rows) => ({
        product: c.total,
        ...sumKeys(rows, summaryKeys),
        progress: pct(sum(rows, 'finished'), sum(rows, 'target')),
      }),
    },
    byStage: { title: t.stockByStage, ...byStage },
  };
}

export function bottleneckNotes(state, t) {
  const notes = state.products
    .map((p) => ({ p, neck: bottleneckOf(state.ledger, p) }))
    .filter((x) => x.neck)
    .sort((a, b) => b.neck.waiting - a.neck.waiting)
    .map(({ p, neck }) => ({
      tone: 'warn',
      text: t.bottleneck(localName(p, state.lang), localName(neck.stage, state.lang), neck.waiting),
    }));
  return notes.length || !state.ledger.length ? notes : [{ tone: 'ok', text: t.noBottleneck }];
}

/** One alert per short receipt — never silently absorbed. */
export function disputeNotes(state, t) {
  const { lang, products, workers } = state;
  return disputes(state.ledger)
    .slice()
    .reverse()
    .map((e) => {
      const product = products.find((p) => p.id === e.productId);
      const stage = product?.stages.find((s) => s.id === e.stageId);
      const worker = workers.find((w) => w.id === e.workerId);
      return {
        tone: 'dispute',
        text: t.dispute({
          product: localName(product ?? e.productName, lang),
          stage: localName(stage ?? e.stageName, lang),
          sent: e.received + e.shortfall,
          got: e.received,
          worker: `${localName(worker ?? e.workerName, lang)} #${e.workerId}`,
          time: formatStamp(e.ts),
        }),
      };
    });
}

// ---------- Per-worker ----------
export function workerSheet(state, t, preset) {
  const { workers, products, lang } = state;
  const entries = inPreset(workEvents(state.ledger), preset);
  const stageByKey = new Map(products.flatMap((p) => p.stages.map((s) => [`${p.id}/${s.id}`, s])));

  const rows = new Map(
    workers.map((w) => [w.id, { id: w.id, worker: localName(w, lang), reports: 0, good: 0, rejected: 0, wages: 0 }]),
  );
  for (const e of entries) {
    if (!rows.has(e.workerId)) {
      rows.set(e.workerId, { id: e.workerId, worker: localName(e.workerName, lang), reports: 0, good: 0, rejected: 0, wages: 0 });
    }
    const r = rows.get(e.workerId);
    r.reports += 1;
    r.good += e.good;
    r.rejected += e.rejected;
    r.wages += e.good * rateOf(stageByKey.get(`${e.productId}/${e.stageId}`)); // paid on good pieces
  }
  const c = t.col;
  return {
    columns: [
      { key: 'id', label: c.id, type: 'int' },
      { key: 'worker', label: c.worker, type: 'text' },
      { key: 'reports', label: c.reports, type: 'int' },
      { key: 'good', label: c.good, type: 'int' },
      { key: 'rejected', label: c.rejected, type: 'int' },
      { key: 'wages', label: c.wages, type: 'money' },
    ],
    rows: [...rows.values()].sort((a, b) => b.good - a.good || a.id - b.id),
    total: (rs) => ({ worker: c.total, ...sumKeys(rs, ['reports', 'good', 'rejected', 'wages']) }),
  };
}

// ---------- Per-stage ----------
export function stageSheet(state, t) {
  return {
    notes: [...disputeNotes(state, t), ...bottleneckNotes(state, t)],
    ...flowSheet(state, t, state.products, { withProduct: true, withMoney: true }),
  };
}

// ---------- Audit (the full, untouched ledger) ----------
const shortRef = (id) => String(id).slice(-5).toUpperCase();

export function auditSheet(state, t) {
  const { ledger, lang } = state;
  const c = t.col;
  const reversedBy = new Map(ledger.filter((e) => e.type === 'reversal').map((e) => [e.reverses, e]));
  const live = new Set(effectiveEvents(ledger).map((e) => e.id));
  const rows = ledger
    .slice()
    .reverse()
    .map((e) => {
      const rev = reversedBy.get(e.id);
      return {
        id: e.id,
        ref: shortRef(e.id),
        time: formatStamp(e.ts),
        type: t.types[e.type] ?? (e.type === 'sale' ? stockStrings(lang).saleType : e.type === 'wage-approval' ? stockStrings(lang).approve : e.type === 'wage-paid' ? stockStrings(lang).markPaid : e.type),
        worker: `${localName(e.workerName, lang)} #${e.workerId}`,
        design: e.productCode ? t.designCode(e.productCode) : localName(e.productName, lang),
        stage: localName(e.stageName, lang),
        good: e.type === 'work' ? e.good : '',
        rejected: e.type === 'work' && e.rejected ? e.rejected : '',
        received: e.type === 'receive' ? e.received : '',
        disputed: e.type === 'receive' && e.shortfall ? e.shortfall : '',
        reason:
          e.type === 'sale'
            ? `${e.qty} × ₹${e.price ?? 0}${e.party ? ` → ${e.party}` : ''}`
            : e.type === 'wage-approval' || e.type === 'wage-paid'
              ? `#${e.payee} · ${e.from} – ${e.to} · ${e.pieces} · ₹${e.amount}`
              : e.reason || '',
        status:
          e.type === 'reversal' ? `↩ ${shortRef(e.reverses)}` : rev ? `${t.reversedTag} (${shortRef(rev.id)})` : '',
        raw: e.raw || '',
        device: e.device || '',
        _flag: e.type === 'reversal' || !live.has(e.id) ? 'muted' : e.type === 'receive' && e.shortfall ? 'warn' : undefined,
      };
    });
  return {
    columns: [
      { key: 'ref', label: '#', type: 'text' },
      { key: 'time', label: c.time, type: 'text' },
      { key: 'type', label: c.type, type: 'text' },
      { key: 'worker', label: c.worker, type: 'text' },
      { key: 'design', label: c.design, type: 'text' },
      { key: 'stage', label: c.stage, type: 'text' },
      { key: 'good', label: c.good, type: 'int' },
      { key: 'rejected', label: c.rejected, type: 'int' },
      { key: 'received', label: c.received, type: 'int' },
      { key: 'disputed', label: c.disputed, type: 'int' },
      { key: 'reason', label: c.reason, type: 'text' },
      { key: 'status', label: c.status, type: 'text' },
      { key: 'raw', label: c.raw, type: 'text' },
      { key: 'device', label: c.device, type: 'text' },
    ],
    rows,
  };
}

// ---------- Sales / purchases (owner-entered) ----------
export const rowAmount = (r) => (Number(r.qty) || 0) * (Number(r.rate) || 0);

const unitOptions = ['kg', 'meter', 'piece', 'litre', 'roll', 'box'].map((u) => ({ value: u, label: u }));

export function enteredColumns(t, kind, productOptions, lang = 'hi') {
  const c = t.col;
  return [
    { key: 'date', label: c.date, type: 'text', input: 'date', width: 'w-40' },
    { key: 'party', label: kind === 'sales' ? c.customer : c.supplier, type: 'text', input: 'text' },
    kind === 'sales'
      ? { key: 'productId', label: c.product, type: 'text', input: 'select', options: productOptions }
      : { key: 'item', label: c.item, type: 'text', input: 'text' },
    { key: 'qty', label: c.qty, type: 'int', input: 'number', width: 'w-28' },
    ...(kind === 'sales' ? [] : [{ key: 'unit', label: stockStrings(lang).col.unit, type: 'text', input: 'select', options: unitOptions, width: 'w-28' }]),
    { key: 'rate', label: c.rate, type: 'money', input: 'number', width: 'w-32' },
    { key: 'amount', label: c.amount, type: 'money', width: 'w-36' },
  ];
}

// ---------- CSV ----------
function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Raw numbers (not ₹-formatted) so Excel can sum them. */
export function toCsv({ title, columns, rows, total }) {
  const lines = [];
  if (title) lines.push(csvCell(title), '');
  lines.push(columns.map((c) => csvCell(c.label)).join(','));
  for (const r of [...rows, ...(total ? [total] : [])]) lines.push(columns.map((c) => csvCell(r[c.key])).join(','));
  return lines.join('\r\n');
}

export function downloadCsv(text, filename) {
  const blob = new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
