// Quality and "stuck lot" watchers — pure, rebuilt from the ledger like every other sheet.
//   qualityReport(state, { from, to })  reject % by stage and by worker, top defect reasons
//   rejectSpikes(state, now)            a worker or stage whose reject % jumped (last 2 days vs the 30 before)
//   stuckLots(state, now)               pieces waiting at a stage with no movement for N days
// Alerts state facts only (no blame words), as the plan asks.
import { effectiveEvents } from './validate.js';
import { wipByStage } from './business.js';
import { localName } from './i18n.js';
import { REJECT_REASONS } from '../data/products.js';

const DAY = 86400000;
const num = (v) => Number(v) || 0;
const pct = (bad, good) => (bad + good > 0 ? Math.round((bad / (bad + good)) * 1000) / 10 : 0);
const N = (v) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(v || 0);

const works = (state) => effectiveEvents(state.ledger ?? []).filter((e) => e.type === 'work');
const reasonLabel = (reason, lang) => {
  const known = REJECT_REASONS.find((r) => r.hi === reason || r.en === reason);
  return (known ? known[lang === 'en' ? 'en' : 'hi'] : reason) || (lang === 'en' ? 'not given' : 'वजह नहीं बताई');
};

/** Reject % for a period. from/to are ms timestamps (to exclusive); both optional. */
export function qualityReport(state, { from = 0, to = Infinity, lang = 'hi' } = {}) {
  const ev = works(state).filter((e) => e.ts >= from && e.ts < to);
  const products = new Map((state.products ?? []).map((p) => [p.id, p]));
  const workers = new Map((state.workers ?? []).map((w) => [w.id, w]));
  const byStage = new Map();
  const byWorker = new Map();
  const reasons = new Map();
  let good = 0;
  let rejected = 0;
  for (const e of ev) {
    const g = num(e.good);
    const r = num(e.rejected);
    good += g;
    rejected += r;
    const sk = `${e.productId}/${e.stageId}`;
    const s = byStage.get(sk) ?? { productId: e.productId, stageId: e.stageId, good: 0, rejected: 0 };
    s.good += g;
    s.rejected += r;
    byStage.set(sk, s);
    const w = byWorker.get(e.workerId) ?? { workerId: e.workerId, good: 0, rejected: 0 };
    w.good += g;
    w.rejected += r;
    byWorker.set(e.workerId, w);
    if (r > 0) {
      const label = reasonLabel(e.reason, lang);
      reasons.set(label, (reasons.get(label) ?? 0) + r);
    }
  }
  const stageName = (s) => {
    const p = products.get(s.productId);
    const st = p?.stages?.find((x) => x.id === s.stageId);
    return { product: localName(p, lang) || s.productId, stage: localName(st, lang) || s.stageId };
  };
  return {
    good,
    rejected,
    pct: pct(rejected, good),
    byStage: [...byStage.values()].map((s) => ({ ...s, ...stageName(s), pct: pct(s.rejected, s.good) })).sort((a, b) => b.pct - a.pct),
    byWorker: [...byWorker.values()]
      .map((w) => ({ ...w, worker: localName(workers.get(w.workerId), lang) || `#${w.workerId}`, pct: pct(w.rejected, w.good) }))
      .sort((a, b) => b.pct - a.pct),
    reasons: [...reasons].map(([reason, n]) => ({ reason, n, share: rejected ? Math.round((n / rejected) * 100) : 0 })).sort((a, b) => b.n - a.n),
  };
}

/**
 * Reject % jumped: last `recentDays` vs the 30 days before. A spike needs at least 5 rejected pieces
 * recently, and a rate at least double the usual and 5 points above it.
 */
export function rejectSpikes(state, now = new Date(), { recentDays = 2, lang = 'hi' } = {}) {
  const t = now.getTime();
  const recent = qualityReport(state, { from: t - recentDays * DAY, to: t + 1, lang });
  const before = qualityReport(state, { from: t - (recentDays + 30) * DAY, to: t - recentDays * DAY, lang });
  const spike = (cur, old) => cur.rejected >= 5 && cur.pct >= Math.max(old ? old.pct * 2 : 0, (old?.pct ?? 0) + 5);
  const out = [];
  for (const w of recent.byWorker) {
    const old = before.byWorker.find((x) => x.workerId === w.workerId);
    if (spike(w, old)) out.push({ kind: 'worker', name: w.worker, pct: w.pct, usual: old?.pct ?? 0, rejected: w.rejected });
  }
  for (const s of recent.byStage) {
    const old = before.byStage.find((x) => x.productId === s.productId && x.stageId === s.stageId);
    if (spike(s, old)) out.push({ kind: 'stage', name: `${s.stage} (${s.product})`, pct: s.pct, usual: old?.pct ?? 0, rejected: s.rejected });
  }
  return out;
}

/** Owner setting: business.stuckDays (default 2). */
export const stuckDaysOf = (business) => Math.max(1, Math.round(num(business?.stuckDays)) || 2);

/** Pieces waiting at a stage (or in handover to it) with no work or handover there for N days. */
export function stuckLots(state, now = new Date(), { lang = 'hi' } = {}) {
  const days = stuckDaysOf(state.business);
  const t = now.getTime();
  const last = new Map(); // productId/stageId → last movement ts (work at that stage, or a handover into it)
  const firstStage = new Map((state.products ?? []).map((p) => [p.id, p.stages?.[0]?.id]));
  for (const e of effectiveEvents(state.ledger ?? [])) {
    if (e.type !== 'work' && e.type !== 'receive') continue;
    const k = `${e.productId}/${e.stageId}`;
    last.set(k, Math.max(last.get(k) ?? 0, e.ts));
  }
  const out = [];
  for (const p of wipByStage(state, lang)) {
    for (const [i, s] of p.stages.entries()) {
      const waiting = s.waiting + s.inHandover;
      // The first stage's "waiting" is the order not yet started — that is planning, not a stuck lot.
      if (waiting <= 0 || (i === 0 && s.stageId === firstStage.get(p.productId))) continue;
      const k = `${p.productId}/${s.stageId}`;
      // When did pieces arrive here? The previous stage's last work is when they were handed on.
      const prev = p.stages[i - 1];
      const arrived = prev ? last.get(`${p.productId}/${prev.stageId}`) ?? 0 : 0;
      const moved = Math.max(last.get(k) ?? 0, arrived);
      if (!moved) continue;
      const idle = Math.floor((t - moved) / DAY);
      if (idle >= days) out.push({ productId: p.productId, product: p.product, stageId: s.stageId, stage: s.stage, waiting, days: idle });
    }
  }
  return out.sort((a, b) => b.days - a.days);
}

/** Alert lines for the dashboard / evening summary: { tone, text }. */
export function qualityAlerts(state, now = new Date(), lang = 'hi') {
  const hi = lang !== 'en';
  // Only the worst few, so the "to check" list stays readable; the rest are counted in one line.
  const lots = stuckLots(state, now, { lang });
  const spikes = rejectSpikes(state, now, { lang });
  const more = lots.length > 3 ? [{ tone: 'warn', text: hi ? `और ${lots.length - 3} लॉट भी अटके हैं (स्टेज रिपोर्ट देखें)।` : `${lots.length - 3} more lots are stuck (see the stage report).` }] : [];
  return [
    ...lots.slice(0, 3).map((l) => ({
      tone: 'warn',
      text: hi
        ? `अटका हुआ लॉट: ${l.product} के ${N(l.waiting)} पीस ${l.stage} पर ${N(l.days)} दिन से आगे नहीं बढ़े।`
        : `Stuck lot: ${N(l.waiting)} pieces of ${l.product} at ${l.stage} have not moved for ${N(l.days)} days.`,
    })),
    ...more,
    ...spikes.slice(0, 2).map((s) => ({
      tone: 'warn',
      text: hi
        ? `ख़राब माल बढ़ा: ${s.name} — पिछले 2 दिन में ${N(s.pct)}% ख़राब (आम तौर पर ${N(s.usual)}%)।`
        : `Rejects up: ${s.name} — ${N(s.pct)}% rejected in the last 2 days (usually ${N(s.usual)}%).`,
    })),
  ];
}
