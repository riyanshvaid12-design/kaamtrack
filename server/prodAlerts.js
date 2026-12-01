// Production alerts for the owner's Telegram, the moment something goes wrong (or a task is done):
// many rejects, a short handover, an unusual count, a task finished. Plain Hindi, one line each.
// (Stuck pieces are in the evening summary: they are about time passing, not one entry.)
import { tasksOf, taskDone } from '../src/lib/voiceTask.js';

const REJECT_SHARE = 0.1; // 10 % or more of the pieces rejected …
const REJECT_MIN = 3; // … and at least 3 pieces

const nameOf = (x) => x?.name?.hi || x?.name?.en || '';
function where(state, e) {
  const p = (state?.products ?? []).find((x) => x.id === e.productId);
  const s = p?.stages?.find((x) => x.id === e.stageId);
  const w = (state?.workers ?? []).find((x) => x.id === e.workerId);
  const design = p ? (p.code ? `डिज़ाइन ${p.code}` : nameOf(p)) : nameOf({ name: e.productName });
  return { design, stage: nameOf(s) || nameOf({ name: e.stageName }), worker: nameOf(w) || nameOf({ name: e.workerName }) || `#${e.workerId}` };
}

/** The alert lines for one saved entry (none for an ordinary one). */
export function productionAlerts(state, e) {
  if (!e || e.held) return [];
  const out = [];
  const { design, stage, worker } = where(state, e);
  if (e.type === 'work') {
    const total = (Number(e.good) || 0) + (Number(e.rejected) || 0);
    const bad = Number(e.rejected) || 0;
    if (bad >= REJECT_MIN && total > 0 && bad / total >= REJECT_SHARE)
      out.push(`⚠️ ज़्यादा ख़राब: ${worker} — ${design} ${stage}: ${total} में से ${bad} ख़राब (${Math.round((bad / total) * 100)}%)${e.reason ? ` · कारण: ${e.reason}` : ''}`);
    if (e.flag?.code === 'unusual-count') out.push(`🔎 जाँचिए: ${worker} ने ${design} ${stage} में ${total} पीस लिखे — रोज़ से बहुत ज़्यादा${e.flag.usual ? ` (आम तौर पर ~${e.flag.usual})` : ''}।`);
    if (e.flag?.code === 'duplicate') out.push(`🔎 जाँचिए: ${worker} की ${design} ${stage} की एंट्री दोबारा हुई (${e.good} पीस)।`);
    // A task this entry finished
    const day = new Date(e.ts ?? Date.now());
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    for (const t of tasksOf(state?.ledger ?? [], { date: iso, assignee: e.workerId })) {
      if (t.productId !== e.productId || t.stageId !== e.stageId || !(t.qty > 0)) continue;
      const done = taskDone(t, state.ledger);
      if (done >= t.qty && done - (Number(e.good) || 0) < t.qty) out.push(`✅ काम पूरा: ${worker} — ${design} ${stage}, ${t.qty} में से ${done} पीस।`);
    }
  }
  if (e.type === 'receive' && Number(e.shortfall) > 0)
    out.push(`⚠️ कम माल मिला: ${worker} — ${design} ${stage}: ${e.sent ?? '?'} भेजे, ${e.received} मिले (${e.shortfall} कम)।`);
  return out;
}
