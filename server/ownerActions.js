// What the owner can ADD from Telegram: a customer order, a raw-material purchase (or purchase
// order / material arrival), a sale and a task for a worker. Nothing is approved, changed or deleted here.
//
// The conversation uses the SAME readers as the owner's voice assistant (ownerOrder.js,
// voicePurchase.js, ownerSale.js) and the SAME rows their forms make. Each save re-checks the draft
// against the CURRENT state (a design that still exists, enough ready stock for a sale, an order
// still open for an arrival), so an old button can never save bad data.
//
// Every save resolves { ok: true, sheet, row } or { ok: false, code }:
//   codes: bad-order, bad-purchase, bad-sale, not-enough-stock, order-closed, rejected:setup
//
// deps: { getState, saveSetup(next) → error|null, appendEvent(fields) → { ok, code? }, now }
// (appendEvent runs the same checkShape + applyRules as /api/event; a task is checked by checkTask.)
import { orderRow } from '../src/lib/ownerOrder.js';
import { purchaseRow } from '../src/lib/voicePurchase.js';
import { saleRow } from '../src/lib/ownerSale.js';
import { purchaseOrderStatuses, readyOf } from '../src/lib/business.js';
import { SETUP_KEYS } from '../src/lib/ledgerShape.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const uid = () => `row-tg-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const isText = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
const okRate = (r) => r === '' || r == null || (Number.isFinite(Number(r)) && Number(r) >= 0 && Number(r) <= 1e8);
const okQty = (q, max = 1e7) => Number.isFinite(q) && q > 0 && q <= max;

export function createOwnerActions({ getState, saveSetup, appendEvent = null, now = () => new Date() }) {
  const add = (sheet, row) => {
    const st = getState();
    const next = { ...Object.fromEntries(SETUP_KEYS.map((k) => [k, st[k] ?? (k === 'business' ? {} : [])])) };
    next[sheet] = [...(next[sheet] ?? []), row];
    const error = saveSetup(next);
    return error ? { ok: false, code: 'rejected:setup' } : { ok: true, sheet, row };
  };
  const hasProduct = (id) => (getState().products ?? []).some((p) => p.id === id);

  /** Check a customer-order draft { customer, productId, qty, due? }. Returns an error code or null. */
  function checkOrder(d) {
    if (!isText(d?.customer, 100)) return 'bad-order';
    if (!hasProduct(d.productId)) return 'bad-order';
    if (!Number.isInteger(d.qty) || d.qty <= 0 || d.qty > 1e6) return 'bad-order';
    if (d.due != null && !ISO.test(d.due)) return 'bad-order';
    return null;
  }
  /** The row the Orders form (and the voice assistant) makes. */
  function addOrder(draft) {
    const bad = checkOrder(draft);
    if (bad) return { ok: false, code: bad };
    return add('orders', { id: uid(), ...orderRow({ ...draft, customer: draft.customer.trim() }, getState().orders ?? [], now()) });
  }

  /** save = what voicePurchase.purchaseTurn hands back on "yes": { kind, draft, order? }. */
  function checkPurchase(save) {
    const d = save?.draft;
    if (!d || !['purchase', 'order', 'receive'].includes(save.kind)) return 'bad-purchase';
    if (save.kind === 'receive') {
      const o = purchaseOrderStatuses(getState(), now()).find((x) => x.id === d.poId);
      if (!o || !o.open) return 'order-closed';
      if (d.qty != null && !okQty(Number(d.qty))) return 'bad-purchase';
      return null;
    }
    if (!isText(d.item, 100) || !okQty(Number(d.qty)) || !okRate(d.rate)) return 'bad-purchase';
    if (d.unit != null && String(d.unit).length > 20) return 'bad-purchase';
    if (d.party != null && String(d.party).length > 100) return 'bad-purchase';
    return null;
  }
  /** The row the Purchases / Purchase-order form makes (stock goes up, or the order is "ordered"). */
  function addPurchase(save) {
    const bad = checkPurchase(save);
    if (bad) return { ok: false, code: bad };
    const st = getState();
    const order = save.kind === 'receive' ? purchaseOrderStatuses(st, now()).find((x) => x.id === save.draft.poId) : save.order;
    const { sheet, row } = purchaseRow({ ...save, order }, st, now());
    return add(sheet, { id: uid(), ...row });
  }

  /** draft = what ownerSale.saleTurn hands back on "yes": { productId, qty, party, rate, orderId }. */
  function checkSale(d) {
    if (!hasProduct(d?.productId)) return 'bad-sale';
    if (!Number.isInteger(d.qty) || d.qty <= 0) return 'bad-sale';
    if (!okRate(d.rate)) return 'bad-sale';
    if (d.party != null && String(d.party).length > 100) return 'bad-sale';
    if (d.qty > readyOf(getState(), d.productId)) return 'not-enough-stock'; // never sell more than is ready
    return null;
  }
  /** The row the Sales sheet makes. */
  function addSale(draft) {
    const bad = checkSale(draft);
    if (bad) return { ok: false, code: bad };
    return add('sales', { id: uid(), ...saleRow(draft, now()), by: 'owner-telegram' });
  }

  /** event = what voiceTask.taskTurn hands back on "yes" (one owner-only 'task' ledger event). */
  function addTask(event) {
    if (!appendEvent || event?.type !== 'task') return { ok: false, code: 'bad-task' };
    const r = appendEvent({ ...event, workerId: 0, by: 0, byName: null });
    return r.ok ? { ok: true, event: r.event } : { ok: false, code: 'bad-task' };
  }

  return { checkOrder, addOrder, checkPurchase, addPurchase, checkSale, addSale, addTask };
}
