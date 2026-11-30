// Audit: the daily reconciliation checks and the monthly audit pack.
// Pure: everything is rebuilt from the ledger + the owner's sheets, nothing is written.
//   Pieces:   order = waiting + in handover + rejected + disputed + finished   (per design)
//   Stock:    opening + finished − sold = ready, and ready never below 0     (per design)
//   Material: bought − used (by recipe) = left, and left never below 0       (per item)
//   Wages:    approved − paid = still to pay                                   (all workers)
import { reconcile } from './validate.js';
import { localName } from './i18n.js';
import { allSales, purchaseRows, readyStock, rawMaterials, wageApprovals, wagePayments, exportCsv } from './business.js';
import { countChecks } from './counts.js';

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const n = (v) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(v || 0);

/** One note per check: { tone: 'ok' | 'warn' | 'dispute', group, text }. */
export function auditChecks(state, lang = 'hi') {
  const hi = lang !== 'en';
  const out = [];
  for (const p of (state.products ?? []).filter((x) => x.stages?.length)) {
    const r = reconcile(state.ledger ?? [], p);
    const name = localName(p, lang);
    out.push({
      group: 'pieces',
      tone: r.ok ? 'ok' : 'dispute',
      text: hi
        ? `${name}: ऑर्डर ${n(r.target)} = ${n(r.waiting)} बाकी + ${n(r.inHandover)} हैंडओवर + ${n(r.rejected)} ख़राब + ${n(r.disputed)} विवाद + ${n(r.finished)} तैयार ${r.ok ? '✓' : `✗ (${n(r.total)})`}`
        : `${name}: order ${n(r.target)} = ${n(r.waiting)} waiting + ${n(r.inHandover)} handover + ${n(r.rejected)} rejected + ${n(r.disputed)} disputed + ${n(r.finished)} finished ${r.ok ? '✓' : `✗ (${n(r.total)})`}`,
    });
  }
  for (const s of readyStock(state)) {
    if (!s.opening && !s.finished && !s.sold) continue;
    const ok = s.ready >= 0 && s.opening + s.finished - s.sold === s.ready;
    const name = localName(s.product, lang);
    out.push({
      group: 'stock',
      tone: ok ? 'ok' : 'dispute',
      text: hi
        ? `${name}: पुराना ${n(s.opening)} + बने ${n(s.finished)} − बिके ${n(s.sold)} = तैयार ${n(s.ready)} ${ok ? '✓' : '✗ स्टॉक माइनस में'}`
        : `${name}: opening ${n(s.opening)} + finished ${n(s.finished)} − sold ${n(s.sold)} = ready ${n(s.ready)} ${ok ? '✓' : '✗ stock below zero'}`,
    });
  }
  for (const m of rawMaterials(state)) {
    const ok = m.left >= 0;
    out.push({
      group: 'material',
      tone: ok ? 'ok' : 'warn',
      text: hi
        ? `${m.item}: ख़रीदा ${n(m.qty)} − लगा ${n(m.used)} = बचा ${n(m.left)} ${m.unit} ${ok ? '✓' : '✗ ख़रीद से ज़्यादा इस्तेमाल — ख़रीद की एंट्री बाकी?'}`
        : `${m.item}: bought ${n(m.qty)} − used ${n(m.used)} = left ${n(m.left)} ${m.unit} ${ok ? '✓' : '✗ more used than bought — a purchase not entered?'}`,
    });
  }
  const approved = wageApprovals(state.ledger).reduce((a, e) => a + (Number(e.amount) || 0), 0);
  const paid = wagePayments(state.ledger).reduce((a, e) => a + (Number(e.amount) || 0), 0);
  if (approved || paid) {
    const due = Math.round((approved - paid) * 100) / 100;
    out.push({
      group: 'wages',
      tone: due >= 0 ? 'ok' : 'dispute',
      text: hi
        ? `मज़दूरी: मंज़ूर ₹${n(approved)} − दी गई ₹${n(paid)} = बाकी ₹${n(due)} ${due >= 0 ? '✓' : '✗'}`
        : `Wages: approved ₹${n(approved)} − paid ₹${n(paid)} = still to pay ₹${n(due)} ${due >= 0 ? '✓' : '✗'}`,
    });
  }
  // Money this month: what came in from sales and went out on purchases and wages.
  const month = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const sold = allSales(state).filter((s) => s.ts >= month).reduce((a, s) => a + (Number(s.amount) || 0), 0);
  const bought = purchaseRows(state).filter((r) => r.ts >= month).reduce((a, r) => a + (r.amount || 0), 0);
  const wagesPaid = wagePayments(state.ledger).filter((e) => e.ts >= month).reduce((a, e) => a + (Number(e.amount) || 0), 0);
  if (sold || bought || wagesPaid) {
    const net = Math.round((sold - bought - wagesPaid) * 100) / 100;
    out.push({
      group: 'money',
      tone: 'ok',
      text: hi
        ? `इस महीने पैसा: बिक्री ₹${n(sold)} − ख़रीद ₹${n(bought)} − मज़दूरी ₹${n(wagesPaid)} = ₹${n(net)}`
        : `Money this month: sales ₹${n(sold)} − purchases ₹${n(bought)} − wages paid ₹${n(wagesPaid)} = ₹${n(net)}`,
    });
  }
  // What the owner counted by voice (godown stock, cash box) against the books.
  out.push(...countChecks(state, lang));
  return out;
}

/** Does this ledger event match the audit filters? (A correction matches when what it corrects matches.) */
export function auditFilter(ledger, { productId, stageId, workerId, from = -Infinity } = {}) {
  const byId = new Map((ledger ?? []).map((e) => [e.id, e]));
  const match = (e) => {
    if (!e) return false;
    if (e.type === 'reversal' && e.reverses) {
      const target = byId.get(e.reverses);
      if (target) return Number(e.ts) >= from && match({ ...target, ts: e.ts });
    }
    if (productId && e.productId !== productId) return false;
    if (stageId && e.stageId !== stageId) return false;
    if (workerId != null && String(e.workerId) !== String(workerId) && String(e.payee ?? '') !== String(workerId)) return false;
    return Number(e.ts) >= from;
  };
  return new Set((ledger ?? []).filter(match).map((e) => e.id));
}

/**
 * The monthly audit pack, as one CSV that opens in Excel:
 * the checks, the month's report (stock, sales, wages, raw material, orders) and every ledger entry of the month.
 */
export function auditPackCsv(state, auditRows, lang = 'hi', now = new Date()) {
  const hi = lang !== 'en';
  const lines = [];
  lines.push([csvCell(hi ? 'ऑडिट पैक — इस महीने' : 'Audit pack — this month'), csvCell(state.business?.name ?? '')].join(','), '');
  lines.push(csvCell(hi ? 'मिलान (रोज़ की जाँच)' : 'Reconciliation checks'));
  for (const c of auditChecks(state, lang)) lines.push([csvCell(c.tone === 'ok' ? '✓' : '✗'), csvCell(c.text)].join(','));
  lines.push('', exportCsv(state, 'month', lang, now), '');
  lines.push(csvCell(hi ? 'इस महीने की हर एंट्री' : 'Every entry this month'));
  if (auditRows?.columns) {
    lines.push(auditRows.columns.map((c) => csvCell(c.label)).join(','));
    for (const r of auditRows.rows) lines.push(auditRows.columns.map((c) => csvCell(r[c.key])).join(','));
  }
  return lines.join('\r\n');
}

export const monthStart = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), 1).getTime();
