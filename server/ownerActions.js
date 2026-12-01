// What the owner can approve, reject or add from Telegram. Each action re-reads the CURRENT state and
// runs the app's own checks (the same ledger rules as /api/event, the same row shapes as the owner's
// screens), so a stale button or a repeated tap can never save bad or doubled data.
//
// Every action resolves { ok: true, done } or { ok: false, code }:
//   codes: not-found, already, changed, period-changed, has-receipts, bad-order, rejected:<rule code>
//
// deps: { getState, saveSetup(next) → error|null, appendEvent(incoming) → { ok, code? }, now }
import { isPending, isRejected } from '../src/lib/workerJoin.js';
import { orderRow } from '../src/lib/ownerOrder.js';
import { wageSheet } from '../src/lib/business.js';
import { SETUP_KEYS } from '../src/lib/ledgerShape.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const reversedIds = (ledger) => new Set((ledger ?? []).filter((e) => e.type === 'reversal').map((e) => e.reverses));

export function createOwnerActions({ getState, saveSetup, appendEvent, now = () => new Date() }) {
  const save = (patch) => {
    const st = getState();
    const next = { ...Object.fromEntries(SETUP_KEYS.map((k) => [k, st[k] ?? (k === 'business' ? {} : [])])), ...patch };
    const error = saveSetup(next);
    return error ? { ok: false, code: 'rejected:setup' } : null;
  };

  function worker(id, approve) {
    const st = getState();
    const w = (st.workers ?? []).find((x) => x.id === Number(id));
    if (!w) return { ok: false, code: 'not-found' };
    if (!isPending(w)) return { ok: false, code: 'already', status: isRejected(w) ? 'rejected' : 'approved' };
    const failed = save({ workers: st.workers.map((x) => (x.id === w.id ? { ...x, status: approve ? 'approved' : 'rejected' } : x)) });
    if (failed) return failed;
    if (approve) {
      // The one ledger event that makes the entries held for them count (as the owner's screen does).
      const r = appendEvent({ type: 'worker-approve', workerId: 0, payee: w.id, raw: '[owner approved worker on Telegram]' });
      if (!r.ok) return { ok: false, code: `rejected:${r.code}` };
    }
    return { ok: true, done: approve ? 'approved' : 'rejected' };
  }

  function purchase(id, approve) {
    const st = getState();
    const row = (st.purchases ?? []).find((r) => r.id === id);
    if (!row) return { ok: false, code: 'not-found' };
    if (!row.toCheck) return { ok: false, code: 'already' };
    const purchases = approve
      ? st.purchases.map((r) => (r.id === id ? { ...r, toCheck: false, checkedBy: 0, checkedAt: Date.now() } : r))
      : st.purchases.filter((r) => r.id !== id);
    return save({ purchases }) ?? { ok: true, done: approve ? 'approved' : 'rejected' };
  }

  function purchaseOrder(id, approve) {
    const st = getState();
    const row = (st.purchaseOrders ?? []).find((r) => r.id === id);
    if (!row) return { ok: false, code: 'not-found' };
    if (row.ownerOk) return { ok: false, code: 'already' };
    if (approve) return save({ purchaseOrders: st.purchaseOrders.map((r) => (r.id === id ? { ...r, ownerOk: true } : r)) }) ?? { ok: true, done: 'approved' };
    // Never remove an order that material was already received against.
    if ((st.purchases ?? []).some((p) => p.poId === id)) return { ok: false, code: 'has-receipts' };
    return save({ purchaseOrders: st.purchaseOrders.filter((r) => r.id !== id) }) ?? { ok: true, done: 'rejected' };
  }

  function sale(eventId, approve) {
    const st = getState();
    const e = (st.ledger ?? []).find((x) => x.id === eventId && x.type === 'sale');
    if (!e) return { ok: false, code: 'not-found' };
    if (reversedIds(st.ledger).has(e.id)) return { ok: false, code: 'already', status: 'rejected' };
    if (approve) return { ok: true, done: 'approved' }; // a sale already counts; approving keeps it
    const r = appendEvent({ type: 'reversal', workerId: 0, reverses: e.id, reason: 'मालिक ने Telegram पर रद्द किया (owner rejected on Telegram)', raw: '[owner rejected sale on Telegram]' });
    return r.ok ? { ok: true, done: 'rejected' } : { ok: false, code: r.code === 'already-reversed' ? 'already' : `rejected:${r.code}` };
  }

  /** This week's wages still to approve: [{ workerId, worker, pieces, amount }] and the period. */
  function wagesToApprove() {
    const sheet = wageSheet(getState(), 'week', 'hi', now());
    const rows = sheet.rows.filter((r) => (r.status === 'draft' || r.status === 'changed') && r.amount > 0);
    return { from: sheet.from, to: sheet.to, rows };
  }

  /** Approve one worker's wages exactly as shown (period, pieces and amount must still match). */
  function wage({ payee, from, to, pieces, amount }) {
    const sheet = wageSheet(getState(), 'week', 'hi', now());
    if (sheet.from !== from || sheet.to !== to) return { ok: false, code: 'period-changed' };
    const row = sheet.rows.find((r) => r.workerId === Number(payee));
    if (!row) return { ok: false, code: 'not-found' };
    if (row.status === 'approved' || row.status === 'paid') return { ok: false, code: 'already' };
    if (row.pieces !== pieces || Math.abs(row.amount - amount) >= 0.01) return { ok: false, code: 'changed' };
    const r = appendEvent({ type: 'wage-approval', workerId: 0, payee: row.workerId, from, to, pieces: row.pieces, amount: row.amount, raw: '[owner approved wages on Telegram]' });
    return r.ok ? { ok: true, done: 'approved' } : { ok: false, code: `rejected:${r.code}` };
  }

  /** Check an order draft { customer, productId, qty, due? }. Returns an error code or null. */
  function checkOrder(d) {
    const st = getState();
    if (typeof d?.customer !== 'string' || !d.customer.trim() || d.customer.length > 100) return 'bad-order';
    if (!(st.products ?? []).some((p) => p.id === d.productId)) return 'bad-order';
    if (!Number.isInteger(d.qty) || d.qty <= 0 || d.qty > 1e6) return 'bad-order';
    if (d.due != null && !ISO.test(d.due)) return 'bad-order';
    return null;
  }

  /** Add the order row the Orders form (and the voice assistant) makes. */
  function addOrder(draft) {
    const bad = checkOrder(draft);
    if (bad) return { ok: false, code: bad };
    const st = getState();
    const row = { id: `row-tg-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...orderRow({ ...draft, customer: draft.customer.trim() }, st.orders ?? [], now()) };
    return save({ orders: [...(st.orders ?? []), row] }) ?? { ok: true, done: 'saved', row };
  }

  return { worker, purchase, purchaseOrder, sale, wage, wagesToApprove, checkOrder, addOrder };
}
