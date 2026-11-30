// The owner adds an order by voice, from the floating assistant:
//   "नया ऑर्डर शर्मा टेक्सटाइल्स, डिज़ाइन 7, 500 साड़ी, 20 तारीख़ तक"
//   "new order for Sharma, design 7, 500 pieces, in 10 days"
// Pure and rule based (same number reader as worker entries). Nothing is saved here: the assistant
// reads the order back and only a "हाँ / yes" adds it to the Orders sheet (same row the form makes).
import { normalizeText, parseYesNo } from './parse.js';
import { findNumbers } from './numbers.js';
import { localName } from './i18n.js';

const N = (w) => normalizeText(w);
const set = (list) => new Set(list.map(N).flatMap((w) => w.split(' ')));

const NEW = set(['नया', 'नई', 'नए', 'naya', 'nayi', 'naye', 'new', 'add', 'जोड़ो', 'जोड़िए', 'joda', 'jodo', 'likho', 'लिखो', 'लिखिए', 'darj', 'दर्ज', 'create', 'book', 'बुक']);
const ORDER = set(['ऑर्डर', 'आर्डर', 'ओर्डर', 'order', 'ordar']);
const DESIGN = set(['डिज़ाइन', 'डिजाइन', 'design', 'dizain', 'code', 'कोड', 'नंबर', 'number', 'no']);
const DATE = set(['तारीख़', 'तारीख', 'तारीक', 'tarikh', 'tareekh', 'tarik', 'date', 'तारिख']);
const DAYS = set(['दिन', 'din', 'days', 'day', 'दिनों']);
const WEEKS = set(['हफ़्ते', 'हफ्ते', 'हफ़्ता', 'हफ्ता', 'hafte', 'hafta', 'week', 'weeks']);
const PIECES = set(['पीस', 'piece', 'pieces', 'pcs', 'नग', 'peace']);
const FILLER = set([
  'का', 'की', 'के', 'को', 'से', 'तक', 'लिए', 'वाला', 'वाले', 'और', 'है', 'हैं', 'करो', 'कीजिए', 'करें', 'में', 'मैं', 'एक', 'ka', 'ki', 'ke', 'ko', 'se',
  'tak', 'liye', 'wala', 'aur', 'hai', 'karo', 'kar', 'do', 'dijiye', 'mein', 'me', 'ek', 'for', 'of', 'by', 'and', 'the', 'a', 'an', 'to', 'in', 'within', 'due',
  'please', 'प्लीज़', 'प्लीज', 'customer', 'ग्राहक', 'party', 'पार्टी', 'qty', 'quantity', 'मात्रा', 'डिलीवरी', 'delivery', 'chahiye', 'चाहिए', 'banana', 'बनाना',
  'hamein', 'हमें', 'mujhe', 'मुझे', 'abhi', 'अभी', 'ji', 'जी', 'sir', 'सर', 'है', 'ho', 'हो', 'gaya', 'गया', 'mila', 'मिला', 'aaya', 'आया',
]);
const MONTHS = [
  ['जनवरी', 'january', 'jan'], ['फ़रवरी', 'फरवरी', 'february', 'feb'], ['मार्च', 'march', 'mar'], ['अप्रैल', 'april', 'apr'],
  ['मई', 'may'], ['जून', 'june', 'jun'], ['जुलाई', 'july', 'jul'], ['अगस्त', 'august', 'aug'], ['सितंबर', 'सितम्बर', 'september', 'sep', 'sept'],
  ['अक्टूबर', 'अक्तूबर', 'october', 'oct'], ['नवंबर', 'नवम्बर', 'november', 'nov'], ['दिसंबर', 'दिसम्बर', 'december', 'dec'],
].map((names) => set(names));
const TOMORROW = set(['kal', 'कल', 'tomorrow']);
const DAY_AFTER = set(['parson', 'परसों', 'parso']);

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Is this sentence asking to add a new order? ("नया ऑर्डर …", "order likho …", "new order …") */
export function isNewOrder(text) {
  const t = normalizeText(text).split(' ');
  const o = t.findIndex((w) => ORDER.has(w));
  if (o < 0) return false;
  return t.some((w, i) => NEW.has(w) && Math.abs(i - o) <= 3);
}

function productWords(p) {
  return [localName(p, 'hi'), localName(p, 'en'), ...(p.keywords ?? [])]
    .filter(Boolean)
    .map((w) => N(w))
    .filter(Boolean);
}

/**
 * Read whatever order fields the sentence has.
 * Returns { customer, productId, qty, due } (each null when not said).
 */
export function parseOrderFields(text, { products = [], now = new Date() } = {}) {
  const norm = normalizeText(text);
  const tokens = norm.split(' ').filter(Boolean);
  const used = new Set();
  const mark = (a, b) => {
    for (let i = a; i < b; i++) used.add(i);
  };
  const out = { customer: null, productId: null, qty: null, due: null };

  // Product names / keywords (longest first so "बनारसी सिल्क साड़ी" beats "साड़ी").
  const names = products
    .flatMap((p) => productWords(p).map((w) => ({ p, w: w.split(' ') })))
    .sort((a, b) => b.w.length - a.w.length);
  for (const { p, w } of names) {
    for (let i = 0; i + w.length <= tokens.length; i++) {
      if (w.every((x, k) => tokens[i + k] === x) && ![...Array(w.length).keys()].some((k) => used.has(i + k))) {
        out.productId ??= p.id;
        if (out.productId === p.id) mark(i, i + w.length);
      }
    }
  }

  // Stop numbers at keyword boundaries so "डिज़ाइन 7 500" reads as 7 and 500.
  const stopAt = new Set(tokens.map((w, i) => (DESIGN.has(w) || PIECES.has(w) || DATE.has(w) || DAYS.has(w) ? i : -1)).filter((i) => i >= 0));
  const spans = findNumbers(tokens, stopAt).filter((s) => ![...Array(s.end - s.start).keys()].some((k) => used.has(s.start + k)));

  for (const s of spans) {
    const before = tokens[s.start - 1];
    const after = tokens[s.end];
    const after2 = tokens[s.end + 1];
    const monthIdx = MONTHS.findIndex((m) => m.has(after));
    if (out.productId == null && before && DESIGN.has(before)) {
      const p = products.find((x) => String(x.code ?? '').toLowerCase() === String(s.value));
      if (p) {
        out.productId = p.id;
        mark(s.start - 1, s.end);
        continue;
      }
    }
    if (DESIGN.has(before ?? '')) {
      mark(s.start - 1, s.end); // a design number we don't know: don't read it as a quantity
      continue;
    }
    if (out.due == null && (DATE.has(after ?? '') || monthIdx >= 0)) {
      if (s.value >= 1 && s.value <= 31) {
        const m = monthIdx >= 0 ? monthIdx : null;
        let d = new Date(now.getFullYear(), m ?? now.getMonth(), s.value);
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (d < today) d = m == null ? new Date(now.getFullYear(), now.getMonth() + 1, s.value) : new Date(now.getFullYear() + 1, m, s.value);
        out.due = iso(d);
        mark(s.start, s.end + 1);
        continue;
      }
    }
    if (out.due == null && (DAYS.has(after ?? '') || WEEKS.has(after ?? ''))) {
      const days = WEEKS.has(after) ? s.value * 7 : s.value;
      out.due = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
      mark(s.start, s.end + 1);
      if (after2 && FILLER.has(after2)) used.add(s.end + 1);
      continue;
    }
    if (out.qty == null && s.value > 0) {
      out.qty = s.value;
      mark(s.start, s.end);
      if (PIECES.has(after ?? '')) used.add(s.end);
    }
  }
  if (out.due == null) {
    const k = tokens.findIndex((w) => TOMORROW.has(w) || DAY_AFTER.has(w));
    if (k >= 0) {
      out.due = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + (DAY_AFTER.has(tokens[k]) ? 2 : 1)));
      used.add(k);
    }
  }

  // The customer: what's left after the command words, product, numbers, dates and filler.
  const words = tokens
    .map((w, i) => ({ w, i }))
    .filter(({ w, i }) => !used.has(i) && !NEW.has(w) && !ORDER.has(w) && !DESIGN.has(w) && !PIECES.has(w) && !DATE.has(w) && !DAYS.has(w) && !WEEKS.has(w) && !FILLER.has(w) && !/^\d+$/.test(w))
    .filter(({ w }) => !MONTHS.some((m) => m.has(w)));
  // Keep the first run of neighbouring words ("sharma textiles"), not stray words from elsewhere.
  if (words.length) {
    const run = [words[0]];
    for (const x of words.slice(1)) {
      if (x.i === run[run.length - 1].i + 1) run.push(x);
      else break;
    }
    out.customer = run
      .map(({ w }) => (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
      .join(' ');
  }
  return out;
}

export const missingOf = (d) => ['customer', 'productId', 'qty'].filter((k) => d[k] == null || d[k] === '');

/** Merge an answer into the draft: only fills what is still empty (the asked field first). */
export function mergeOrder(draft, text, { products = [], now = new Date(), asking = null } = {}) {
  const f = parseOrderFields(text, { products, now });
  const next = { ...draft };
  for (const k of ['productId', 'qty', 'due']) if (next[k] == null && f[k] != null) next[k] = f[k];
  if (next.customer == null) {
    // When we asked for the customer, take the whole answer as the name.
    if (asking === 'customer' && f.customer == null && normalizeText(text)) next.customer = String(text).trim();
    else if (f.customer != null) next.customer = f.customer;
  }
  return next;
}

const fmtDate = (isoDate, lang) => {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long' });
};

/** What the assistant says for each step. */
export function orderSpeech(lang, step, { draft, products = [], number } = {}) {
  const hi = lang === 'hi';
  const p = products.find((x) => x.id === draft?.productId);
  const pname = p ? `${localName(p, lang)}${p.code ? (hi ? ` (डिज़ाइन ${p.code})` : ` (design ${p.code})`) : ''}` : '';
  switch (step) {
    case 'ask': {
      const miss = missingOf(draft);
      const q = {
        customer: hi ? 'किस ग्राहक का' : 'which customer',
        productId: hi ? 'कौन सा डिज़ाइन' : 'which design',
        qty: hi ? 'कितने पीस' : 'how many pieces',
      };
      const list = miss.map((k) => q[k]);
      const en = list.join(', ');
      return hi ? `ज़रूर, ऑर्डर लिख रहा हूँ। बस ये बता दीजिए — ${list.join(', ')}?` : `Sure, taking the order. Just tell me ${en}?`;
    }
    case 'confirm':
      return hi
        ? `ठीक है — ${draft.customer} के लिए ${pname}, ${draft.qty} पीस${draft.due ? `, ${fmtDate(draft.due, lang)} तक` : ''}। लिख दूँ?`
        : `Got it. New order: ${draft.customer}, ${pname}, ${draft.qty} pieces${draft.due ? `, due ${fmtDate(draft.due, lang)}` : ''}. Shall I add it?`;
    case 'saved':
      return hi ? `हो गया! ऑर्डर नंबर ${number} दर्ज कर दिया।` : `Done! Order number ${number} is saved.`;
    case 'cancelled':
      return hi ? 'ठीक है, ऑर्डर नहीं जोड़ा।' : "Okay, I didn't add the order.";
    case 'yesno':
      return hi ? 'हाँ या नहीं बोलिए। ऑर्डर जोड़ दूँ?' : 'Please say yes or no. Shall I add the order?';
    case 'gaveUp':
      return hi ? 'ऑर्डर पूरा समझ नहीं आया। ऑर्डर पेज पर जोड़ सकते हैं, या फिर से बोलिए।' : "I couldn't get the whole order. You can add it on the Orders page, or say it again.";
    default:
      return '';
  }
}

/** The row the Orders form would make (number = next free number). */
export function orderRow(draft, orders = [], now = new Date()) {
  const number = String(Math.max(0, ...orders.map((o) => Number(o.number) || 0)) + 1);
  return {
    number,
    customer: draft.customer,
    productId: draft.productId,
    qty: draft.qty,
    due: draft.due ?? iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7)),
  };
}

export { parseYesNo };
