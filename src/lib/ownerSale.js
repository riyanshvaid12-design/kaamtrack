// The OWNER records a sale by voice: "Sharma ko 10 saree design 7, rate 850" → read back → "हाँ".
// It saves the same row the Sales sheet makes (setup.sales), so stock, the dashboard and the
// Telegram alert all follow as for a typed sale. Never sells more than is ready.
//   saleTurn(flow, text, state, { lang }) → null (not a sale) | { flow, say, save? }
import { mentionsSale, parseSale } from './parseSale.js';
import { normalizeText, parseYesNo } from './parse.js';
import { findNumbers } from './numbers.js';
import { dateOf, readyOf } from './business.js';
import { localName } from './i18n.js';

const inr = (v) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(v) || 0);
const RATE_BEFORE = /(?:^|\s)(?:rate|रेट|भाव|bhav|bhaav|₹|rs|rupees?|रुपए|रुपये|रुपया|rupaye|rupay|at|@)\s*(?:से|se|of|@)?\s*([\d.,]+)(?:\s*(?:रुपए|रुपये|rupaye|rupees?|rs))?(?:\s*(?:each|per piece|प्रति पीस|ek ka|एक का))?/i;
const RATE_AFTER = /([\d.,]+)\s*(?:रुपए|रुपये|रुपया|rupaye|rupay|rupees?|rs|₹)?\s*(?:के|ke|ka|की|ki)?\s*(?:भाव|bhav|bhaav|rate|रेट)(?:\s|$)/i;

/** "rate 850" / "850 ke bhav" / "₹850" → { rate, rest: text without it }. */
export function rateIn(text) {
  const s = String(text ?? '');
  for (const re of [RATE_BEFORE, RATE_AFTER]) {
    const m = re.exec(s);
    if (m) {
      const rate = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(rate) && rate > 0) return { rate, rest: s.replace(m[0], ' ') };
    }
  }
  return { rate: null, rest: s };
}

const nums = (text) => findNumbers(normalizeText(text).split(' ').filter(Boolean));
const titleCase = (s) => (/[a-z]/.test(s ?? "") ? String(s).replace(/(^|\s)[a-z]/g, (c) => c.toUpperCase()) : s);
const designName = (p, lang) => (p ? `${localName(p, lang)}${p.code ? (lang === 'en' ? ` (design ${p.code})` : ` (डिज़ाइन ${p.code})`) : ''}` : '');
const priceOf = (p) => Number(p?.price) || 0;

const T = {
  hi: {
    which: (names) => `कौन सा डिज़ाइन बेचा? ${names}`,
    howMany: 'कितने पीस बेचे?',
    none: (d) => `${d} का कोई तैयार पीस नहीं है, बिक्री नहीं लिखी।`,
    only: (d, n) => `${d} के सिर्फ़ ${n} पीस तैयार हैं। कितने बेचे?`,
    confirm: ({ qty, d, party, rate, amount }) =>
      `${party ? `${party} को ` : ''}${qty} पीस ${d}${rate ? `, ₹${inr(rate)} के भाव, कुल ₹${inr(amount)}` : ''}। बिक्री लिख दूँ?`,
    saved: (qty) => `ठीक है, ${qty} पीस की बिक्री लिख दी। स्टॉक घट गया।`,
    cancelled: 'ठीक है, बिक्री नहीं लिखी।',
    yesno: 'हाँ या नहीं बोलिए।',
  },
  en: {
    which: (names) => `Which design was sold? ${names}`,
    howMany: 'How many pieces were sold?',
    none: (d) => `There are no ready pieces of ${d}, so no sale was written.`,
    only: (d, n) => `Only ${n} pieces of ${d} are ready. How many were sold?`,
    confirm: ({ qty, d, party, rate, amount }) =>
      `${qty} pieces of ${d}${party ? ` to ${party}` : ''}${rate ? ` at ₹${inr(rate)}, total ₹${inr(amount)}` : ''}. Shall I write the sale?`,
    saved: (qty) => `Done, the sale of ${qty} pieces is written. Stock is reduced.`,
    cancelled: 'Okay, no sale written.',
    yesno: 'Please say yes or no.',
  },
};

/** A sentence about selling? (cheap check before the flow starts) */
export const isOwnerSale = (text) => mentionsSale(text);

function fields(text, state, expect = null) {
  const { rate, rest } = rateIn(text);
  const s = parseSale(rest, { products: state.products ?? [], orders: state.orders ?? [], parties: (state.sales ?? []).map((r) => r.party), expect });
  let productId = s?.productId ?? s?.namedProductId ?? null;
  // "design 7" said plainly
  if (!productId) {
    const m = /(?:design|डिज़ाइन|डिजाइन|dizain)\s*(\S+)/i.exec(normalizeText(rest));
    if (m) productId = (state.products ?? []).find((p) => String(p.code) === m[1])?.id ?? null;
  }
  // A reply that is only the design's name ("kurta") or code ("7")
  if (!productId) {
    const tokens = normalizeText(rest).split(' ').filter(Boolean);
    const words = (p) => [p.name?.hi, p.name?.en, ...(p.keywords ?? [])].filter(Boolean).flatMap((w) => normalizeText(w).split(' ')).filter((w) => w.length >= 3);
    const hits = (state.products ?? []).filter(
      (p) => tokens.includes(String(p.code)) || words(p).some((w) => tokens.some((t) => t === w || (t.length >= 4 && w.length >= 4 && t.slice(0, 4) === w.slice(0, 4)))),
    );
    if (hits.length === 1) productId = hits[0].id;
  }
  if (!productId && (state.products ?? []).length === 1) productId = state.products[0].id;
  let qty = s?.sold ?? null;
  if (qty == null && expect === 'qty') qty = nums(rest)[0]?.value ?? null;
  return { productId, qty: Number.isInteger(qty) && qty > 0 ? qty : null, party: s?.party ? titleCase(s.party) : null, rate, orderId: s?.orderId ?? null };
}

function decide(flow, state) {
  const L = T[flow.lang] ?? T.hi;
  const d = flow.draft;
  const product = (state.products ?? []).find((p) => p.id === d.productId);
  if (!product) return { flow: { ...flow, asking: 'product' }, say: L.which((state.products ?? []).map((p) => designName(p, flow.lang)).join(', ')) };
  const ready = readyOf(state, product.id);
  if (ready <= 0) return { flow: null, say: L.none(designName(product, flow.lang)) };
  if (d.qty == null) return { flow: { ...flow, asking: 'qty' }, say: L.howMany };
  if (d.qty > ready) return { flow: { ...flow, draft: { ...d, qty: null }, asking: 'qty' }, say: L.only(designName(product, flow.lang), ready) };
  const rate = d.rate ?? (priceOf(product) || null);
  const amount = rate ? rate * d.qty : 0;
  return { flow: { ...flow, draft: { ...d, rate }, asking: null, confirming: true }, say: L.confirm({ qty: d.qty, d: designName(product, flow.lang), party: d.party, rate, amount }) };
}

export function saleTurn(flow, text, state, { lang = 'hi' } = {}) {
  if (!flow) {
    if (!isOwnerSale(text)) return null;
    const draft = fields(text, state);
    if (/\?|कितन|kitn|how much|how many|kaun|कौन/i.test(text)) return null; // "sales kitni hui?" is a question
    return decide({ lang, draft, tries: 0 }, state);
  }
  const L = T[flow.lang] ?? T.hi;
  if (flow.confirming) {
    const yn = parseYesNo(text);
    if (yn === 'yes') return { flow: null, say: L.saved(flow.draft.qty), save: flow.draft };
    if (yn === 'no' || flow.ynTries >= 1) return { flow: null, say: L.cancelled };
    return { flow: { ...flow, ynTries: 1 }, say: L.yesno };
  }
  if (parseYesNo(text) === 'no' && !nums(text).length) return { flow: null, say: L.cancelled };
  const got = fields(text, state, flow.asking === 'qty' ? 'qty' : null);
  const draft = { ...flow.draft };
  for (const k of ['productId', 'qty', 'party', 'rate', 'orderId']) if (got[k] != null && (draft[k] == null || k === flow.asking || (flow.asking === 'product' && k === 'productId'))) draft[k] = got[k];
  if (flow.asking === 'qty' && got.qty == null && nums(text)[0]) draft.qty = nums(text)[0].value;
  const tries = (flow.tries ?? 0) + 1;
  if (tries > 3) return { flow: null, say: L.cancelled };
  return decide({ ...flow, draft, tries }, state);
}

/** The row the Sales sheet makes for this sale. */
export function saleRow(draft, now = new Date()) {
  return {
    date: dateOf(now.getTime()),
    party: draft.party ?? '',
    productId: draft.productId,
    qty: draft.qty,
    rate: draft.rate ?? '',
    ...(draft.orderId ? { orderId: draft.orderId } : {}),
    by: 'owner-voice',
  };
}
