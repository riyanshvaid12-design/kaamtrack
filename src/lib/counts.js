// Counting what is really there, by voice, and checking it against the books (plan C7 and C9):
//   "godown mein 38 kg resham hai"  → compared with raw material left (bought − used)
//   "galle mein 12,400 hai"         → compared with the cash book: last count + sales − purchases − wages paid
// The count is kept in business.counts (last 60), so the audit can show the latest of each.
import { normalizeText } from './parse.js';
import { findNumbers } from './numbers.js';
import { allSales, dateOf, purchaseRows, rawMaterials, wagePayments } from './business.js';
import { itemLabel, parsePurchase } from './voicePurchase.js';

const inr = (v) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(v) || 0);
const N = (v) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(Number(v) || 0);
const CASH = /(galle|galla|gall[ae]|गल्ले|गल्ला|गल्ले|गल्लें|tijori|तिजोरी|cash in hand|cash box|hath mein cash|haath mein|हाथ में नकद|नकद गिन|cash count|counted cash)/i;
const COUNT = /(godown|गोदाम|गोडाउन|gin ke|gin kar|ginke|गिनकर|गिन के|counted|physical count|stock count|गिनती)/i;
const ASK = /\?|कितन|kitn|how much|how many|kya hai|क्या है/i;

const nums = (text) => findNumbers(normalizeText(text).split(' ').filter(Boolean));

/** Cash the books expect now: last counted cash + sales − purchases − wages paid since that count. */
export function cashBook(state, now = new Date()) {
  const counts = (state.business?.counts ?? []).filter((c) => c.kind === 'cash');
  const last = counts[counts.length - 1];
  if (!last) return null;
  const since = last.ts;
  const t = now.getTime();
  const sales = allSales(state).filter((s) => s.ts > since && s.ts <= t).reduce((n, s) => n + (Number(s.amount) || 0), 0);
  const buys = purchaseRows(state).filter((r) => r.ts > since && r.ts <= t).reduce((n, r) => n + (r.amount || 0), 0);
  const wages = wagePayments(state.ledger ?? []).filter((e) => e.ts > since && e.ts <= t).reduce((n, e) => n + (Number(e.amount) || 0), 0);
  return { from: last, sales, buys, wages, expected: last.amount + sales - buys - wages };
}

/**
 * One owner sentence → null (not a count) or { say, record } — record goes into business.counts.
 */
export function countTurn(text, state, { lang = 'hi', now = new Date() } = {}) {
  const raw = String(text ?? '');
  if (ASK.test(raw)) return null;
  const hi = lang !== 'en';
  const ts = now.getTime();
  if (CASH.test(raw)) {
    const amount = nums(raw).map((x) => x.value).sort((a, b) => b - a)[0];
    if (!(amount >= 0)) return null;
    const book = cashBook(state, now);
    const record = { kind: 'cash', amount, ts, date: dateOf(ts), expected: book ? book.expected : null };
    if (!book)
      return {
        record,
        say: hi
          ? `ठीक है, गल्ले में ₹${inr(amount)} लिख लिया। आगे की बिक्री, ख़रीद और मज़दूरी से अगली गिनती इसी से मिलाऊँगा।`
          : `Noted: ₹${inr(amount)} in the cash box. The next count will be checked against this plus sales, purchases and wages.`,
      };
    const diff = Math.round((amount - book.expected) * 100) / 100;
    const head = hi
      ? `हिसाब से ₹${inr(book.expected)} होने चाहिए (पिछली गिनती ₹${inr(book.from.amount)} + बिक्री ₹${inr(book.sales)} − ख़रीद ₹${inr(book.buys)} − मज़दूरी ₹${inr(book.wages)})।`
      : `The books say ₹${inr(book.expected)} (last count ₹${inr(book.from.amount)} + sales ₹${inr(book.sales)} − purchases ₹${inr(book.buys)} − wages ₹${inr(book.wages)}).`;
    const tail = !diff
      ? hi ? ' पूरा मिल गया ✓' : ' It matches ✓'
      : hi
        ? ` आपने ₹${inr(amount)} गिने — ₹${inr(Math.abs(diff))} ${diff > 0 ? 'ज़्यादा' : 'कम'}। कोई उधार बिक्री या बिना लिखा ख़र्च तो नहीं?`
        : ` You counted ₹${inr(amount)} — ₹${inr(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}. A credit sale or an unrecorded expense?`;
    return { record, say: head + tail };
  }
  if (COUNT.test(raw)) {
    const f = parsePurchase(raw, state);
    if (!f.item || f.qty == null) return null;
    const r = rawMaterials(state).find((x) => x.item === f.item);
    const name = itemLabel(f.item, lang);
    const unit = r?.unit || f.unit || '';
    const booked = r ? r.left : 0;
    const diff = Math.round((f.qty - booked) * 1000) / 1000;
    const record = { kind: 'stock', item: f.item, unit, qty: f.qty, booked, ts, date: dateOf(ts) };
    return {
      record,
      say: !diff
        ? hi ? `${name}: गिनती ${N(f.qty)} ${unit}, किताब में भी ${N(booked)} — पूरा मिल गया ✓` : `${name}: counted ${N(f.qty)} ${unit}, the books say ${N(booked)} — it matches ✓`
        : hi
          ? `${name}: गिनती ${N(f.qty)} ${unit}, किताब में ${N(booked)} ${unit} — ${N(Math.abs(diff))} ${unit} ${diff > 0 ? 'ज़्यादा (कोई ख़रीद दर्ज नहीं हुई?)' : 'कम (ज़्यादा इस्तेमाल या कोई कमी?)'}। लिख लिया।`
          : `${name}: counted ${N(f.qty)} ${unit}, books say ${N(booked)} ${unit} — ${N(Math.abs(diff))} ${unit} ${diff > 0 ? 'more (a purchase not entered?)' : 'less (extra use or a loss?)'}. Noted.`,
    };
  }
  return null;
}

/** The latest count of each kind/item, for the audit page: [{ group, tone, text }]. */
export function countChecks(state, lang = 'hi') {
  const hi = lang !== 'en';
  const latest = new Map();
  for (const c of state.business?.counts ?? []) latest.set(c.kind === 'cash' ? 'cash' : `stock:${c.item}`, c);
  const out = [];
  for (const c of latest.values()) {
    if (c.kind === 'cash') {
      if (c.expected == null) {
        out.push({ group: 'cash', tone: 'ok', text: hi ? `गल्ला: ${c.date} को ₹${inr(c.amount)} गिने (पहली गिनती)` : `Cash: ₹${inr(c.amount)} counted on ${c.date} (first count)` });
        continue;
      }
      const diff = Math.round((c.amount - c.expected) * 100) / 100;
      out.push({
        group: 'cash',
        tone: diff ? 'warn' : 'ok',
        text: hi
          ? `गल्ला (${c.date}): हिसाब ₹${inr(c.expected)}, गिने ₹${inr(c.amount)} ${diff ? `✗ फ़र्क ₹${inr(diff)}` : '✓'}`
          : `Cash (${c.date}): books ₹${inr(c.expected)}, counted ₹${inr(c.amount)} ${diff ? `✗ difference ₹${inr(diff)}` : '✓'}`,
      });
    } else {
      const diff = Math.round((c.qty - c.booked) * 1000) / 1000;
      const name = itemLabel(c.item, lang);
      out.push({
        group: 'material',
        tone: diff ? 'warn' : 'ok',
        text: hi
          ? `${name} गिनती (${c.date}): किताब ${N(c.booked)}, गोदाम ${N(c.qty)} ${c.unit} ${diff ? `✗ फ़र्क ${N(diff)}` : '✓'}`
          : `${name} count (${c.date}): books ${N(c.booked)}, godown ${N(c.qty)} ${c.unit} ${diff ? `✗ difference ${N(diff)}` : '✓'}`,
      });
    }
  }
  return out;
}

/** Keep the last 60 counts. */
export const withCount = (business, record) => ({ ...business, counts: [...(business?.counts ?? []), record].slice(-60) });
