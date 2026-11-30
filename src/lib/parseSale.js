// Spots a SALE in a spoken sentence and pulls out how many, which order, and to whom.
//   "50 साड़ी बेच दी गुप्ता जी को"            → { intent: 'sale', sold: 50, party: 'गुप्ता जी' }
//   "गुप्ता जी को पचास साड़ी बेची"            → same
//   "sold 50 sarees to Gupta ji"              → { sold: 50, party: 'Gupta Ji' }
//   "ऑर्डर 12 के 40 पीस डिलीवर कर दिए"       → { sold: 40, orderId: 'o-12', productId: 'p-saree' }
// The product itself is found by parseReport (design code or name), like for any entry.
// Returns null when the sentence is not about a sale (and we were not asking for a sale count).
import { normalizeText } from './parse.js';
import { findNumbers, normalizeDevanagari } from './numbers.js';

const norm = (w) => normalizeDevanagari(w.toLowerCase());
const set = (words) => new Set(words.map(norm));

// Stems: any token that STARTS with one of these is a sale word (बेची, बेचे, बिके, sold, selling, delivered…).
const SALE_STEMS = ['बेच', 'बिक', 'सेल', 'डिलीवर', 'डिलिवर', 'डिस्पैच', 'bech', 'bik', 'sold', 'sell', 'sale', 'deliver', 'dispatch'].map(norm);
const ORDER_WORDS = set(['ऑर्डर', 'आर्डर', 'order', 'आडर']);
const DESIGN_WORDS = set(['डिज़ाइन', 'डिजाइन', 'डिज़ाईन', 'design', 'dizain', 'लॉट', 'lot']);
const ID_WORDS = set(['id', 'आईडी', 'नंबर', 'नम्बर', 'नं', 'number', 'no', 'num']);
const PIECE_WORDS = set(['piece', 'pieces', 'peace', 'pcs', 'pc', 'पीस', 'पिस', 'नग', 'माल']);
const TO_WORDS = set(['को', 'ko', 'to']);
const HONORIFICS = set(['जी', 'ji', 'jee', 'साहब', 'sahab', 'भाई', 'bhai', 'सेठ', 'seth']);
// Words that are never part of a customer's name.
const NOT_NAME = set([
  'ने', 'के', 'की', 'का', 'से', 'में', 'और', 'भी', 'है', 'हैं', 'था', 'थे', 'दी', 'दिए', 'दिये', 'दिया', 'कर', 'कर', 'गए', 'गई', 'हो',
  'आज', 'अभी', 'मैंने', 'हमने', 'उन्हें', 'उनको', 'वाले', 'तैयार', 'रेडी',
  'di', 'diye', 'diya', 'kar', 'kiye', 'ho', 'gaye', 'aaj', 'abhi', 'maine', 'humne', 'ne', 'ke', 'ki', 'ka', 'se', 'aur',
  'i', 'we', 'have', 'has', 'today', 'just', 'the', 'a', 'an', 'of', 'and', 'customer', 'ready',
]);

const isSaleWord = (t) => SALE_STEMS.some((s) => t.startsWith(s));
export const mentionsSale = (text) => normalizeText(text).split(' ').some(isSaleWord);

const productWords = (products) =>
  new Set(
    products
      .flatMap((p) => [p.name?.hi, p.name?.en, ...(p.keywords ?? [])])
      .filter(Boolean)
      .flatMap((w) => normalizeText(w).split(' '))
      .filter((w) => w.length >= 2),
  );

/** The one design named in the sentence, allowing a changed last letter (kurte / kurta, saree / sarees). */
function productIn(tokens, products) {
  const hits = products.filter((p) => {
    const words = [p.name?.hi, p.name?.en, ...(p.keywords ?? [])]
      .filter(Boolean)
      .flatMap((w) => normalizeText(w).split(' '))
      .filter((w) => w.length >= 3);
    return tokens.some((t) => words.some((w) => t === w || (w.length >= 4 && t.length >= 4 && Math.abs(t.length - w.length) <= 1 && t.slice(0, w.length - 1) === w.slice(0, -1) && /[a-z]/.test(w))));
  });
  return hits.length === 1 ? hits[0].id : null;
}

const titleCase = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * ctx: { products, orders, parties (known customer names), expect } — expect 'sold' = we just asked "how many?"
 */
export function parseSale(text, { products = [], orders = [], parties = [], expect = null } = {}) {
  const clean = normalizeText(text);
  const tokens = clean ? clean.split(' ') : [];
  const sale = tokens.some(isSaleWord);
  if (!sale && expect !== 'sold' && expect !== 'party') return null;

  const pWords = productWords(products);
  const at = (i, words) => i >= 0 && i < tokens.length && words.has(tokens[i]);

  // "डिज़ाइन 7" / "ऑर्डर 12" codes are one token: stop number reading right after them.
  const stopAt = new Set();
  tokens.forEach((tok, i) => {
    if (!DESIGN_WORDS.has(tok) && !ORDER_WORDS.has(tok)) return;
    const codeAt = ID_WORDS.has(tokens[i + 1]) ? i + 2 : i + 1;
    stopAt.add(codeAt + 1);
  });
  const spans = findNumbers(tokens, stopAt);
  const after = (s, words) => at(s.start - 1, words) || (at(s.start - 1, ID_WORDS) && at(s.start - 2, words));

  // ---- order number ----
  let orderId = null;
  let productId = null;
  let unknownOrder = null;
  const orderSpan = spans.find((s) => after(s, ORDER_WORDS));
  if (orderSpan) {
    const o = orders.find((x) => String(x.number ?? '').trim() === String(orderSpan.value));
    if (o) {
      orderId = o.id;
      productId = o.productId;
    } else {
      // No such order: maybe they meant the design code ("ऑर्डर 7" = design 7) — parseReport handles that.
      const byCode = products.find((p) => String(p.code ?? '').trim() === String(orderSpan.value));
      if (byCode) productId = byCode.id;
      else unknownOrder = orderSpan.value;
    }
  }

  // ---- how many ----
  const free = spans.filter((s) => s !== orderSpan && !after(s, DESIGN_WORDS) && !at(s.start - 1, ID_WORDS));
  const countSpan =
    free.find((s) => at(s.end, PIECE_WORDS) || pWords.has(tokens[s.end] ?? '') || isSaleWord(tokens[s.end] ?? '')) ?? free[0] ?? null;

  // ---- to whom: "गुप्ता जी को" / "to Gupta ji" ----
  const stopName = (i) => {
    const t = tokens[i];
    return (
      !t || isSaleWord(t) || /^\d+$/.test(t) || NOT_NAME.has(t) || pWords.has(t) || PIECE_WORDS.has(t) || ORDER_WORDS.has(t) ||
      DESIGN_WORDS.has(t) || ID_WORDS.has(t) || TO_WORDS.has(t) || spans.some((s) => i >= s.start && i < s.end)
    );
  };
  // A customer the factory already knows (from orders / earlier sales), said in full, wins.
  let party = null;
  const padded = ` ${clean} `;
  let bestLen = 0;
  for (const name of [...orders.map((o) => o.customer), ...parties].filter(Boolean)) {
    const key = normalizeText(String(name).replace(/\(.*?\)/g, ' '));
    if (key && key.includes(' ') && key.length > bestLen && padded.includes(` ${key} `)) {
      party = String(name).trim();
      bestLen = key.length;
    }
  }
  const koAt = tokens.findIndex((t, i) => (t === 'को' || t === 'ko') && i > 0);
  if (!party && koAt > 0) {
    const words = [];
    for (let i = koAt - 1; i >= 0 && words.length < 3; i--) {
      if (stopName(i) && !HONORIFICS.has(tokens[i])) break;
      words.unshift(tokens[i]);
    }
    while (words.length && HONORIFICS.has(words[0])) words.shift(); // "जी" alone is not a name
    if (words.length) party = words.join(' ');
  }
  if (!party) {
    const toAt = tokens.findIndex((t) => t === 'to');
    if (toAt >= 0) {
      const words = [];
      for (let i = toAt + 1; i < tokens.length && words.length < 3; i++) {
        if (stopName(i) && !HONORIFICS.has(tokens[i])) break;
        words.push(tokens[i]);
      }
      if (words.length && !HONORIFICS.has(words[0])) party = titleCase(words.join(' '));
    }
  }
  if (!party && expect === 'party') {
    const words = tokens.filter((t, i) => !stopName(i) || HONORIFICS.has(t));
    if (words.length) party = /[a-z]/.test(words[0]) ? titleCase(words.join(' ')) : words.join(' ');
  }

  return {
    intent: sale || expect === 'sold' ? 'sale' : null,
    sold: countSpan?.value ?? null,
    party,
    orderId,
    productId, // from the order number (or a design code said as "order N")
    namedProductId: productIn(tokens, products), // from the design's name, allowing kurte/kurta
    unknownOrder,
  };
}
