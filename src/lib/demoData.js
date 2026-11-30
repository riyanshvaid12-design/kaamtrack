// Generates a realistic, rule-respecting ledger over the last few days for every product:
// work entries (with some rejects), handover receipts, and one short receipt (a dispute),
// so the owner dashboard can be demoed without speaking dozens of entries.
import { REJECT_REASONS } from '../data/products.js';
import { settleReceipt, stageBalances } from './validate.js';

const rand = (n) => Math.floor(Math.random() * n);

export function generateDemoEvents({ products, workers, existingLedger = [], days = 3, stepsPerProduct = 34 }) {
  const usable = products.filter((p) => p.stages.length && p.targetQty > 0);
  if (!usable.length || !workers.length) return [];
  const ledger = existingLedger.map((e) => ({ ...e }));
  const events = [];
  let seq = 0;
  let disputeMade = false;
  const push = (e) => {
    const ev = { ...e, id: `demo-${Date.now().toString(36)}-${seq}`, ts: seq++, raw: '[demo]' };
    events.push(ev);
    ledger.push(ev);
    return ev;
  };

  for (const [pi, product] of usable.entries()) {
    for (let i = 0; i < stepsPerProduct; i++) {
      const rows = stageBalances(ledger, product);
      // Possible moves: confirm a handover, or work pieces that are available.
      const moves = [
        ...rows.filter((r) => r.awaiting > 0).map((r) => ({ kind: 'receive', r })),
        ...rows.filter((r) => r.available > 0).map((r) => ({ kind: 'work', r })),
      ];
      if (!moves.length) break;
      const { kind, r } = moves[rand(moves.length)];
      const worker = workers[(r.index + pi * 2 + rand(2) * 3) % workers.length];
      const base = { productId: product.id, stageId: r.stage.id, workerId: worker.id };

      if (kind === 'receive') {
        // Usually receive the whole oldest batch; once, come up a few pieces short.
        const oldest = settleReceipt(ledger, product, r.index, r.awaiting).settles[0];
        let received = oldest.sent;
        if (!disputeMade && received > 10 && r.index >= 2) {
          received -= 2 + rand(4);
          disputeMade = true;
        }
        push({ type: 'receive', ...base, received, ...settleReceipt(ledger, product, r.index, received) });
      } else {
        const chunk = Math.max(5, Math.round((r.available * (0.3 + Math.random() * 0.5)) / 5) * 5);
        const total = Math.min(r.available, chunk);
        const rejected = total > 10 && Math.random() < 0.25 ? 1 + rand(3) : 0;
        const reason = rejected ? REJECT_REASONS[rand(REJECT_REASONS.length)].hi : '';
        push({ type: 'work', ...base, good: total - rejected, rejected, reason });
      }
    }
  }

  // Spread over the days, 9am–7pm, never in the future; order (and so FIFO handover) is kept.
  const now = new Date();
  const firstDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9).getTime() - (days - 1) * 86400000;
  events.sort((a, b) => a.ts - b.ts);
  const latest = Date.now() - 60000;
  events.forEach((e, i) => {
    const pos = (i / events.length) * days;
    const day = Math.floor(pos);
    e.ts = Math.min(firstDay + day * 86400000 + (pos - day) * 10 * 3600000, latest - (events.length - i) * 1000);
  });
  return events;
}
