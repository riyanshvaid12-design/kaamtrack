// Stock, sales, purchases and orders — pure functions shared by the browser AND the Node server
// (no React, no DOM). Everything is rebuilt from the setup + the append-only ledger on every call.
//
//   ready stock (per design) = openingStock + finished at the last stage − sold
//   sold                     = owner-entered sales rows (state.sales) + voice "sale" ledger events
//   raw material             = owner-entered purchases (state.purchases), grouped by item + unit
//   order status             = derived, never stored: 'in-production' | 'complete' | 'delivered'
//
// Ledger event added here:
//   sale { productId, qty, price, amount, party, orderId?, sizeId? }   finished pieces sold (voice)
//
// Sizes (src/lib/sizes.js): a design may list sizes, each with its own price and opening stock.
// Ready stock is then also kept per size; entries without a size count in a "no size" bucket.
import { bottleneckOf, disputes, effectiveEvents, finishedCount, stageBalances, workEvents } from './validate.js';
import { sizeById, sizeList, sizePrice } from './sizes.js';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pad = (n) => String(n).padStart(2, '0');
export const dateOf = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const nameOf = (thing, lang = 'hi') => {
  const n = thing?.name ?? thing;
  if (!n || typeof n !== 'object') return '';
  return n[lang] || n.en || n.hi || '';
};

/** Start of a range preset, in local time: 'today' | 'yesterday' | 'week' | 'month' | 'all'. */
export function rangeStart(preset, now = new Date()) {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (preset === 'today') return dayStart;
  if (preset === 'yesterday') return dayStart - 86400000;
  if (preset === 'week') return dayStart - 6 * 86400000;
  if (preset === 'month') return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  return -Infinity;
}
function rangeEnd(preset, now = new Date()) {
  return preset === 'yesterday' ? new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() : Infinity;
}
/** A sheet row's 'YYYY-MM-DD' as a local-midnight timestamp. */
const rowTs = (date) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : 0;
};
const inRange = (ts, preset, now) => ts >= rangeStart(preset, now) && ts < rangeEnd(preset, now);

// ---------- catalogue ----------
export const priceOf = (product) => num(product?.price);
export const openingOf = (product) => Math.max(0, Math.floor(num(product?.openingStock)));

// ---------- sales ----------
/** Voice sales still in force (not reversed). */
export const saleEvents = (ledger) => effectiveEvents(ledger ?? []).filter((e) => e.type === 'sale');

/** Every sale, owner-entered and spoken, in one shape, newest first. */
export function allSales(state) {
  const sheet = (state.sales ?? [])
    .filter((r) => r.productId && num(r.qty) > 0)
    .map((r) => {
      const qty = num(r.qty);
      const product = state.products?.find((p) => p.id === r.productId);
      const sizeId = sizeById(product, r.sizeId) ? r.sizeId : null;
      const rate = r.rate === '' || r.rate == null ? sizePrice(product, sizeId) : num(r.rate);
      return {
        id: r.id,
        ts: rowTs(r.date),
        date: r.date ?? '',
        party: r.party ?? '',
        productId: r.productId,
        sizeId,
        orderId: r.orderId ?? null,
        qty,
        rate,
        amount: qty * rate,
        source: 'sheet',
      };
    });
  const voice = saleEvents(state.ledger).map((e) => ({
    id: e.id,
    ts: e.ts,
    date: dateOf(e.ts),
    party: e.party ?? '',
    productId: e.productId,
    sizeId: e.sizeId ?? null,
    orderId: e.orderId ?? null,
    qty: num(e.qty),
    rate: num(e.price),
    amount: num(e.amount ?? num(e.qty) * num(e.price)),
    source: 'voice',
    workerId: e.workerId,
  }));
  return [...sheet, ...voice].sort((a, b) => b.ts - a.ts);
}

export function salesIn(state, preset = 'all', now = new Date()) {
  return allSales(state).filter((s) => inRange(s.ts, preset, now));
}

// ---------- ready (finished) stock ----------
export function soldQty(state, productId) {
  return allSales(state)
    .filter((s) => s.productId === productId)
    .reduce((n, s) => n + s.qty, 0);
}

/**
 * One row per design: opening + finished − sold = ready.
 * A design with sizes also gets bySize: [{ sizeId, label, opening, finished, sold, ready, price }],
 * with sizeId null for pieces that have no size (older entries, the design's own opening stock).
 */
export function readyStock(state) {
  const sales = allSales(state);
  return (state.products ?? []).map((p) => {
    const finished = p.stages?.length ? finishedCount(state.ledger ?? [], p) : 0;
    const sizes = sizeList(p);
    const opening = openingOf(p) + sizes.reduce((n, z) => n + openingOf(z), 0);
    const mine = sales.filter((x) => x.productId === p.id);
    const sold = mine.reduce((n, x) => n + x.qty, 0);
    const row = { productId: p.id, product: p, code: p.code ?? '', opening, finished, sold, ready: opening + finished - sold, price: priceOf(p) };
    if (!sizes.length) return row;
    const last = p.stages?.at(-1)?.id;
    const doneAtLast = workEvents(state.ledger ?? []).filter((e) => e.productId === p.id && e.stageId === last);
    const bucket = (sizeId, label, open, price) => {
      const made = doneAtLast.filter((e) => (e.sizeId ?? null) === sizeId).reduce((n, e) => n + e.good, 0);
      const out = mine.filter((x) => (x.sizeId ?? null) === sizeId).reduce((n, x) => n + x.qty, 0);
      return { sizeId, label, opening: open, finished: made, sold: out, ready: open + made - out, price };
    };
    const bySize = sizes.map((z) => bucket(z.id, z.label, openingOf(z), sizePrice(p, z.id)));
    // Pieces with no size, or with a size that was since removed from the design.
    const known = new Set(sizes.map((z) => z.id));
    const loose = {
      sizeId: null,
      label: '',
      opening: openingOf(p),
      finished: doneAtLast.filter((e) => !known.has(e.sizeId)).reduce((n, e) => n + e.good, 0),
      sold: mine.filter((x) => !known.has(x.sizeId)).reduce((n, x) => n + x.qty, 0),
      price: priceOf(p),
    };
    loose.ready = loose.opening + loose.finished - loose.sold;
    if (loose.opening || loose.finished || loose.sold) bySize.push(loose);
    return { ...row, bySize };
  });
}
export const readyOf = (state, productId) => readyStock(state).find((r) => r.productId === productId)?.ready ?? 0;
/** Ready pieces of one size of a design (sizeId null → the pieces with no size). */
export const sizeReadyOf = (state, productId, sizeId) =>
  readyStock(state).find((r) => r.productId === productId)?.bySize?.find((b) => b.sizeId === (sizeId ?? null))?.ready ?? 0;

/** Work in progress per stage, per design (pieces waiting at a stage + in handover to it). */
export function wipByStage(state, lang = 'hi') {
  return (state.products ?? [])
    .filter((p) => p.stages?.length)
    .map((p) => {
      const rows = stageBalances(state.ledger ?? [], p);
      return {
        productId: p.id,
        product: nameOf(p, lang),
        stages: rows.map((r) => ({
          stageId: r.stage.id,
          stage: nameOf(r.stage, lang),
          waiting: r.available,
          inHandover: r.awaiting,
          good: r.good,
          rejected: r.rejected,
        })),
        total: rows.slice(1).reduce((n, r) => n + r.available + r.awaiting, 0) + (rows[0]?.available ?? 0),
      };
    });
}

// ---------- raw material (purchases) ----------
export function purchaseRows(state) {
  return (state.purchases ?? [])
    .filter((r) => (r.item ?? '').trim() && num(r.qty) > 0)
    .map((r) => ({ ...r, ts: rowTs(r.date), qty: num(r.qty), rate: num(r.rate), amount: num(r.qty) * num(r.rate), unit: r.unit || '' }));
}

/**
 * Raw-material purchase orders (setup.purchaseOrders: { id, number, item, unit, qty, rate, party, date, due, cancelled? }).
 * Receiving goods adds a normal purchase row with poId, so stock goes up only when the goods arrive.
 * Status is derived: 'ordered' | 'part' | 'received' | 'cancelled'.
 */
export function purchaseOrderStatuses(state, now = new Date()) {
  const received = new Map();
  for (const r of purchaseRows(state)) if (r.poId) received.set(r.poId, (received.get(r.poId) ?? 0) + r.qty);
  const today = dateOf(now.getTime());
  return (state.purchaseOrders ?? [])
    .filter((o) => (o.item ?? '').trim() && num(o.qty) > 0)
    .map((o) => {
      const qty = num(o.qty);
      const got = round3(received.get(o.id) ?? 0);
      const status = o.cancelled ? 'cancelled' : got >= qty ? 'received' : got > 0 ? 'part' : 'ordered';
      const open = status === 'ordered' || status === 'part';
      return {
        ...o,
        qty,
        rate: num(o.rate),
        amount: qty * num(o.rate),
        received: got,
        pending: open ? round3(qty - got) : 0,
        status,
        open,
        overdue: open && Boolean(o.due) && String(o.due) < today,
      };
    });
}

/** Raw material still on its way (open purchase orders), by item + unit. */
export function materialOnOrder(state, now = new Date()) {
  const out = new Map();
  for (const o of purchaseOrderStatuses(state, now)) {
    if (!o.open) continue;
    const key = matKey(o.item, o.unit);
    out.set(key, round3((out.get(key) ?? 0) + o.pending));
  }
  return out;
}

const matKey = (item, unit) => `${String(item ?? '').trim().toLowerCase()}|${unit || ''}`;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** The stage a material line is used at: its own stageId, else the design's first stage. */
const materialStage = (product, m) => (product.stages?.some((s) => s.id === m.stageId) ? m.stageId : product.stages?.[0]?.id);

/**
 * Raw material used by production, from the ledger: every work entry at a stage uses
 * (good + rejected) × perPiece of each material listed for that stage in the design's recipe.
 * Returns Map(item|unit → { item, unit, used, byProduct: {productId: qty} }).
 */
export function materialUse(state) {
  const use = new Map();
  const products = new Map((state.products ?? []).map((p) => [p.id, p]));
  for (const e of workEvents(state.ledger ?? [])) {
    const p = products.get(e.productId);
    if (!p?.materials?.length) continue;
    for (const m of p.materials) {
      if (!m.item || !(num(m.perPiece) > 0) || materialStage(p, m) !== e.stageId) continue;
      const key = matKey(m.item, m.unit);
      const u = use.get(key) ?? { item: String(m.item).trim(), unit: m.unit || '', used: 0, byProduct: {} };
      const q = (e.good + e.rejected) * num(m.perPiece);
      u.used += q;
      u.byProduct[p.id] = (u.byProduct[p.id] ?? 0) + q;
      use.set(key, u);
    }
  }
  return use;
}

/** Raw material: bought (purchases) − used (production, by recipe) = left, grouped by item + unit. */
export function rawMaterials(state) {
  const groups = new Map();
  for (const r of purchaseRows(state)) {
    const key = matKey(r.item, r.unit);
    const g = groups.get(key) ?? { item: r.item.trim(), unit: r.unit, qty: 0, amount: 0, suppliers: [], lastDate: '' };
    g.qty += r.qty;
    g.amount += r.amount;
    if (r.party && !g.suppliers.includes(r.party)) g.suppliers.push(r.party);
    if (String(r.date) > g.lastDate) g.lastDate = r.date;
    groups.set(key, g);
  }
  const use = materialUse(state);
  const onOrder = materialOnOrder(state);
  for (const [key, u] of use) {
    if (!groups.has(key)) groups.set(key, { item: u.item, unit: u.unit, qty: 0, amount: 0, suppliers: [], lastDate: '' });
  }
  return [...groups.entries()].map(([key, g]) => {
    const used = round3(use.get(key)?.used ?? 0);
    const left = round3(g.qty - used);
    return { ...g, used, left, rate: g.qty ? g.amount / g.qty : 0, short: left < 0, onOrder: onOrder.get(key) ?? 0 };
  });
}

/** How many more pieces of each design the material left can make (the tightest material decides). */
export function materialCover(state) {
  const left = new Map(rawMaterials(state).map((r) => [matKey(r.item, r.unit), r.left]));
  return (state.products ?? []).map((p) => {
    const lines = (p.materials ?? []).filter((m) => m.item && num(m.perPiece) > 0);
    const per = lines.map((m) => ({ item: m.item, unit: m.unit, canMake: Math.max(0, Math.floor((left.get(matKey(m.item, m.unit)) ?? 0) / num(m.perPiece))) }));
    const tight = per.length ? per.reduce((a, b) => (b.canMake < a.canMake ? b : a)) : null;
    return { productId: p.id, canMake: tight ? tight.canMake : null, limitedBy: tight?.item ?? null, lines: per };
  });
}

// ---------- orders ----------
/**
 * Status of every order. Per design, finished supply (opening + finished) and sales are
 * shared out to orders oldest-due first; a sale that names an order goes to that order first.
 */
export function orderStatuses(state, lang = 'hi') {
  const orders = (state.orders ?? []).filter((o) => o.productId && num(o.qty) > 0);
  const byDue = [...orders].sort((a, b) => String(a.due ?? '').localeCompare(String(b.due ?? '')) || String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
  const stock = new Map(readyStock(state).map((r) => [r.productId, r]));
  const sales = allSales(state);
  const out = new Map();

  for (const pid of new Set(byDue.map((o) => o.productId))) {
    const list = byDue.filter((o) => o.productId === pid);
    const s = stock.get(pid) ?? { opening: 0, finished: 0 };
    const delivered = new Map(list.map((o) => [o.id, 0]));
    const room = (o) => num(o.qty) - delivered.get(o.id);
    let loose = 0;
    for (const sale of sales.filter((x) => x.productId === pid)) {
      let left = sale.qty;
      const named = list.find((o) => o.id === sale.orderId);
      if (named) {
        const take = Math.min(left, room(named));
        delivered.set(named.id, delivered.get(named.id) + take);
        left -= take;
      }
      loose += left;
    }
    for (const o of list) {
      const take = Math.min(loose, room(o));
      delivered.set(o.id, delivered.get(o.id) + take);
      loose -= take;
    }
    // Ready stock (after every sale) is shared FIFO as "ready for this order".
    let supply = s.ready ?? 0;
    const product = state.products?.find((p) => p.id === pid);
    const neck = product?.stages?.length ? bottleneckOf(state.ledger ?? [], product) : null;
    const pace = finishPace(state.ledger ?? [], product);
    let queue = 0; // pieces still to make for this order and every earlier-due order of the design
    for (const o of list) {
      const qty = num(o.qty);
      const d = delivered.get(o.id);
      const readyFor = Math.max(0, Math.min(Math.max(0, supply), qty - d));
      supply -= readyFor;
      const made = d + readyFor;
      if (d < qty) queue += qty - made;
      const late = Boolean(o.due) && d < qty && o.due < dateOf(Date.now());
      out.set(o.id, {
        id: o.id,
        number: String(o.number ?? ''),
        productId: pid,
        product: nameOf(product, lang),
        code: product?.code ?? '',
        customer: o.customer ?? '',
        qty,
        due: o.due ?? '',
        delivered: d,
        ready: readyFor,
        made,
        pending: qty - made,
        pct: qty ? Math.round((made / qty) * 100) : 0,
        status: d >= qty ? 'delivered' : made >= qty ? 'complete' : 'in-production',
        overdue: late,
        // Early warning: at the recent finishing pace this order won't be ready by its date.
        ...behindOf({ due: o.due, pending: qty - made, queue, pace, late }),
        bottleneck: neck && d < qty ? { stageId: neck.stage.id, stage: nameOf(neck.stage, lang), waiting: neck.waiting } : null,
      });
    }
  }
  return orders.map((o) => out.get(o.id));
}

/** Pieces finished per day at the last stage over the last `days` days (good, after corrections). */
export function finishPace(ledger, product, days = 7, now = Date.now()) {
  const last = product?.stages?.[product.stages.length - 1];
  if (!last) return 0;
  const since = now - days * 86400000;
  const made = workEvents(ledger ?? [])
    .filter((e) => e.productId === product.id && e.stageId === last.id && Number(e.ts) >= since)
    .reduce((n, e) => n + num(e.good), 0);
  return made / days;
}

const dayNo = (iso) => {
  const [y, m, d] = String(iso).split('-').map(Number);
  return Math.round(new Date(y, (m || 1) - 1, d || 1).getTime() / 86400000);
};

/**
 * { behind, behindDays, daysLeft } for an open order with a due date that has not passed yet.
 * behind = the pieces still to make (this order + earlier-due ones of the same design) need more
 * days at the current pace than are left. behindDays is null when nothing was finished lately.
 */
export function behindOf({ due, pending, queue, pace, late }, now = new Date()) {
  if (!due || late || !(pending > 0)) return { behind: false, behindDays: 0, daysLeft: null };
  const today = Math.round(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 86400000);
  const daysLeft = dayNo(due) - today + 1; // the due day itself still counts
  if (!(pace > 0)) return { behind: daysLeft <= 7, behindDays: null, daysLeft };
  const need = Math.ceil(queue / pace);
  return need > daysLeft ? { behind: true, behindDays: need - daysLeft, daysLeft } : { behind: false, behindDays: 0, daysLeft };
}

/** Find an order by its spoken number, its id, or a design code (latest open order of that design). */
export function findOrder(state, ref, lang = 'hi') {
  const key = String(ref ?? '').trim().toLowerCase();
  if (!key) return null;
  const all = orderStatuses(state, lang);
  return (
    all.find((o) => o.number.toLowerCase() === key || o.id.toLowerCase() === key) ??
    all.filter((o) => String(o.code).toLowerCase() === key).sort((a, b) => (a.status === 'delivered') - (b.status === 'delivered'))[0] ??
    null
  );
}

// ---------- validation ----------
/** A voice sale: known product + worker, whole positive count, not more than ready stock. */
export function validateSale(entry, state) {
  const product = state.products?.find((p) => p.id === entry.productId);
  if (!product) return { ok: false, code: 'unknown-product' };
  if (!state.workers?.some((w) => w.id === entry.workerId)) return { ok: false, code: 'unknown-worker' };
  if (!Number.isInteger(entry.qty) || entry.qty <= 0) return { ok: false, code: 'bad-count' };
  const ready = readyOf(state, product.id);
  if (entry.sizeId != null) {
    if (!sizeById(product, entry.sizeId)) return { ok: false, code: 'unknown-size' };
    const sizeReady = Math.min(ready, sizeReadyOf(state, product.id, entry.sizeId));
    if (entry.qty > sizeReady) return { ok: false, code: 'not-enough-stock', ready: sizeReady };
    return { ok: true, price: sizePrice(product, entry.sizeId), ready: sizeReady };
  }
  if (entry.qty > ready) return { ok: false, code: 'not-enough-stock', ready };
  return { ok: true, price: priceOf(product), ready };
}

/** Cancelling an entry must not leave ready stock below zero (e.g. un-finishing pieces already sold). */
export function reversalKeepsStock(target, state) {
  if (!target || target.type === 'sale') return true;
  const after = { ...state, ledger: [...(state.ledger ?? []), { id: '_probe', type: 'reversal', reverses: target.id }] };
  if (readyOf(after, target.productId) < 0) return false;
  return target.sizeId == null || sizeReadyOf(after, target.productId, target.sizeId) >= 0;
}

// ---------- the owner's briefing ----------
export function briefing(state, preset = 'today', lang = 'hi', now = new Date()) {
  const work = workEvents(state.ledger ?? []).filter((e) => inRange(e.ts, preset, now));
  const sales = salesIn(state, preset, now);
  const purchases = purchaseRows(state).filter((r) => inRange(r.ts, preset, now));
  const stock = readyStock(state);
  const wip = wipByStage(state, lang);
  const orders = orderStatuses(state, lang);
  const necks = (state.products ?? [])
    .map((p) => ({ p, neck: p.stages?.length ? bottleneckOf(state.ledger ?? [], p) : null }))
    .filter((x) => x.neck)
    .map(({ p, neck }) => ({ productId: p.id, product: nameOf(p, lang), stage: nameOf(neck.stage, lang), waiting: neck.waiting }));
  return {
    range: preset,
    piecesMade: work.reduce((n, e) => n + e.good, 0),
    rejected: work.reduce((n, e) => n + e.rejected, 0),
    entries: work.length,
    activeWorkers: new Set(work.map((e) => e.workerId)).size,
    workers: state.workers?.length ?? 0,
    salesQty: sales.reduce((n, s) => n + s.qty, 0),
    revenue: sales.reduce((n, s) => n + s.amount, 0),
    salesCount: sales.length,
    purchasesAmount: purchases.reduce((n, r) => n + r.amount, 0),
    readyTotal: stock.reduce((n, r) => n + r.ready, 0),
    readyValue: stock.reduce((n, r) => n + r.ready * r.price, 0),
    ready: stock.map((r) => ({ productId: r.productId, product: nameOf(r.product, lang), code: r.code, ready: r.ready, price: r.price, moved: r.opening + r.finished + r.sold })),
    wipTotal: wip.reduce((n, w) => n + w.total, 0),
    disputes: disputes(state.ledger ?? []).length,
    bottlenecks: necks,
    ordersOpen: orders.filter((o) => o.status !== 'delivered').length,
    ordersOverdue: orders.filter((o) => o.overdue).length,
    ordersBehind: orders.filter((o) => o.behind).length,
    orders,
  };
}

// ---------- wages (draft sheet + owner approval) ----------
//   wage-approval { payee, from, to, pieces, amount }   the owner approved a worker's wages for a period.
//   (workerId on the event is 0 = the owner, so a worker's "रद्द करो" never touches it.)

/** 'YYYY-MM-DD' range for a preset, in local time. */
export function periodOf(preset = 'week', now = new Date()) {
  const start = rangeStart(preset === 'all' ? 'month' : preset, now);
  const end = preset === 'yesterday' ? start : new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return { from: dateOf(start), to: dateOf(end) };
}

const rateOfStage = (stage) => (Number.isFinite(Number(stage?.rate)) ? Number(stage.rate) : 0);

export const wageApprovals = (ledger) => effectiveEvents(ledger ?? []).filter((e) => e.type === 'wage-approval');
//   wage-paid { payee, from, to, pieces, amount }       the owner paid out an approved amount.
export const wagePayments = (ledger) => effectiveEvents(ledger ?? []).filter((e) => e.type === 'wage-paid');

const samePeriod = (e, x) => e.payee === x.payee && e.from === x.from && e.to === x.to;

/** A payment pays exactly what is approved and not yet paid for that worker and period (no double pay). */
export function validateWagePaid(event, state) {
  const base = validateWageApproval(event, state);
  if (!base.ok) return base;
  const approval = wageApprovals(state.ledger).filter((a) => samePeriod(a, event)).at(-1);
  if (!approval) return { ok: false, code: 'not-approved' };
  const paidSoFar = wagePayments(state.ledger).filter((p) => samePeriod(p, event)).reduce((n, p) => n + p.amount, 0);
  const due = Math.round((approval.amount - paidSoFar) * 100) / 100;
  if (!(event.amount > 0) || Math.abs(due - event.amount) >= 0.01) return { ok: false, code: 'not-approved', due };
  return { ok: true, due };
}

/**
 * Draft wage sheet for a period: per worker, good pieces × stage rate. Each row says whether the
 * owner approved exactly this amount for exactly this period ('approved'), approved a different
 * amount ('changed' — entries came in after approval), or not yet ('draft').
 */
export function wageSheet(state, preset = 'week', lang = 'hi', now = new Date()) {
  const { from, to } = periodOf(preset, now);
  const fromTs = rowTs(from) - 12 * 3600000;
  const toTs = rowTs(to) + 12 * 3600000;
  const stageByKey = new Map((state.products ?? []).flatMap((p) => p.stages.map((s) => [`${p.id}/${s.id}`, s])));
  const rows = new Map(
    (state.workers ?? []).map((w) => [w.id, { workerId: w.id, worker: nameOf(w, lang), entries: 0, pieces: 0, rejected: 0, amount: 0 }]),
  );
  for (const e of workEvents(state.ledger ?? [])) {
    if (e.ts < fromTs || e.ts >= toTs) continue;
    if (!rows.has(e.workerId)) rows.set(e.workerId, { workerId: e.workerId, worker: nameOf(e.workerName, lang), entries: 0, pieces: 0, rejected: 0, amount: 0 });
    const r = rows.get(e.workerId);
    r.entries += 1;
    r.pieces += e.good;
    r.rejected += e.rejected;
    r.amount += e.good * rateOfStage(stageByKey.get(`${e.productId}/${e.stageId}`)); // paid on good pieces
  }
  const approvals = wageApprovals(state.ledger).filter((a) => a.from === from && a.to === to);
  const payments = wagePayments(state.ledger).filter((a) => a.from === from && a.to === to);
  return {
    from,
    to,
    rows: [...rows.values()].map((r) => {
      const a = approvals.filter((x) => x.payee === r.workerId).at(-1) ?? null;
      const paid = payments.filter((x) => x.payee === r.workerId);
      const paidAmount = paid.reduce((n, x) => n + x.amount, 0);
      const amount = Math.round(r.amount * 100) / 100;
      const matches = a && Math.abs(a.amount - amount) < 0.01 && a.pieces === r.pieces;
      return {
        ...r,
        amount,
        approvedAmount: a ? a.amount : null,
        approvedAt: a ? a.ts : null,
        paidAmount: paid.length ? paidAmount : null,
        paidAt: paid.length ? paid.at(-1).ts : null,
        // draft → approved → paid. New work after approval/payment → 'changed' (approve the new total).
        status: !a ? 'draft' : !matches ? 'changed' : Math.abs(paidAmount - amount) < 0.01 ? 'paid' : 'approved',
      };
    }),
  };
}

/** A wage approval the server accepts: known worker, a sane period, an amount that matches the ledger. */
export function validateWageApproval(event, state) {
  if (!state.workers?.some((w) => w.id === event.payee)) return { ok: false, code: 'unknown-worker' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(event.from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(event.to ?? '') || event.from > event.to) {
    return { ok: false, code: 'bad-period' };
  }
  if (!(Number(event.amount) >= 0) || !Number.isInteger(event.pieces) || event.pieces < 0) return { ok: false, code: 'bad-amount' };
  return { ok: true };
}

// ---------- export (one Excel-friendly CSV in the owner's sheet layout) ----------
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Stock, sales, wages, raw material and orders as one CSV: titled sections, plain numbers. */
export function exportCsv(state, preset = 'week', lang = 'hi', now = new Date()) {
  const en = lang === 'en';
  const L = (hi, e) => (en ? e : hi);
  const out = [];
  const section = (title, head, rows) => {
    out.push([csvCell(title)], head.map(csvCell), ...rows.map((r) => r.map(csvCell)), []);
  };
  const business = state.business?.name ?? '';
  const { from, to } = periodOf(preset, now);
  out.push([csvCell(business), csvCell(`${from} – ${to}`)], []);

  section(
    L('तैयार स्टॉक', 'Ready stock'),
    [L('प्रोडक्ट', 'Product'), L('डिज़ाइन', 'Design'), L('पुराना स्टॉक', 'Opening'), L('बने', 'Finished'), L('बिके', 'Sold'), L('तैयार', 'Ready'), L('दाम', 'Price'), L('कीमत', 'Value')],
    readyStock(state).flatMap((r) => [
      [nameOf(r.product, lang), r.code, r.opening, r.finished, r.sold, r.ready, r.price, r.bySize ? r.bySize.reduce((a, b) => a + b.ready * b.price, 0) : r.ready * r.price],
      // Designs with sizes: one line per size under the design.
      ...(r.bySize ?? []).map((b) => [`  · ${b.label || L('बिना साइज़', 'no size')}`, r.code, b.opening, b.finished, b.sold, b.ready, b.price, b.ready * b.price]),
    ]),
  );
  const sales = salesIn(state, preset, now);
  section(
    L('बिक्री', 'Sales'),
    [L('तारीख़', 'Date'), L('ग्राहक', 'Customer'), L('प्रोडक्ट', 'Product'), L('मात्रा', 'Qty'), L('दाम', 'Rate'), L('रकम', 'Amount'), L('कैसे', 'Source')],
    [
      ...sales.map((s) => [s.date, s.party, `${nameOf(state.products?.find((p) => p.id === s.productId), lang)}${s.sizeId ? ` · ${sizeById(state.products?.find((p) => p.id === s.productId), s.sizeId)?.label ?? ''}` : ''}`, s.qty, s.rate, s.amount, s.source === 'voice' ? L('आवाज़', 'voice') : L('शीट', 'sheet')]),
      [L('कुल', 'Total'), '', '', sales.reduce((n, s) => n + s.qty, 0), '', sales.reduce((n, s) => n + s.amount, 0), ''],
    ],
  );
  const wages = wageSheet(state, preset, lang, now);
  const status = { draft: L('ड्राफ़्ट', 'Draft'), approved: L('मंज़ूर', 'Approved'), paid: L('भुगतान हो गया', 'Paid'), changed: L('बदला — फिर मंज़ूर करें', 'Changed — re-approve') };
  section(
    `${L('मज़दूरी', 'Wages')} ${wages.from} – ${wages.to}`,
    [L('आईडी', 'ID'), L('कारीगर', 'Worker'), L('सही पीस', 'Good pieces'), L('ख़राब', 'Rejected'), L('मज़दूरी', 'Wages'), L('हालत', 'Status')],
    [
      ...wages.rows.map((r) => [r.workerId, r.worker, r.pieces, r.rejected, r.amount, status[r.status]]),
      ['', L('कुल', 'Total'), wages.rows.reduce((n, r) => n + r.pieces, 0), wages.rows.reduce((n, r) => n + r.rejected, 0), wages.rows.reduce((n, r) => n + r.amount, 0), ''],
    ],
  );
  section(
    L('कच्चा माल', 'Raw material'),
    [L('आइटम', 'Item'), L('यूनिट', 'Unit'), L('ख़रीदा', 'Bought'), L('लगा', 'Used'), L('बचा', 'Left'), L('रकम', 'Amount')],
    rawMaterials(state).map((r) => [r.item, r.unit, r.qty, r.used, r.left, r.amount]),
  );
  section(
    L('ऑर्डर', 'Orders'),
    [L('ऑर्डर', 'Order'), L('ग्राहक', 'Customer'), L('प्रोडक्ट', 'Product'), L('मात्रा', 'Qty'), L('तैयार', 'Ready'), L('डिलीवर', 'Delivered'), L('तारीख़', 'Due'), L('हालत', 'Status')],
    orderStatuses(state, lang).map((o) => [o.number, o.customer, o.product, o.qty, o.made, o.delivered, o.due, o.status]),
  );
  return out.map((r) => r.join(',')).join('\r\n');
}

// ---------- raw-material alerts (for the owner dashboard) ----------
/**
 * Material that has run out (used more than bought → a purchase was not entered) or that will
 * run out before the open orders are made. Returns [{ tone: 'dispute'|'warn', text }].
 */
export function materialAlerts(state, lang = 'hi') {
  const en = lang === 'en';
  const out = [];
  for (const r of rawMaterials(state)) {
    if (r.short) {
      out.push({
        tone: 'dispute',
        text: en
          ? `${r.item}: used ${r.used} ${r.unit} but only ${r.qty} bought — enter the purchase`
          : `${r.item}: ${r.used} ${r.unit} काम में लगा पर ख़रीद सिर्फ ${r.qty} — ख़रीद दर्ज करें`,
      });
    }
  }
  const orders = orderStatuses(state, lang).filter((o) => o && o.status === 'in-production');
  for (const c of materialCover(state)) {
    if (c.canMake == null) continue;
    const product = state.products?.find((p) => p.id === c.productId);
    // Pieces still to be started for open orders of this design (what the stock must cover).
    const rows = product?.stages?.length ? stageBalances(state.ledger ?? [], product) : [];
    const notStarted = rows[0]?.available ?? 0;
    const needed = Math.min(notStarted, orders.filter((o) => o.productId === c.productId).reduce((n, o) => n + o.pending, 0)) || notStarted;
    if (needed > 0 && c.canMake < needed) {
      const name = nameOf(product, lang);
      out.push({
        tone: 'warn',
        text: en
          ? `${c.limitedBy} is running low: enough for ${c.canMake} more ${name}, ${needed} still to start`
          : `${c.limitedBy} कम है: सिर्फ ${c.canMake} और ${name} बन सकते हैं, ${needed} अभी शुरू होने बाकी`,
      });
    }
  }
  return out;
}
