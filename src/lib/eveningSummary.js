// The owner's evening summary: built by the app itself at the owner's set time (default 7 PM).
// Pieces made, wages, stock, late orders, things to check, pending purchases, new workers, and
// tasks that are behind. Pure (browser + Node): the owner screen shows it as a notification /
// banner, reads it aloud, and opens WhatsApp with it typed in (a wa.me link — nothing is sent
// automatically).
import { disputes } from './validate.js';
import { qualityAlerts } from './quality.js';
import { materialAlerts, orderStatuses, purchaseOrderStatuses, readyStock, wageSheet } from './business.js';
import { workEvents } from './validate.js';
import { purchasesToCheck } from './voicePurchase.js';
import { pendingWorkers } from './workerJoin.js';
import { boardLine, isoDay, minutesOf, summaryTime, taskBoard } from './voiceTask.js';

const fmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const N = (v) => fmt.format(Math.round(Number(v) || 0));
const nameIn = (thing, lang) => {
  const n = thing?.name ?? thing;
  if (typeof n === 'string') return n;
  return n?.[lang] || n?.en || n?.hi || '';
};

/** Has today's summary time come? */
export const summaryDue = (business, now = new Date()) => now.getHours() * 60 + now.getMinutes() >= minutesOf(summaryTime(business));

/** "7:00 PM" / "शाम 7:00" for a 'HH:MM'. */
export function timeLabel(hhmm, lang = 'hi') {
  const [h, m] = String(hhmm).split(':').map(Number);
  const h12 = ((h + 11) % 12) + 1;
  if (lang === 'en') return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  const part = h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : h < 20 ? 'शाम' : 'रात';
  return `${part} ${h12}:${String(m).padStart(2, '0')}`;
}

/**
 * { title, lines: [{ key, text, tone: 'ok'|'warn' }], text (for WhatsApp), speech, alerts }.
 * alerts = how many lines need the owner's attention (late orders, checks, tasks behind…).
 */
export function eveningSummary(state, lang = 'hi', now = new Date()) {
  const hi = lang === 'hi';
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const lines = [];
  const add = (key, text, tone = 'ok') => text && lines.push({ key, text, tone });
  const safe = (fn, fallback) => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };

  // Pieces made
  const work = workEvents(state.ledger ?? []).filter((e) => e.ts >= dayStart);
  const good = work.reduce((n, e) => n + (Number(e.good) || 0), 0);
  const rejected = work.reduce((n, e) => n + (Number(e.rejected) || 0), 0);
  const people = new Set(work.map((e) => e.workerId)).size;
  add(
    'made',
    work.length
      ? hi
        ? `आज ${N(good)} पीस बने${rejected ? `, ${N(rejected)} ख़राब` : ''}। ${N(people)} कारीगरों ने काम किया।`
        : `${N(good)} pieces made today${rejected ? `, ${N(rejected)} rejected` : ''}. ${N(people)} worker${people === 1 ? '' : 's'} reported work.`
      : hi
        ? 'आज कोई काम दर्ज नहीं हुआ।'
        : 'No work was recorded today.',
    work.length ? 'ok' : 'warn',
  );

  // Stuck lots and reject spikes (facts only)
  const qa = safe(() => qualityAlerts(state, now, lang), []);
  if (qa.length) add('quality', qa.map((x) => x.text).join(' '), 'warn');

  // Wages
  const wages = safe(() => wageSheet(state, 'today', lang, now).rows.reduce((n, r) => n + r.amount, 0), 0);
  add('wages', hi ? `आज की मज़दूरी ₹${N(wages)}।` : `Today's wages: ₹${N(wages)}.`);

  // Stock
  const ready = safe(() => readyStock(state).reduce((n, r) => n + r.ready, 0), 0);
  add('stock', hi ? `तैयार स्टॉक ${N(ready)} पीस।` : `Ready stock: ${N(ready)} pieces.`);
  const material = safe(() => materialAlerts(state, lang), []);
  if (material.length) add('material', hi ? `कच्चा माल: ${material.map((a) => a.text).join('; ')}।` : `Raw material: ${material.map((a) => a.text).join('; ')}.`, 'warn');

  // Orders: late, or won't be ready in time
  const orders = safe(() => orderStatuses(state, lang).filter(Boolean), []);
  const late = orders.filter((o) => o.overdue);
  const behind = orders.filter((o) => o.behind);
  const ordName = (o) => `${hi ? 'ऑर्डर' : 'order'} ${o.number}${o.customer ? ` (${o.customer})` : ''}`;
  if (late.length) add('late', hi ? `तारीख़ निकल गई: ${late.map(ordName).join(', ')}।` : `Past due: ${late.map(ordName).join(', ')}.`, 'warn');
  if (behind.length) add('behind', hi ? `समय पर नहीं बनेंगे: ${behind.map(ordName).join(', ')}।` : `Won't be ready in time: ${behind.map(ordName).join(', ')}.`, 'warn');
  if (!late.length && !behind.length && orders.some((o) => o.status !== 'delivered')) add('orders', hi ? 'सभी ऑर्डर समय पर चल रहे हैं।' : 'All open orders are on time.');

  // Tasks given to workers
  const board = safe(() => taskBoard(state, { now }).filter((r) => r.status !== 'upcoming'), []);
  if (board.length) {
    const done = board.filter((r) => r.status === 'done').length;
    const slow = board.filter((r) => r.status === 'behind' || r.status === 'slow');
    add('tasks', hi ? `दिए गए काम: ${N(board.length)} में से ${N(done)} पूरे।` : `Tasks: ${N(done)} of ${N(board.length)} complete.`, slow.length ? 'warn' : 'ok');
    if (slow.length) add('tasksBehind', `${hi ? 'पीछे' : 'Behind'}: ${slow.map((r) => boardLine(r, state, lang)).join('; ')}${hi ? '।' : '.'}`, 'warn');
  }

  // Things to check
  const toCheck = safe(() => purchasesToCheck(state).length, 0);
  const short = safe(() => disputes(state.ledger ?? []).filter((e) => e.ts >= dayStart).length, 0);
  const checks = [
    toCheck ? (hi ? `${N(toCheck)} ख़रीद की जाँच और रेट` : `${N(toCheck)} purchase${toCheck === 1 ? '' : 's'} to check and rate`) : '',
    short ? (hi ? `${N(short)} हैंडओवर में माल कम मिला` : `${N(short)} handover${short === 1 ? '' : 's'} came up short`) : '',
  ].filter(Boolean);
  if (checks.length) add('check', `${hi ? 'देखना है' : 'To check'}: ${checks.join(', ')}${hi ? '।' : '.'}`, 'warn');

  // Purchases still on their way
  const open = safe(() => purchaseOrderStatuses(state, now).filter((o) => o.open), []);
  if (open.length) {
    const overdue = open.filter((o) => o.overdue).length;
    add(
      'po',
      hi
        ? `${N(open.length)} ख़रीद ऑर्डर का माल आना बाकी${overdue ? `, ${N(overdue)} की तारीख़ निकल गई` : ''}।`
        : `${N(open.length)} purchase order${open.length === 1 ? '' : 's'} still to arrive${overdue ? `, ${N(overdue)} overdue` : ''}.`,
      overdue ? 'warn' : 'ok',
    );
  }

  // New workers waiting for approval
  const waiting = pendingWorkers(state.workers);
  if (waiting.length) {
    const names = waiting.map((w) => nameIn(w, lang) || `#${w.id}`).join(', ');
    add('workers', hi ? `नए कारीगर मंज़ूरी के इंतज़ार में: ${names}।` : `New workers waiting for approval: ${names}.`, 'warn');
  }

  const date = now.toLocaleDateString(hi ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short' });
  const biz = state.business?.name || 'KaamTrack';
  const title = hi ? `${biz} — ${date} शाम का सारांश` : `${biz} — evening summary, ${date}`;
  const text = `${title}\n\n${lines.map((l) => `${l.tone === 'warn' ? '⚠️' : '•'} ${l.text}`).join('\n')}`;
  const speech = (hi ? 'आज शाम का सारांश। ' : "This evening's summary. ") + lines.map((l) => l.text).join(' ');
  return { title, date: isoDay(now), lines, text, speech, alerts: lines.filter((l) => l.tone === 'warn').length };
}

/** WhatsApp with the summary typed in. The owner picks the chat and taps send. */
export const whatsappLink = (text, phone = '') => `https://wa.me/${String(phone).replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
