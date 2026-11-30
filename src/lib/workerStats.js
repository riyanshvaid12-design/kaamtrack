// Per-worker numbers for the worker screen and the "doubtful entry" checks.
// Pure (no React, no DOM) so the voice dialog tests and the server can use it too.
//
// A doubtful entry is not refused: the worker hears why it looks odd and confirms it,
// and the saved entry carries `flag: { code, ... }` so the owner can check it later.
import { effectiveEvents, workEvents } from './validate.js';
import { heldEvents } from './workerJoin.js';

const HISTORY_MIN = 3; // need this many past entries before calling anything "unusual"
const dayStart = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
const rateOf = (stage) => (Number.isFinite(Number(stage?.rate)) ? Number(stage.rate) : 0);

function median(list) {
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** The worker's usual pieces per entry at this stage (or overall), or null if too little history. */
export function usualCount(ledger, workerId, stageId) {
  const mine = workEvents(ledger).filter((e) => e.workerId === workerId);
  const atStage = mine.filter((e) => e.stageId === stageId);
  const pool = (atStage.length >= HISTORY_MIN ? atStage : mine).slice(-20);
  if (pool.length < HISTORY_MIN) return null;
  return median(pool.map((e) => e.good + e.rejected));
}

/**
 * Does this work entry look doubtful?  Returns null, or
 *   { code: 'unusual-count', usual }  — far more than the worker usually reports
 *   { code: 'many-rejects' }          — a large share of the pieces rejected
 */
export function doubtOf(entry, ledger) {
  if (entry.type && entry.type !== 'work') return null;
  const total = (entry.good ?? 0) + (entry.rejected ?? 0);
  const usual = usualCount(ledger, entry.workerId, entry.stageId);
  if (usual != null && total >= usual * 3 && total - usual >= 20) return { code: 'unusual-count', usual };
  const rejected = entry.rejected ?? 0;
  if (rejected >= 5 && rejected >= total * 0.3) return { code: 'many-rejects' };
  return null;
}

/** Entries the worker confirmed despite a warning — for the owner to check. */
export const flaggedEntries = (ledger) => effectiveEvents(ledger ?? []).filter((e) => e.flag);

/** Today's tally for one worker: pieces, rejects, ₹ earned (good pieces × stage rate), and entries. */
export function todayTally(ledger, products, workerId, now = new Date()) {
  const from = dayStart(now);
  const today = (ledger ?? []).filter((e) => e.workerId === workerId && e.ts >= from);
  // The whole ledger, not just today's slice: an owner's 'worker-approve' makes held entries count.
  const live = new Set(effectiveEvents(ledger ?? []).map((e) => e.id));
  const held = new Set(heldEvents(ledger).map((e) => e.id));
  const stageOf = (e) => products.find((p) => p.id === e.productId)?.stages.find((s) => s.id === e.stageId);
  let good = 0;
  let rejected = 0;
  let earned = 0;
  let received = 0;
  for (const e of today) {
    if (!live.has(e.id)) continue;
    if (e.type === 'work') {
      good += e.good;
      rejected += e.rejected;
      earned += e.good * rateOf(stageOf(e));
    } else if (e.type === 'receive') received += e.received;
  }
  return {
    good,
    rejected,
    received,
    earned: Math.round(earned * 100) / 100,
    entries: today
      .filter((e) => e.type !== 'reversal')
      .map((e) => ({ ...e, live: live.has(e.id), held: held.has(e.id), earned: e.type === 'work' ? e.good * rateOf(stageOf(e)) : 0 }))
      .reverse(),
  };
}
