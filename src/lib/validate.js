// The ledger engine. The ledger is APPEND-ONLY: entries are never edited or deleted.
// Every number in the app (stock, stage balances, wages, disputes) is derived from it.
//
// Event types (all carry id, ts, workerId, device, raw, plus name snapshots):
//   work     { productId, stageId, good, rejected, reason }       pieces finished at a stage
//   receive  { productId, stageId, received, shortfall, settles }  next stage confirms a handover
//   reversal { reverses, reason }                                   cancels an earlier work/receive
//   worker-approve { payee }  (owner)                              counts a new worker's held entries
//
// Flow per product, stage i:
//   stage 0 starts with the target quantity.
//   stage i>0: good pieces of stage i-1 are SENT; they enter stage i only when RECEIVED.
//   A receive that comes up short marks the rest as DISPUTED (owner alert).
//   available(i) = in(i) − good(i) − rejected(i)

export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Events still in force: everything except reversals and what they reversed — and entries
 * HELD for a worker the owner has not approved yet (see workerJoin.js). Held entries are kept
 * in the ledger and count as soon as a 'worker-approve' event for that worker is appended.
 */
export function effectiveEvents(ledger) {
  const reversed = new Set();
  let approved = null;
  for (const e of ledger) {
    if (e.type === 'reversal') reversed.add(e.reverses);
    else if (e.type === 'worker-approve') (approved ??= new Set()).add(e.payee);
  }
  return ledger.filter((e) => e.type !== 'reversal' && !reversed.has(e.id) && !(e.held && !approved?.has(e.workerId)));
}

/** Work events (good/rejected pieces) — what reports and wages are built from. */
export const workEvents = (ledger) => effectiveEvents(ledger).filter((e) => e.type === 'work');

/** Per-stage snapshot for one product. */
export function stageBalances(ledger, product) {
  const events = effectiveEvents(ledger).filter((e) => e.productId === product.id);
  const rows = product.stages.map((stage, index) => ({
    stage,
    index,
    sent: 0, // good pieces handed over from the previous stage
    received: 0, // confirmed by this stage's worker
    disputed: 0, // sent but reported missing on receipt
    awaiting: 0, // sent, not yet confirmed
    in: 0, // pieces that entered this stage
    good: 0,
    rejected: 0,
    available: 0,
  }));
  const byId = new Map(rows.map((r) => [r.stage.id, r]));

  for (const e of events) {
    const r = byId.get(e.stageId);
    if (!r) continue;
    if (e.type === 'work') {
      r.good += e.good;
      r.rejected += e.rejected;
    } else if (e.type === 'receive') {
      r.received += e.received;
      r.disputed += e.shortfall;
    }
  }
  rows.forEach((r, i) => {
    if (i === 0) {
      r.in = product.targetQty;
    } else {
      r.sent = rows[i - 1].good;
      r.awaiting = r.sent - r.received - r.disputed;
      r.in = r.received;
    }
    r.available = r.in - r.good - r.rejected;
  });
  return rows;
}

export const finishedCount = (ledger, product) => {
  const rows = stageBalances(ledger, product);
  return rows.length ? rows[rows.length - 1].good : 0;
};

/** Where pieces pile up most (waiting to be worked or waiting for handover), after stage 1. */
export function bottleneckOf(ledger, product) {
  const rows = stageBalances(ledger, product)
    .slice(1)
    .map((r) => ({ ...r, waiting: r.available + r.awaiting }))
    .filter((r) => r.waiting > 0);
  return rows.length ? rows.reduce((a, b) => (b.waiting > a.waiting ? b : a)) : null;
}

/** Products a worker can report against: named, with at least one stage. */
export const workableProducts = (products) =>
  products.filter((p) => (p.name?.hi || p.name?.en) && p.stages.length > 0);

// ---------- handover batches ----------

/**
 * Batches sent to stage `index` that are still not fully confirmed, oldest first.
 * Each good-piece work entry at the previous stage is one batch.
 */
export function pendingBatches(ledger, product, index) {
  if (index < 1) return [];
  const prev = product.stages[index - 1];
  const stage = product.stages[index];
  const events = effectiveEvents(ledger).filter((e) => e.productId === product.id);
  const settled = new Map();
  for (const e of events) {
    if (e.type !== 'receive' || e.stageId !== stage.id) continue;
    for (const s of e.settles ?? []) settled.set(s.batchId, (settled.get(s.batchId) ?? 0) + s.received + s.shortfall);
  }
  return events
    .filter((e) => e.type === 'work' && e.stageId === prev.id && e.good > 0)
    .map((e) => ({ batchId: e.id, from: e, remaining: e.good - (settled.get(e.id) ?? 0) }))
    .filter((b) => b.remaining > 0)
    .sort((a, b) => a.from.ts - b.from.ts);
}

/**
 * Settle a receipt against pending batches (FIFO). If the count runs out part-way
 * through a batch, the rest of that batch is a shortfall → dispute.
 */
export function settleReceipt(ledger, product, index, received) {
  const settles = [];
  let left = received;
  for (const b of pendingBatches(ledger, product, index)) {
    if (left <= 0) break;
    const take = Math.min(left, b.remaining);
    settles.push({ batchId: b.batchId, sent: b.remaining, received: take, shortfall: b.remaining - take });
    left -= take;
  }
  return {
    settles,
    sent: settles.reduce((n, s) => n + s.sent, 0),
    shortfall: settles.reduce((n, s) => n + s.shortfall, 0),
  };
}

// ---------- validation (returns { ok } or { ok:false, code, ... }) ----------

export function validateWork(entry, { ledger, products, workers }) {
  const product = products.find((p) => p.id === entry.productId);
  if (!product) return { ok: false, code: 'unknown-product' };
  if (!workers.some((w) => w.id === entry.workerId)) return { ok: false, code: 'unknown-worker' };
  const index = product.stages.findIndex((s) => s.id === entry.stageId);
  if (index < 0) return { ok: false, code: 'unknown-stage' };
  const { good, rejected } = entry;
  if (![good, rejected].every((n) => Number.isInteger(n) && n >= 0) || good + rejected <= 0) {
    return { ok: false, code: 'bad-count' };
  }
  if (rejected > 0 && !entry.reason) return { ok: false, code: 'need-reason' };
  const row = stageBalances(ledger, product)[index];
  if (good + rejected > row.available) return { ok: false, code: 'exceeds', available: row.available, awaiting: row.awaiting };
  return { ok: true };
}

export function validateReceive(entry, { ledger, products, workers }) {
  const product = products.find((p) => p.id === entry.productId);
  if (!product) return { ok: false, code: 'unknown-product' };
  if (!workers.some((w) => w.id === entry.workerId)) return { ok: false, code: 'unknown-worker' };
  const index = product.stages.findIndex((s) => s.id === entry.stageId);
  if (index < 0) return { ok: false, code: 'unknown-stage' };
  if (index === 0) return { ok: false, code: 'first-stage' };
  if (!Number.isInteger(entry.received) || entry.received <= 0) return { ok: false, code: 'bad-count' };
  const row = stageBalances(ledger, product)[index];
  if (entry.received > row.awaiting) return { ok: false, code: 'over-receive', awaiting: row.awaiting };
  return { ok: true, ...settleReceipt(ledger, product, index, entry.received) };
}

/** A reversal is allowed only if no balance would go negative (i.e. nothing downstream used it). */
export function validateReversal(target, ledger, products) {
  if (!target || !['work', 'receive'].includes(target.type)) return { ok: false, code: 'nothing-to-reverse' };
  const product = products.find((p) => p.id === target.productId);
  if (!product) return { ok: true };
  const after = [...ledger, { id: '_probe', type: 'reversal', reverses: target.id }];
  const broken = stageBalances(after, product).some((r) => r.available < 0 || r.awaiting < 0);
  return broken ? { ok: false, code: 'cannot-reverse' } : { ok: true };
}

/** Same worker + product + stage + good count within 10 minutes? */
export function findDuplicate(entry, ledger, now = Date.now()) {
  return (
    workEvents(ledger).find(
      (e) =>
        e.workerId === entry.workerId &&
        e.productId === entry.productId &&
        e.stageId === entry.stageId &&
        e.good === entry.good &&
        now - e.ts < DUPLICATE_WINDOW_MS,
    ) ?? null
  );
}

/** Receipts that came up short — owner alerts. */
export function disputes(ledger) {
  return effectiveEvents(ledger).filter((e) => e.type === 'receive' && e.shortfall > 0);
}

/** The worker's latest entry still in force today (what "रद्द करो" cancels). */
export function lastReversible(ledger, workerId, now = new Date()) {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  // Not effectiveEvents: a new worker may also undo an entry still held for the owner's approval.
  const reversed = new Set(ledger.filter((e) => e.type === 'reversal').map((e) => e.reverses));
  const live = ledger.filter((e) => e.type !== 'reversal' && !reversed.has(e.id) && e.workerId === workerId && e.ts >= dayStart);
  return live.length ? live[live.length - 1] : null;
}

// ---------- the stage "flow" sheet (single source for worker + owner sheets) ----------

/**
 * One row per stage, shaped so every row reconciles:
 *   received = good + rejected + waiting                (what came in)
 *   good     = passedOn + inHandover + disputed         (where the good pieces went)
 * Stage 1 receives the order quantity. The last stage "passes on" into finished stock.
 */
export function flowRows(ledger, product) {
  const rows = stageBalances(ledger, product);
  return rows.map((r, i) => {
    const next = rows[i + 1];
    return {
      stage: r.stage,
      index: i,
      received: r.in,
      good: r.good,
      rejected: r.rejected,
      waiting: r.available,
      passedOn: next ? next.received : r.good,
      inHandover: next ? next.awaiting : 0,
      disputed: next ? next.disputed : 0,
      last: !next,
    };
  });
}

/** Whole-design check: order = waiting + in handover + rejected + disputed + finished. */
export function reconcile(ledger, product) {
  const rows = flowRows(ledger, product);
  const add = (k) => rows.reduce((n, r) => n + r[k], 0);
  const parts = {
    target: product.targetQty,
    waiting: add('waiting'),
    inHandover: add('inHandover'),
    rejected: add('rejected'),
    disputed: add('disputed'),
    finished: rows.length ? rows[rows.length - 1].good : 0,
  };
  const total = parts.waiting + parts.inHandover + parts.rejected + parts.disputed + parts.finished;
  return { ...parts, total, ok: total === parts.target };
}
