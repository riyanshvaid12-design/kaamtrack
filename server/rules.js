// What the server accepts. It re-runs the SAME validation functions the browser uses
// (src/lib/validate.js), so two devices racing each other can't push a stage below zero.
import { validateReceive, validateReversal, validateWork } from '../src/lib/validate.js';
import { SETUP_KEYS } from '../src/lib/ledgerShape.js';
import { sizeById } from '../src/lib/sizes.js';
import { reversalKeepsStock, validateSale, validateWageApproval, validateWagePaid } from '../src/lib/business.js';
import { checkTask } from '../src/lib/voiceTask.js';
import { canConfirmPurchases } from '../src/lib/workerJoin.js';

/**
 * May this reversal go through WITHOUT the owner PIN? Yes when a worker undoes their own entry,
 * or when an approved supervisor corrects someone's. Anyone else needs the owner PIN.
 * (An unknown target is let through here; applyRules then answers 'nothing-to-reverse'.)
 */
export function reversalNeedsOwner(event, state) {
  if (event?.type !== 'reversal') return false;
  const target = state.ledger.find((e) => e.id === event.reverses);
  if (!target || target.workerId === event.workerId) return false;
  return !canConfirmPurchases(state.workers?.find((w) => w.id === event.workerId));
}

const TYPES = new Set(['work', 'receive', 'reversal', 'sale', 'wage-approval', 'wage-paid', 'worker-approve', 'task']);
/** Ledger types only the owner may add (the server asks for the owner PIN). Supervisors give tasks via /api/worker/task. */
export const OWNER_TYPES = new Set(['wage-approval', 'wage-paid', 'worker-approve', 'task']);
const isInt = (n) => Number.isInteger(n) && n >= 0;
const isStr = (s, max = 200) => typeof s === 'string' && s.length > 0 && s.length <= max;

/** Structural check. Returns an error message, or null if the event is well-formed. */
export function checkShape(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return 'event must be an object';
  if (!isStr(e.id, 100)) return 'id missing';
  if (!Number.isFinite(e.ts)) return 'ts missing';
  if (!TYPES.has(e.type)) return `unknown type "${e.type}"`;
  if (!Number.isInteger(e.workerId)) return 'workerId missing';
  if (e.raw != null && (typeof e.raw !== 'string' || e.raw.length > 2000)) return 'raw too long';
  if (e.type === 'work') {
    if (!isStr(e.productId) || !isStr(e.stageId)) return 'productId/stageId missing';
    if (!isInt(e.good) || !isInt(e.rejected) || e.good + e.rejected === 0) return 'bad counts';
    if (e.rejected > 0 && !isStr(e.reason, 300)) return 'rejects need a reason';
  }
  if (e.sizeId != null && !isStr(e.sizeId, 100)) return 'bad sizeId';
  if (e.type === 'receive') {
    if (!isStr(e.productId) || !isStr(e.stageId)) return 'productId/stageId missing';
    if (!isInt(e.received) || e.received === 0) return 'bad received count';
  }
  if (e.type === 'sale') {
    if (!isStr(e.productId)) return 'productId missing';
    if (!isInt(e.qty) || e.qty === 0) return 'bad sale count';
    if (e.party != null && (typeof e.party !== 'string' || e.party.length > 200)) return 'party too long';
  }
  if (e.type === 'wage-approval' || e.type === 'wage-paid') {
    if (!Number.isInteger(e.payee)) return 'payee missing';
    if (!isStr(e.from, 10) || !isStr(e.to, 10)) return 'period missing';
    if (!Number.isFinite(e.amount) || e.amount < 0 || !isInt(e.pieces)) return 'bad amount';
  }
  if (e.type === 'worker-approve' && !Number.isInteger(e.payee)) return 'payee missing';
  if (e.type === 'task') {
    if (!Number.isInteger(e.assignee)) return 'assignee missing';
    if (!isStr(e.productId) || !isStr(e.stageId)) return 'productId/stageId missing';
    if (!isInt(e.qty) || e.qty === 0) return 'bad task count';
    if (!isStr(e.date, 10)) return 'date missing';
  }
  if (e.type === 'reversal') {
    if (!isStr(e.reverses, 100)) return 'reverses missing';
    if (!isStr(e.reason, 300)) return 'a correction needs a reason';
  }
  return null;
}

/**
 * Business rules against the current server state.
 * Returns { ok: true, event } (receipts get their handover settlement recomputed here,
 * so the server's numbers are authoritative) or { ok: false, code }.
 */
export function applyRules(event, state) {
  const ctx = { ledger: state.ledger, products: state.products, workers: state.workers };
  if (event.sizeId != null && (event.type === 'work' || event.type === 'sale')) {
    const product = state.products?.find((p) => p.id === event.productId);
    if (!sizeById(product, event.sizeId)) return { ok: false, code: 'unknown-size' };
  }
  if (event.type === 'work') {
    const check = validateWork(event, ctx);
    return check.ok ? { ok: true, event } : { ok: false, code: check.code };
  }
  if (event.type === 'receive') {
    const check = validateReceive(event, ctx);
    if (!check.ok) return { ok: false, code: check.code };
    return { ok: true, event: { ...event, sent: check.sent, shortfall: check.shortfall, settles: check.settles } };
  }
  if (event.type === 'sale') {
    // Price comes from the catalogue on the server, so every device records the same amount.
    const check = validateSale(event, state);
    if (!check.ok) return { ok: false, code: check.code };
    return { ok: true, event: { ...event, price: check.price, amount: check.price * event.qty } };
  }
  if (event.type === 'wage-approval') {
    const check = validateWageApproval(event, state);
    return check.ok ? { ok: true, event } : { ok: false, code: check.code };
  }
  if (event.type === 'wage-paid') {
    const check = validateWagePaid(event, state);
    return check.ok ? { ok: true, event } : { ok: false, code: check.code };
  }
  if (event.type === 'worker-approve') {
    // The owner says "yes, my worker": their held entries start to count (a repeat is harmless).
    if (!state.workers?.some((w) => w.id === event.payee)) return { ok: false, code: 'unknown-worker' };
    return { ok: true, event };
  }
  if (event.type === 'task') {
    // A task for a worker (owner, or a supervisor through /api/worker/task). Progress is derived, never stored.
    const code = checkTask(event, state);
    return code ? { ok: false, code } : { ok: true, event };
  }
  // reversal
  const target = state.ledger.find((x) => x.id === event.reverses);
  if (!target) return { ok: false, code: 'nothing-to-reverse' };
  if (state.ledger.some((x) => x.type === 'reversal' && x.reverses === target.id)) return { ok: false, code: 'already-reversed' };
  if (target.type === 'sale') return { ok: true, event };
  if (!reversalKeepsStock(target, state)) return { ok: false, code: 'cannot-reverse' };
  const check = validateReversal(target, state.ledger, state.products);
  return check.ok ? { ok: true, event } : { ok: false, code: check.code };
}

/** Light structural check for setup saves. Returns an error message or null. */
export function checkSetup(body) {
  if (!body || typeof body !== 'object') return 'setup must be an object';
  const unknown = Object.keys(body).filter((k) => !SETUP_KEYS.includes(k));
  if (unknown.length) return `unknown setup keys: ${unknown.join(', ')}`;
  if (body.business && typeof body.business !== 'object') return 'business must be an object';
  for (const k of ['products', 'workers', 'orders', 'sales', 'purchases', 'purchaseOrders']) {
    if (k in body && !Array.isArray(body[k])) return `${k} must be an array`;
  }
  if (body.products?.some((p) => !isStr(p.id) || !Array.isArray(p.stages) || p.stages.some((s) => !isStr(s.id)))) {
    return 'every product and stage needs an id';
  }
  if (body.workers?.some((w) => !Number.isInteger(w.id))) return 'every worker needs a numeric id';
  return null;
}
