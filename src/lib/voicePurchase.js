// Raw-material purchases by voice — for the owner's "पूछिए" mic and for Store / Supervisor phones.
//
//   "40 किलो रेशम आया, शाह यार्न से, 600 रुपये किलो"     → a purchase (stock goes up when saved)
//   "शाह यार्न को 100 किलो रेशम का ऑर्डर दो"             → a purchase order (status: ordered)
//   "शाह यार्न का माल आ गया"                              → that order's goods arrived (stock goes up)
//   "रेशम कितना बचा है?"  "इस महीने Shah Yarn से कितना लिया?"  → answers from the live data
//
// Pure and rule based, like the voice orders (ownerOrder.js). Nothing is saved here: a turn reads
// the purchase back and only "हाँ / yes" returns { save } for the caller to store — the same rows
// the purchase form makes (setup.purchases / setup.purchaseOrders).
import { findNumbers, normalizeDevanagari } from './numbers.js';
import { parseYesNo } from './parse.js';
import { dateOf, purchaseOrderStatuses, purchaseRows, rangeStart, rawMaterials } from './business.js';
import { purchaseNeedsCheck, skeleton } from './workerJoin.js';

// ---------------------------------------------------------------- text
const DEV_DIGITS = '०१२३४५६७८९';
export function norm(text) {
  let s = normalizeDevanagari(String(text ?? '').toLowerCase());
  s = s.replace(/[०-९]/g, (d) => String(DEV_DIGITS.indexOf(d)));
  s = s.replace(/₹\s*/g, ' रुपये ');
  s = s.replace(/(\d),(?=\d{2,3}\b)/g, '$1');
  s = s.replace(/(\d)\.(\d)/g, '$1_$2'); // keep decimals ("2.5 किलो") as one token
  s = s.replace(/[’']/g, '');
  s = s.replace(/[^\p{L}\p{M}\p{N}_\s]/gu, ' ');
  s = s.replace(/(\d)([^\d_])/g, '$1 $2').replace(/([^\d_])(\d)/g, '$1 $2');
  return s.replace(/\s+/g, ' ').trim();
}
const set = (list) => new Set(list.map(norm).flatMap((w) => w.split(' ')).filter(Boolean));

const UNIT_WORDS = {
  kg: ['किलो', 'किलोग्राम', 'केजी', 'kilo', 'kilos', 'kg', 'kgs', 'kilogram', 'kilograms', 'keji'],
  meter: ['मीटर', 'मिटर', 'meter', 'meters', 'metre', 'metres', 'mtr', 'mitar'],
  litre: ['लीटर', 'लिटर', 'litre', 'liter', 'litres', 'liters', 'ltr'],
  roll: ['रोल', 'रोल्स', 'roll', 'rolls'],
  box: ['डिब्बे', 'डिब्बा', 'डिब्बों', 'बॉक्स', 'पेटी', 'box', 'boxes', 'dibba', 'dibbe'],
  piece: ['पीस', 'नग', 'piece', 'pieces', 'pcs'],
};
const UNIT_OF = new Map(Object.entries(UNIT_WORDS).flatMap(([u, ws]) => ws.map((w) => [norm(w), u])));
const UNIT_SAY = {
  hi: { kg: 'किलो', meter: 'मीटर', litre: 'लीटर', roll: 'रोल', box: 'डिब्बे', piece: 'पीस' },
  en: { kg: 'kg', meter: 'metres', litre: 'litres', roll: 'rolls', box: 'boxes', piece: 'pieces' },
};
const RUPEE = set(['रुपये', 'रुपए', 'रुपया', 'रूपये', 'रूपए', 'रुपैया', 'rupaye', 'rupay', 'rupees', 'rupee', 'rs', 'inr', 'रु']);
const RATE = set(['रेट', 'भाव', 'दाम', 'कीमत', 'rate', 'bhav', 'bhaav', 'daam', 'keemat', 'price']);
const PER = set(['प्रति', 'per', 'फी', 'pratee', 'prati', 'एक', 'ek']);
const TOTAL = set(['कुल', 'टोटल', 'total', 'kul']);
const ORDER = set(['ऑर्डर', 'आर्डर', 'ओर्डर', 'ऑडर', 'order', 'ordar', 'orders']);
const NUMBER_WORDS = set(['नंबर', 'नम्बर', 'number', 'no', 'नं']);
const RECEIVED = set([
  'आया', 'आई', 'आए', 'आये', 'आ', 'गया', 'गई', 'गयी', 'गए', 'मिला', 'मिली', 'मिले', 'मिल', 'पहुंचा', 'पहुंची', 'पहुंचे', 'पहुंच',
  'aaya', 'aya', 'aayi', 'aaye', 'aa', 'gaya', 'mila', 'mil', 'pahuncha', 'received', 'arrived', 'came', 'delivered', 'got', 'aagaya',
]);
const BUY = set([
  'खरीदा', 'खरीदी', 'खरीदे', 'खरीद', 'लिया', 'ली', 'लिए', 'लिये', 'मंगाया', 'मंगाई', 'मंगवाया', 'kharida', 'kharidi', 'kharide', 'kharid', 'liya', 'liye',
  'mangaya', 'mangwaya', 'bought', 'buy', 'purchase', 'purchased', 'took', 'परचेज', 'पर्चेज', 'खरीदारी',
]);
const ASK = set(['कितना', 'कितनी', 'कितने', 'kitna', 'kitni', 'kitne', 'how', 'much', 'many', 'क्या', 'kya', 'बताओ', 'बताइए', 'बताइये', 'batao', 'bataiye', 'what']);
const LEFT = set(['बचा', 'बची', 'बचे', 'बाकी', 'बाक़ी', 'bacha', 'bachi', 'bache', 'baki', 'baaki', 'left', 'remaining', 'stock', 'स्टॉक', 'स्टाक']);
const SE = set(['से', 'se', 'sey']);
const KO = set(['को', 'ko']);
const KA = set(['का', 'की', 'के', 'ka', 'ki', 'ke']);
const FROM = set(['from']);
const GOODS = set(['माल', 'सामान', 'maal', 'mal', 'saman', 'samaan', 'goods', 'material', 'मटेरियल', 'delivery', 'डिलीवरी']);
const LATER = set(['बाद', 'baad', 'later', 'skip', 'छोड़ो', 'छोड़िए', 'chhodo', 'पता', 'pata', 'मालूम', 'maloom']);
const FILLER = set([
  'का', 'की', 'के', 'को', 'से', 'में', 'मैं', 'है', 'हैं', 'था', 'थी', 'थे', 'और', 'भी', 'जी', 'तो', 'ने', 'पर', 'वाला', 'वाले', 'वाली', 'आज', 'अभी',
  'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'hai', 'hain', 'tha', 'aur', 'bhi', 'ji', 'to', 'ne', 'par', 'wala', 'wale', 'aaj', 'abhi',
  'and', 'of', 'for', 'the', 'a', 'an', 'is', 'was', 'at', 'with', 'please', 'प्लीज़', 'भाई', 'bhai', 'सेठ', 'seth', 'today', 'some', 'में',
  'दो', 'दे', 'दीजिए', 'दीजिये', 'दिया', 'करो', 'कर', 'कीजिए', 'भेजो', 'लगाओ', 'दे', 'do', 'de', 'dijiye', 'karo', 'kar', 'bhejo', 'lagao', 'give', 'place', 'make',
  'नया', 'नई', 'नए', 'naya', 'new', 'add', 'जोड़ो', 'jodo', 'लिखो', 'likho', 'सेव', 'save', 'हो', 'ho', 'गया', 'gaya', 'हमारा', 'हमें', 'मुझे', 'मेरा',
]);

const fmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const N = (v) => fmt.format(Number(v) || 0);
const money = (v) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(Number(v) || 0))}`;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const isDev = (w) => /[ऀ-ॿ]/.test(w);
const tokenValue = (t) => (/^\d+_\d+$/.test(t) ? Number(t.replace('_', '.')) : /^\d+$/.test(t) ? Number(t) : null);

/** "रेशम धागा / Silk yarn" → the part in this language. */
export function itemLabel(item, lang = 'hi') {
  const parts = String(item ?? '').split(' / ').map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? '';
  return lang === 'en' ? parts[1] : parts[0];
}
const unitSay = (unit, lang) => UNIT_SAY[lang]?.[unit] ?? unit ?? '';

// ---------------------------------------------------------------- catalogue
/** Every raw material the factory knows (recipes, purchases, purchase orders), with its unit. */
export function materialCatalog(state) {
  const out = new Map();
  const add = (item, unit) => {
    const name = String(item ?? '').trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (out.has(key)) return;
    const words = norm(name.replace(/\//g, ' ')).split(' ').filter((w) => w.length > 1 && !FILLER.has(w));
    // Spelling keys, kept per script: "resham" (typed/heard in Latin) ↔ "रेशम", never Hindi ↔ Hindi
    // (short Hindi words sound alike too easily: "कितना" and "कॉटन").
    out.set(key, { item: name, unit: unit || '', words, skels: words.map((w) => ({ k: skeleton(w), dev: isDev(w) })).filter((x) => x.k.length >= 3) });
  };
  for (const p of state.products ?? []) for (const m of p.materials ?? []) add(m.item, m.unit);
  for (const r of state.purchases ?? []) add(r.item, r.unit);
  for (const o of state.purchaseOrders ?? []) add(o.item, o.unit);
  return [...out.values()];
}

/** Every supplier name used so far. */
export function knownSuppliers(state) {
  const names = [...(state.purchases ?? []), ...(state.purchaseOrders ?? [])].map((r) => String(r.party ?? '').trim()).filter(Boolean);
  return [...new Set(names)];
}

/** The best material for these tokens (ties → none, so we ask). Returns { m, idx } or null. */
function matchMaterial(tokens, used, catalog) {
  let best = null;
  let tie = false;
  for (const m of catalog) {
    const idx = [];
    tokens.forEach((t, i) => {
      if (used.has(i) || tokenValue(t) != null || isBoundary(t) || t.length < 2) return;
      if (m.words.includes(t) || m.skels.some((sk) => sk.dev !== isDev(t) && sk.k === skeleton(t))) idx.push(i);
    });
    if (!idx.length) continue;
    // Matching the item's first (main) word counts a little more: "रेशम" → silk yarn, not any "धागा".
    const first = m.words[0];
    const isFirst = (t) => t === first || (isDev(t) !== isDev(first) && skeleton(t).length >= 3 && skeleton(t) === skeleton(first));
    const score = idx.length + (idx.some((i) => isFirst(tokens[i])) ? 0.5 : 0);
    if (!best || score > best.score) {
      best = { m, idx, score };
      tie = false;
    } else if (score === best.score) tie = true;
  }
  return best && !tie ? best : null;
}

/** A known supplier said anywhere ("Shah Yarn" ↔ "शाह यार्न"). Returns { name, idx } or null. */
function matchSupplier(tokens, used, suppliers) {
  let best = null;
  for (const name of suppliers) {
    const k = skeleton(name);
    if (k.length < 3) continue;
    const len = norm(name).split(' ').length;
    for (let n = Math.max(1, len - 1); n <= len + 1; n++) {
      for (let i = 0; i + n <= tokens.length; i++) {
        const span = [...Array(n).keys()].map((j) => i + j);
        if (span.some((j) => used.has(j))) continue;
        if (skeleton(span.map((j) => tokens[j]).join(' ')) === k && (!best || n > best.idx.length)) best = { name, idx: span };
      }
    }
  }
  return best;
}

const isBoundary = (t) =>
  tokenValue(t) != null || UNIT_OF.has(t) || RUPEE.has(t) || RATE.has(t) || ORDER.has(t) || RECEIVED.has(t) || BUY.has(t) || FILLER.has(t) || GOODS.has(t) || TOTAL.has(t) || ASK.has(t) || LEFT.has(t);

/** A new supplier: the words before "से"/"को" ("शाह यार्न से"), or after "from". */
function supplierBefore(tokens, used, materialIdx) {
  const pick = (from, step) => {
    const span = [];
    for (let i = from; i >= 0 && i < tokens.length && span.length < 3; i += step) {
      const t = tokens[i];
      if (used.has(i) || isBoundary(t) || NUMBER_WORDS.has(t)) break;
      if (span.length && materialIdx.has(i)) break; // "रेशम शाह यार्न से": stop at the material
      span.push(i);
    }
    return step < 0 ? span.reverse() : span;
  };
  for (let i = 0; i < tokens.length; i++) {
    if (SE.has(tokens[i]) || KO.has(tokens[i])) {
      const span = pick(i - 1, -1);
      if (span.length) return span;
    }
    if (FROM.has(tokens[i])) {
      const span = pick(i + 1, 1);
      if (span.length) return span;
    }
  }
  return null;
}
const titled = (words) => words.map((w) => (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');

// ---------------------------------------------------------------- reading a sentence
/**
 * Every purchase field the sentence has. Returns
 *   { item, unit, qty, rate, total, party, poNumber, materialKnown, saidUnit, signals }
 * (each field null when not said). `signals` say what kind of sentence it looks like.
 */
export function parsePurchase(text, state) {
  const tokens = norm(text).split(' ').filter(Boolean);
  const used = new Set();
  const catalog = materialCatalog(state);
  const out = { item: null, unit: null, qty: null, rate: null, total: null, party: null, poNumber: null, materialKnown: false, saidUnit: null };

  // Supplier we already know (so "यार्न" in "शाह यार्न" isn't read as the material).
  const known = matchSupplier(tokens, used, knownSuppliers(state));
  if (known) {
    out.party = known.name;
    known.idx.forEach((i) => used.add(i));
  }

  // Numbers: a rate ("600 रुपये किलो", "रेट 600"), a total ("कुल 24000"), a quantity ("40 किलो"), an order number.
  const stopAt = new Set(tokens.map((t, i) => (UNIT_OF.has(t) || RUPEE.has(t) || RATE.has(t) || TOTAL.has(t) || NUMBER_WORDS.has(t) || ORDER.has(t) ? i : -1)).filter((i) => i >= 0));
  const spans = [];
  for (let i = 0; i < tokens.length; i++) {
    const v = tokenValue(tokens[i]);
    if (v != null && tokens[i].includes('_')) spans.push({ value: v, start: i, end: i + 1 });
  }
  for (const s of findNumbers(tokens.map((t) => (t.includes('_') ? '·' : t)), stopAt)) spans.push(s);
  spans.sort((a, b) => a.start - b.start);
  for (const s of spans) {
    if ([...Array(s.end - s.start).keys()].some((k) => used.has(s.start + k))) continue;
    const before = tokens[s.start - 1] ?? '';
    const before2 = tokens[s.start - 2] ?? '';
    const after = tokens[s.end] ?? '';
    const mark = (a, b) => {
      for (let i = a; i < b; i++) used.add(i);
    };
    // "ऑर्डर दो" / "order do": "दो" here is "give", not the number 2.
    if (s.end - s.start === 1 && ['दो', 'do', 'दे', 'de'].includes(tokens[s.start]) && (ORDER.has(before) || s.end === tokens.length)) {
      mark(s.start, s.end);
      continue;
    }
    // "ऑर्डर नंबर 3", "order 3"
    if (out.poNumber == null && (NUMBER_WORDS.has(before) || (ORDER.has(before) && /^\d+$/.test(tokens[s.start])))) {
      out.poNumber = String(s.value);
      mark(s.start - 1, s.end);
      continue;
    }
    if (TOTAL.has(before) || TOTAL.has(before2)) {
      out.total ??= s.value;
      mark(s.start, s.end);
      if (RUPEE.has(after)) used.add(s.end);
      continue;
    }
    if (RUPEE.has(after) || RATE.has(before) || RATE.has(before2) || RUPEE.has(before)) {
      if (out.rate == null) out.rate = s.value;
      else out.total ??= s.value;
      mark(s.start, s.end);
      if (RUPEE.has(after)) {
        used.add(s.end);
        // "600 रुपये किलो" / "600 रुपये प्रति किलो": the unit here is per-unit, not a quantity.
        const n1 = tokens[s.end + 1];
        const n2 = tokens[s.end + 2];
        if (n1 && (UNIT_OF.has(n1) || PER.has(n1))) used.add(s.end + 1);
        if (n1 && PER.has(n1) && n2 && UNIT_OF.has(n2)) used.add(s.end + 2);
      }
      continue;
    }
    if (UNIT_OF.has(after)) {
      if (out.qty == null) {
        out.qty = s.value;
        out.saidUnit = UNIT_OF.get(after);
        mark(s.start, s.end + 1);
        continue;
      }
    }
    if (out.qty == null && s.value > 0) {
      out.qty = s.value;
      mark(s.start, s.end);
    } else if (out.rate == null && s.value > 0) {
      out.rate = s.value;
      mark(s.start, s.end);
    }
  }

  // The material.
  const mat = matchMaterial(tokens, used, catalog);
  const materialIdx = new Set(mat?.idx ?? []);
  // A new supplier ("… शाह यार्न से"), before the material takes its words.
  if (!out.party) {
    const span = supplierBefore(tokens, used, materialIdx);
    if (span) {
      out.party = titled(span.map((i) => tokens[i]));
      span.forEach((i) => {
        used.add(i);
        materialIdx.delete(i);
      });
    }
  }
  const mat2 = materialIdx.size ? mat : matchMaterial(tokens, used, catalog);
  if (mat2) {
    out.item = mat2.m.item;
    out.unit = mat2.m.unit || out.saidUnit;
    out.materialKnown = true;
    mat2.idx.forEach((i) => used.add(i));
  } else out.unit = out.saidUnit;
  // A unit word with no number before it ("रेशम कितने किलो") still tells the unit.
  if (!out.unit) {
    const u = tokens.find((t, i) => !used.has(i) && UNIT_OF.has(t));
    if (u) out.unit = UNIT_OF.get(u);
  }

  // What's left could be a material we haven't bought before ("40 किलो ऊन आया").
  const rest = tokens
    .map((t, i) => ({ t, i }))
    .filter(({ t, i }) => !used.has(i) && !isBoundary(t) && !SE.has(t) && !KO.has(t) && !KA.has(t) && !NUMBER_WORDS.has(t) && !PER.has(t) && !LATER.has(t));
  out.rest = rest.length && rest.length <= 3 ? titled(rest.map((x) => x.t)) : null;

  const has = (words) => tokens.some((t) => words.has(t));
  out.signals = {
    order: has(ORDER),
    received: has(RECEIVED),
    bought: has(BUY),
    goods: has(GOODS),
    ask: has(ASK),
    left: has(LEFT),
    later: has(LATER),
    weightUnit: tokens.some((t) => UNIT_OF.has(t) && UNIT_OF.get(t) !== 'piece'),
  };
  return out;
}

// ---------------------------------------------------------------- which kind of sentence
/** Open purchase orders matching what was said (supplier / material / number). */
function matchingOrders(state, f) {
  const open = purchaseOrderStatuses(state).filter((o) => o.open);
  if (f.poNumber) return open.filter((o) => String(o.number) === f.poNumber);
  return open.filter(
    (o) =>
      (!f.party || skeleton(o.party) === skeleton(f.party)) &&
      (!f.item || o.item === f.item) &&
      (f.party || f.item),
  );
}

/**
 * 'purchase' | 'order' | 'receive' | 'stockQuery' | 'supplierQuery' | null (not about raw material).
 * `products` words ("साड़ी", design numbers) belong to customer orders, so they never start one here.
 */
export function purchaseKind(text, state) {
  const f = parsePurchase(text, state);
  const s = f.signals;
  const material = f.materialKnown;
  const supplierKnown = f.party && knownSuppliers(state).includes(f.party);
  if (s.ask) {
    if (material && (s.left || !supplierKnown)) return 'stockQuery';
    if (supplierKnown) return 'supplierQuery';
    return null;
  }
  if (s.order && (material || (s.weightUnit && f.qty != null)) && !mentionsProduct(text, state)) return 'order';
  if ((s.received || s.goods) && f.rate == null && matchingOrders(state, f).length && (s.goods || !f.qty || material)) return 'receive';
  if ((material || (s.weightUnit && f.qty != null)) && (s.received || s.bought || f.party || f.rate != null) && !s.order) return 'purchase';
  return null;
}

function mentionsProduct(text, state) {
  const tokens = norm(text).split(' ');
  return (state.products ?? []).some((p) =>
    [p.name?.hi, p.name?.en, ...(p.keywords ?? [])].filter(Boolean).some((w) => {
      const k = norm(w).split(' ');
      return k.every((x) => tokens.includes(x));
    }),
  );
}

// ---------------------------------------------------------------- the conversation
export const missingOf = (flow) => {
  const d = flow.draft;
  if (flow.kind === 'receive') return d.poId ? [] : ['poId'];
  const miss = [];
  if (!d.item) miss.push('item');
  if (!(d.qty > 0)) miss.push('qty');
  if (d.item && !d.unit) miss.push('unit');
  return miss;
};

/** Far more than usual? (3× the biggest past purchase of this item, or a huge number for a new one.) */
export function unusualQty(state, item, qty) {
  const past = [...purchaseRows(state), ...(state.purchaseOrders ?? [])].filter((r) => r.item === item).map((r) => num(r.qty)).filter((q) => q > 0);
  if (past.length) {
    const max = Math.max(...past);
    return qty > max * 3 && qty - max >= 10 ? { max } : null;
  }
  return qty >= 5000 ? { max: null } : null;
}

const LANG_HI = (lang) => lang !== 'en';

/** What the assistant says. */
export function purchaseSpeech(lang, step, { flow, state, row } = {}) {
  const hi = LANG_HI(lang);
  const d = flow?.draft ?? {};
  const item = itemLabel(d.item, lang);
  const unit = unitSay(d.unit, lang);
  const what = hi ? { purchase: 'ख़रीद', order: 'ख़रीद का ऑर्डर', receive: 'माल आया' } : { purchase: 'Purchase', order: 'Purchase order', receive: 'Goods arrived' };
  switch (step) {
    case 'ask': {
      const miss = missingOf(flow);
      if (miss[0] === 'poId') {
        const list = flow.choices ?? [];
        if (!list.length) return hi ? 'कौन से सप्लायर का माल आया?' : "Whose goods arrived? Say the supplier's name.";
        const opts = list.map((o) => (hi ? `नंबर ${o.number} ${itemLabel(o.item, lang)}` : `number ${o.number}, ${itemLabel(o.item, lang)}`)).join(', ');
        return hi ? `${list.length} ऑर्डर खुले हैं: ${opts}। कौन सा आया?` : `${list.length} orders are open: ${opts}. Which one arrived?`;
      }
      const q = hi
        ? { item: 'कौन सा माल', qty: `कितना${unit ? ` ${unit}` : ''}`, unit: 'किलो, मीटर, लीटर या पीस' }
        : { item: 'which material', qty: `how much${unit ? ` (${unit})` : ''}`, unit: 'kg, metres, litres or pieces' };
      const list = miss.map((k) => q[k]).join(', ');
      return hi ? `${what[flow.kind]}। ${list}?` : `${what[flow.kind]}. ${list[0].toUpperCase()}${list.slice(1)}?`;
    }
    case 'askOptional': {
      const need = [!d.party && (hi ? 'किस सप्लायर से' : 'which supplier'), d.rate == null && (hi ? 'रेट क्या है' : 'what rate')].filter(Boolean);
      return hi ? `${need.join(', और ')}? या "बाद में" बोलिए।` : `${need.join(', and ')}? Or say "later".`;
    }
    case 'confirm': {
      const warn = flow.warn
        ? hi
          ? `ध्यान दीजिए: यह आम से बहुत ज़्यादा है${flow.warn.max ? ` (पहले सबसे ज़्यादा ${N(flow.warn.max)} ${unit})` : ''}। `
          : `Careful: that is far more than usual${flow.warn.max ? ` (the most before was ${N(flow.warn.max)} ${unit})` : ''}. `
        : '';
      if (flow.kind === 'receive') {
        const o = flow.order;
        const part = d.qty && d.qty < o.pending;
        return hi
          ? `${warn}${o.party ? `${o.party} का ` : ''}ऑर्डर नंबर ${o.number}: ${N(d.qty)} ${unitSay(o.unit, lang)} ${itemLabel(o.item, lang)} आया${part ? ` (बाकी ${N(o.pending - d.qty)})` : ''}। स्टॉक में जोड़कर सेव करूँ?`
          : `${warn}Order number ${o.number}${o.party ? ` from ${o.party}` : ''}: ${N(d.qty)} ${unitSay(o.unit, lang)} of ${itemLabel(o.item, lang)} arrived${part ? ` (${N(o.pending - d.qty)} still to come)` : ''}. Shall I add it to stock and save?`;
      }
      const total = d.rate != null ? d.qty * d.rate : null;
      const head = hi ? (flow.kind === 'order' ? 'ऑर्डर' : 'ख़रीद') : flow.kind === 'order' ? 'Order' : 'Purchase';
      const parts = hi
        ? [
            `${N(d.qty)} ${unit} ${item}`,
            d.party ? `${d.party} ${flow.kind === 'order' ? 'को' : 'से'}` : 'सप्लायर बाद में',
            d.rate != null ? `${N(d.rate)} रुपये ${unit}` : 'रेट बाद में',
            total != null ? `कुल ${money(total)}` : null,
          ]
        : [
            `${N(d.qty)} ${unit} of ${item}`,
            d.party ? `${flow.kind === 'order' ? 'to' : 'from'} ${d.party}` : 'supplier later',
            d.rate != null ? `at ${money(d.rate)} per ${d.unit || 'unit'}` : 'rate later',
            total != null ? `total ${money(total)}` : null,
          ];
      const tail = flow.toCheck ? (hi ? ' (मालिक या सुपरवाइज़र जाँचेंगे)' : ' (the owner or a supervisor will check it)') : '';
      return `${warn}${head}: ${parts.filter(Boolean).join(', ')}${tail}। ${hi ? 'सेव करूँ?' : 'Shall I save it?'}`.replace(/। (Shall)/, '. $1');
    }
    case 'saved':
      if (flow.kind === 'order') return hi ? `ठीक है, ख़रीद का ऑर्डर नंबर ${row?.number} दर्ज हो गया। माल आने पर "${d.party || 'सप्लायर'} का माल आ गया" बोलिए।` : `Done. Purchase order number ${row?.number} is saved as ordered. When it arrives, say "${d.party || 'the supplier'}'s goods arrived".`;
      return hi ? `सेव हो गया। ${itemLabel(row?.item ?? d.item, lang)} का स्टॉक ${N(row?.qty ?? d.qty)} ${unitSay(row?.unit ?? d.unit, lang)} बढ़ गया।` : `Saved. ${itemLabel(row?.item ?? d.item, lang)} stock went up by ${N(row?.qty ?? d.qty)} ${unitSay(row?.unit ?? d.unit, lang)}.`;
    case 'cancelled':
      return hi ? 'ठीक है, सेव नहीं किया।' : "Okay, I didn't save it.";
    case 'yesno':
      return hi ? 'हाँ या नहीं बोलिए। सेव करूँ?' : 'Please say yes or no. Shall I save it?';
    case 'gaveUp':
      return hi ? 'पूरा समझ नहीं आया। ख़रीद पेज पर फ़ॉर्म से जोड़ सकते हैं, या फिर से बोलिए।' : "I couldn't get all of it. You can use the form on the Purchases page, or say it again.";
    default:
      return '';
  }
}

/** Fill only what is still empty, from an answer. */
function merge(flow, text, state) {
  const f = parsePurchase(text, state);
  const d = { ...flow.draft };
  if (flow.kind === 'receive') {
    const list = flow.choices?.length ? flow.choices : purchaseOrderStatuses(state).filter((o) => o.open);
    const pick =
      (f.poNumber || f.qty != null ? list.find((o) => String(o.number) === String(f.poNumber ?? f.qty)) : null) ??
      list.filter((o) => (f.item && o.item === f.item) || (f.party && skeleton(o.party) === skeleton(f.party))).at(0) ??
      null;
    if (pick && !d.poId) return { ...flow, draft: { ...d, poId: pick.id, qty: pick.pending }, order: pick };
    return { ...flow, draft: d };
  }
  if (!d.item) {
    if (f.item) d.item = f.item;
    else if (flow.asking === 'item' && f.rest) d.item = f.rest;
  }
  if (!d.unit) d.unit = (f.item && f.item === d.item ? f.unit : null) ?? f.saidUnit ?? f.unit ?? null;
  if (!(d.qty > 0) && f.qty != null) d.qty = f.qty;
  if (d.rate == null && f.rate != null) d.rate = f.rate;
  if (d.rate == null && f.total != null && d.qty > 0) d.rate = Math.round((f.total / d.qty) * 100) / 100;
  if (!d.party && f.party) d.party = f.party;
  if (!d.party && flow.asking === 'optional' && f.rest && !f.signals.later && f.rate == null) d.party = f.rest;
  return { ...flow, draft: d };
}

/** Start a flow from a first sentence (or null when it isn't a purchase sentence). */
export function startPurchase(text, state, { lang = 'hi', worker = null } = {}) {
  const kind = purchaseKind(text, state);
  if (kind !== 'purchase' && kind !== 'order' && kind !== 'receive') return null;
  let flow = { kind, draft: { item: null, unit: null, qty: null, rate: null, party: null, poId: null }, tries: 0, lang, toCheck: kind !== 'order' && purchaseNeedsCheck(worker) };
  if (kind === 'receive') {
    const f = parsePurchase(text, state);
    const choices = matchingOrders(state, f);
    flow.choices = choices;
    if (choices.length === 1) {
      const o = choices[0];
      flow = { ...flow, order: o, draft: { ...flow.draft, poId: o.id, qty: f.qty > 0 && f.qty <= o.pending * 3 ? f.qty : o.pending, item: o.item, unit: o.unit } };
    }
    return flow;
  }
  flow = merge({ ...flow, asking: null }, text, state);
  if (!flow.draft.item && flow.asking == null) {
    const f = parsePurchase(text, state);
    if (f.rest) flow.draft.item = f.rest; // "40 किलो ऊन आया" — a new material
  }
  return flow;
}

const decide = (flow, state) => {
  const lang = flow.lang;
  if (missingOf(flow).length) {
    if (++flow.tries > 3) return { flow: null, say: purchaseSpeech(lang, 'gaveUp') };
    flow.asking = flow.kind === 'receive' ? 'poId' : missingOf(flow)[0];
    return { flow, say: purchaseSpeech(lang, 'ask', { flow, state }) };
  }
  if (flow.kind !== 'receive' && !flow.askedOptional && (flow.draft.rate == null || !flow.draft.party)) {
    flow.askedOptional = true;
    flow.asking = 'optional';
    return { flow, say: purchaseSpeech(lang, 'askOptional', { flow }) };
  }
  if (flow.kind === 'receive' && flow.draft.poId && !flow.order) flow.order = purchaseOrderStatuses(state).find((o) => o.id === flow.draft.poId);
  flow.warn = flow.kind === 'receive' ? null : unusualQty(state, flow.draft.item, flow.draft.qty);
  flow.confirming = true;
  flow.asking = 'confirm';
  flow.tries = 0;
  return { flow, say: purchaseSpeech(lang, 'confirm', { flow, state }) };
};

/**
 * One turn. `flow` is null for a new sentence. Returns null when the sentence isn't a purchase
 * (let the caller handle it), else { flow, say, save? } — flow null when finished.
 * save = { kind: 'purchase'|'order'|'receive', draft, order? } — build the row with purchaseRow().
 */
export function purchaseTurn(flow, text, state, { lang = 'hi', worker = null } = {}) {
  if (!flow) {
    const started = startPurchase(text, state, { lang, worker });
    if (!started) return null;
    return decide(started, state);
  }
  const cur = { ...flow, draft: { ...flow.draft } };
  if (cur.confirming) {
    const yn = parseYesNo(text);
    if (yn === 'yes') return { flow: null, say: null, save: { kind: cur.kind, draft: cur.draft, order: cur.order, toCheck: cur.toCheck }, done: cur };
    if (yn === 'no' || ++cur.tries > 1) return { flow: null, say: purchaseSpeech(cur.lang, 'cancelled') };
    return { flow: cur, say: purchaseSpeech(cur.lang, 'yesno') };
  }
  const tokens = norm(text).split(' ');
  if (cur.asking === 'optional') {
    // "बाद में" / "later" / "नहीं पता": save without them.
    const merged = merge(cur, text, state);
    if (parsePurchase(text, state).signals.later || parseYesNo(text) === 'no') return decide({ ...merged, askedOptional: true }, state);
    return decide(merged, state);
  }
  if (parseYesNo(text) === 'no' && !tokens.some((t) => tokenValue(t) != null) && cur.asking !== 'unit') return { flow: null, say: purchaseSpeech(cur.lang, 'cancelled') };
  let next = merge(cur, text, state);
  if (cur.asking === 'unit' && !next.draft.unit) {
    const u = tokens.find((t) => UNIT_OF.has(t));
    if (u) next.draft.unit = UNIT_OF.get(u);
  }
  return decide(next, state);
}

// ---------------------------------------------------------------- rows (same as the purchase form)
const nextNumber = (list) => String(Math.max(0, ...(list ?? []).map((o) => Number(o.number) || 0)) + 1);
const uidRow = () => `row-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The setup row a finished flow saves: { sheet: 'purchases'|'purchaseOrders', row }. */
export function purchaseRow(save, state, now = new Date()) {
  const d = save.draft;
  const date = dateOf(now.getTime());
  if (save.kind === 'order') {
    const due = dateOf(now.getTime() + 7 * 86400000);
    return { sheet: 'purchaseOrders', row: { number: nextNumber(state.purchaseOrders), item: d.item, unit: d.unit, qty: d.qty, rate: d.rate ?? '', party: d.party ?? '', date, due } };
  }
  if (save.kind === 'receive') {
    const o = save.order ?? purchaseOrderStatuses(state).find((x) => x.id === d.poId);
    return { sheet: 'purchases', row: { date, item: o.item, unit: o.unit, qty: d.qty ?? o.pending, rate: o.rate === 0 ? '' : o.rate, party: o.party ?? '', poId: o.id } };
  }
  return { sheet: 'purchases', row: { date, item: d.item, unit: d.unit, qty: d.qty, rate: d.rate ?? '', party: d.party ?? '' } };
}

const isText = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
/**
 * Server side: check a row sent from a Store / Supervisor phone and stamp who made it.
 * kind: 'purchase' | 'order' | 'receive'. Returns { sheet, row } or { error }.
 */
export function buildPurchase(kind, row, state, worker, now = new Date()) {
  if (!row || typeof row !== 'object') return { error: 'bad-row' };
  const qty = Number(row.qty);
  if (!(qty > 0) || qty > 1e7) return { error: 'bad-qty' };
  const rate = row.rate === '' || row.rate == null ? '' : Number(row.rate);
  if (rate !== '' && !(rate >= 0 && rate <= 1e8)) return { error: 'bad-rate' };
  const party = row.party == null ? '' : String(row.party).slice(0, 100);
  const by = { by: worker.id, byName: worker.name?.hi || worker.name?.en || '' };
  const toCheck = purchaseNeedsCheck(worker);
  const date = dateOf(now.getTime());
  if (kind === 'receive') {
    const o = purchaseOrderStatuses(state).find((x) => x.id === row.poId);
    if (!o || !o.open) return { error: 'no-open-order' };
    return { sheet: 'purchases', row: { id: uidRow(), date, item: o.item, unit: o.unit, qty, rate: o.rate === 0 ? '' : o.rate, party: o.party ?? '', poId: o.id, ...by, ...(toCheck ? { toCheck: true } : {}) } };
  }
  if (!isText(row.item, 100)) return { error: 'bad-item' };
  const unit = String(row.unit ?? '').slice(0, 20);
  const base = { id: uidRow(), date, item: row.item.trim(), unit, qty, rate, party, ...by };
  if (kind === 'order') return { sheet: 'purchaseOrders', row: { ...base, number: nextNumber(state.purchaseOrders), due: /^\d{4}-\d{2}-\d{2}$/.test(row.due ?? '') ? row.due : dateOf(now.getTime() + 7 * 86400000) } };
  if (kind === 'purchase') return { sheet: 'purchases', row: { ...base, ...(toCheck ? { toCheck: true } : {}) } };
  return { error: 'bad-kind' };
}

/** A supervisor (or the owner) checks a Store purchase: { patch } or { error }. */
export function confirmPatch(rate, checker) {
  const r = rate === '' || rate == null ? null : Number(rate);
  if (r != null && !(r >= 0 && r <= 1e8)) return { error: 'bad-rate' };
  return { patch: { toCheck: false, ...(r != null ? { rate: r } : {}), checkedBy: checker?.id ?? 0, checkedAt: Date.now() } };
}

/** Purchases waiting for the owner or a supervisor. */
export const purchasesToCheck = (state) => (state.purchases ?? []).filter((r) => r.toCheck);

// ---------------------------------------------------------------- questions
function rangeOf(tokens) {
  const has = (list) => list.some((w) => tokens.includes(w));
  if (has(['आज', 'aaj', 'today'])) return 'today';
  if (has(['कल', 'kal', 'yesterday'])) return 'yesterday';
  if (has(['हफ्ते', 'हफ्ता', 'hafte', 'hafta', 'week', 'सप्ताह'])) return 'week';
  if (has(['महीने', 'महीना', 'mahine', 'mahina', 'month'])) return 'month';
  return 'all';
}
const RANGE_SAY = {
  hi: { today: 'आज', yesterday: 'कल', week: 'इस हफ़्ते', month: 'इस महीने', all: 'अब तक' },
  en: { today: 'today', yesterday: 'yesterday', week: 'this week', month: 'this month', all: 'so far' },
};

/** "रेशम कितना बचा है?" / "इस महीने Shah Yarn से कितना लिया?" → the answer text, or null. */
export function purchaseAnswer(text, state, lang = 'hi') {
  const kind = purchaseKind(text, state);
  const hi = LANG_HI(lang);
  const f = parsePurchase(text, state);
  if (kind === 'stockQuery') {
    const r = rawMaterials(state).find((x) => x.item === f.item);
    const name = itemLabel(f.item, lang);
    if (!r) return hi ? `${name} की कोई ख़रीद दर्ज नहीं है।` : `No purchase of ${name} is recorded.`;
    const u = unitSay(r.unit, lang);
    const onOrder = r.onOrder > 0 ? (hi ? ` ${N(r.onOrder)} ${u} ऑर्डर पर आ रहा है।` : ` ${N(r.onOrder)} ${u} is on order.`) : '';
    if (r.left < 0)
      return hi
        ? `${name}: ${N(r.qty)} ${u} ख़रीदा, पर ${N(r.used)} ${u} इस्तेमाल हो चुका — कोई ख़रीद दर्ज करना बाकी है।${onOrder}`
        : `${name}: ${N(r.qty)} ${u} bought but ${N(r.used)} ${u} already used — a purchase is missing.${onOrder}`;
    return hi
      ? `${name} ${N(r.left)} ${u} बचा है (${N(r.qty)} ख़रीदा, ${N(r.used)} इस्तेमाल हुआ)।${onOrder}`
      : `${N(r.left)} ${u} of ${name} is left (${N(r.qty)} bought, ${N(r.used)} used).${onOrder}`;
  }
  if (kind === 'supplierQuery') {
    const range = rangeOf(norm(text).split(' '));
    const from = rangeStart(range);
    const rows = purchaseRows(state).filter((r) => skeleton(r.party) === skeleton(f.party) && r.ts >= from && (range !== 'yesterday' || r.ts < rangeStart('today')));
    const R = RANGE_SAY[hi ? 'hi' : 'en'][range];
    if (!rows.length) return hi ? `${R} ${f.party} से कुछ नहीं लिया।` : `Nothing bought from ${f.party} ${R}.`;
    const byItem = new Map();
    for (const r of rows) {
      const k = `${r.item}|${r.unit}`;
      const g = byItem.get(k) ?? { item: r.item, unit: r.unit, qty: 0 };
      g.qty += r.qty;
      byItem.set(k, g);
    }
    const parts = [...byItem.values()].map((g) => (hi ? `${N(g.qty)} ${unitSay(g.unit, lang)} ${itemLabel(g.item, lang)}` : `${N(g.qty)} ${unitSay(g.unit, lang)} of ${itemLabel(g.item, lang)}`));
    const amount = rows.reduce((n, r) => n + r.amount, 0);
    const unpriced = rows.some((r) => !(r.rate > 0));
    return hi
      ? `${R} ${f.party} से ${rows.length} बार लिया: ${parts.join(', ')}। कुल ${money(amount)}${unpriced ? ' (कुछ का रेट अभी बाकी है)' : ''}।`
      : `${R[0].toUpperCase()}${R.slice(1)} you bought from ${f.party} ${rows.length} time${rows.length === 1 ? '' : 's'}: ${parts.join(', ')}. Total ${money(amount)}${unpriced ? ' (some rates still to add)' : ''}.`;
  }
  return null;
}
