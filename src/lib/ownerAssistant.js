// Owner voice assistant: answers spoken questions about the factory from the live data.
// Pure and rule based (no LLM, no keys, no network): words → intent + entities → answer.
//
//   answerOwner('aaj ka status batao', state, { lang: 'hi', biz })
//     → { intent, lang: 'hi'|'en', text, speech }
//
// It understands Hindi (Devanagari), Hinglish (romanised) and English, and answers in the
// language the owner used. `biz` is the optional business module (sales / stock / orders);
// when it is missing, everything is computed here from the raw state instead.
import { findNumbers, normalizeDevanagari } from './numbers.js';
import { REJECT_REASONS } from '../data/products.js';
import { bottleneckOf, disputes, finishedCount, stageBalances, workEvents } from './validate.js';
import { qualityReport, stuckLots } from './quality.js';

// ---------------------------------------------------------------- text helpers
const DEV_DIGITS = '०१२३४५६७८९';
export function norm(text) {
  let s = normalizeDevanagari(String(text ?? '').toLowerCase());
  s = s.replace(/[०-९]/g, (d) => String(DEV_DIGITS.indexOf(d)));
  s = s.replace(/(\d),(?=\d{2,3}\b)/g, '$1');
  s = s.replace(/[’']/g, '');
  s = s.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ');
  s = s.replace(/(\d)(\D)/g, '$1 $2').replace(/(\D)(\d)/g, '$1 $2');
  return s.replace(/\s+/g, ' ').trim();
}
const phrases = (list) => [...new Set(list.map(norm).filter(Boolean))];
const has = (padded, list) => list.some((p) => padded.includes(` ${p} `));
const count = (padded, list) => list.filter((p) => padded.includes(` ${p} `)).length;
const nameOf = (thing, lang) => {
  const n = thing?.name ?? thing;
  if (typeof n === 'string') return n;
  if (!n || typeof n !== 'object') return '';
  return n[lang] || n.en || n.hi || '';
};
const fmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const N = (v) => fmt.format(Math.round(Number(v) || 0));
const money = (v) => `₹${N(v)}`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ---------------------------------------------------------------- vocabulary
const W = {
  help: phrases(['help', 'madad', 'मदद', 'हेल्प', 'kya kar sakte', 'क्या कर सकते', 'क्या पूछ', 'kya puch', 'kya pooch', 'what can you', 'what can i ask', 'commands', 'कमांड', 'options']),
  bye: phrases(['bye', 'बाय', 'bas', 'बस', 'band karo', 'बंद करो', 'thank you', 'thanks', 'थैंक यू', 'थैंक्स', 'dhanyavad', 'dhanyawad', 'धन्यवाद', 'shukriya', 'शुक्रिया', 'stop', 'स्टॉप', 'ruk jao', 'रुक जाओ', 'that s all', 'thats all', 'goodbye', 'अलविदा']),
  hello: phrases(['namaste', 'namaskar', 'नमस्ते', 'नमस्कार', 'hello', 'हेलो', 'हैलो', 'hi', 'हाय', 'hey', 'good morning', 'गुड मॉर्निंग', 'ram ram', 'राम राम']),
  briefing: phrases([
    'status', 'स्टेटस', 'briefing', 'ब्रीफिंग', 'brief', 'summary', 'सारांश', 'समरी', 'report', 'रिपोर्ट', 'haal', 'हाल', 'हालचाल', 'update', 'अपडेट',
    'kya chal raha', 'क्या चल रहा', 'overview', 'how is the factory', 'how was the day', 'how are things', 'kaam kaisa', 'काम कैसा', 'कैसा चल रहा', 'kaisa chal raha', 'kaisa raha', 'कैसा रहा', 'sab theek', 'hisab', 'हिसाब', 'हिसाब किताब', 'सब ठीक', 'hisab kitab', 'progress', 'प्रोग्रेस', 'प्रगति',
  ]),
  production: phrases(['kitna kaam', 'कितना काम', 'kitne piece', 'कितने पीस', 'production', 'प्रोडक्शन', 'उत्पादन', 'kitna bana', 'कितना बना', 'कितने बने', 'kitne bane', 'pieces made', 'how many pieces', 'output']),
  pending: phrases(['pending', 'पेंडिंग', 'बाकी', 'baki', 'baaki', 'bacha', 'बचा', 'बचे', 'remaining', 'left', 'waiting', 'वेटिंग', 'पड़ा', 'पडा', 'pada', 'pade', 'पड़े', 'पडे', 'kitna hai', 'कितना है', 'kitne hai', 'कितने हैं', 'how much', 'how many']),
  bottleneck: phrases(['bottleneck', 'बॉटलनेक', 'बोटलनेक', 'atka', 'अटका', 'अटके', 'atke', 'ruka', 'रुका', 'रुके', 'ruke', 'फंसा', 'फंसे', 'phansa', 'fansa', 'stuck', 'jam', 'जाम', 'रुकावट', 'slow', 'delay', 'देरी', 'deri', 'kahan zyada', 'कहां ज्यादा', 'कहाँ ज्यादा']),
  complete: phrases(['complete', 'कंप्लीट', 'कम्पलीट', 'कंपलीट', 'पूरा', 'पूरे', 'पूरी', 'pura', 'poora', 'pure', 'ready', 'रेडी', 'तैयार', 'taiyar', 'tayyar', 'done', 'finished', 'finish', 'खत्म', 'khatam', 'ban gaya', 'बन गया', 'बन गए', 'ban gaye']),
  delivered: phrases(['deliver', 'delivered', 'delivery', 'डिलीवर', 'डिलिवर', 'डिलीवरी', 'डिलिवरी', 'dispatch', 'dispatched', 'डिस्पैच', 'bheja', 'bhej', 'भेजा', 'भेज', 'भेजे', 'pahuncha', 'पहुंचा', 'पहुंच', 'shipped', 'sent', 'गया माल']),
  order: phrases(['order', 'orders', 'ऑर्डर', 'आर्डर', 'ऑडर', 'ओर्डर', 'design', 'डिजाइन', 'डिज़ाइन', 'डिजाईन', 'dizain', 'lot', 'लॉट']),
  stock: phrases(['stock', 'स्टॉक', 'स्टाक', 'ready stock', 'maal', 'माल', 'godown', 'गोदाम', 'inventory', 'इन्वेंटरी', 'available', 'उपलब्ध', 'तैयार माल', 'kitna ready', 'कितना तैयार', 'kitna taiyar']),
  sales: phrases(['sale', 'sales', 'सेल', 'सेल्स', 'बिक्री', 'bikri', 'bikri', 'बिका', 'बिकी', 'बिके', 'bika', 'biki', 'bike', 'sold', 'sell', 'बेचा', 'बेची', 'बेचे', 'becha', 'bechi', 'beche', 'revenue', 'रेवेन्यू', 'kamai', 'कमाई', 'income', 'आमदनी', 'पैसे आए', 'paise aaye', 'कितने पैसे आए', 'aamdani', 'galla', 'गल्ला', 'turnover']),
  purchase: phrases(['purchase', 'purchases', 'buy', 'bought', 'परचेज', 'पर्चेज', 'खरीद', 'खरीदा', 'खरीदी', 'खरीदे', 'kharid', 'kharida', 'kharidi', 'raw material', 'रॉ मटेरियल', 'कच्चा माल', 'kaccha maal', 'kachcha', 'धागा', 'dhaga', 'yarn', 'supplier', 'सप्लायर', 'kharcha', 'खर्चा', 'खर्च', 'expense', 'expenses', 'material', 'मटेरियल']),
  top: phrases(['sabse zyada', 'sabse jyada', 'sabse adhik', 'सबसे ज्यादा', 'सबसे ज़्यादा', 'सबसे अधिक', 'sabse accha', 'sabse achha', 'सबसे अच्छा', 'best', 'top', 'most', 'highest', 'star', 'number one', 'नंबर वन']),
  least: phrases(['sabse kam', 'सबसे कम', 'least', 'lowest', 'worst', 'kam kaam', 'कम काम']),
  who: phrases(['kisne', 'किसने', 'kaun', 'कौन', 'who', 'which worker', 'kis worker', 'किस कारीगर', 'kis karigar', 'kiska', 'किसका']),
  workerWord: phrases(['worker', 'workers', 'वर्कर', 'कारीगर', 'karigar', 'mazdoor', 'मजदूर', 'staff', 'स्टाफ', 'log', 'लोग', 'aadmi', 'आदमी', 'employee']),
  wages: phrases(['wages', 'wage', 'वेज', 'मजदूरी', 'mazdoori', 'majduri', 'mazduri', 'payment', 'पेमेंट', 'salary', 'सैलरी', 'तनख्वाह', 'tankhwah', 'owe', 'owed', 'dena', 'dene', 'देना', 'देने', 'बकाया', 'bakaya', 'pay', 'payout', 'kamaya', 'कमाया', 'kamaye', 'कमाए', 'earned']),
  rejects: phrases(['reject', 'rejects', 'rejected', 'रिजेक्ट', 'खराब', 'kharab', 'kharaab', 'defect', 'defective', 'बेकार', 'bekar', 'damage', 'damaged', 'waste', 'wastage', 'quality problem']),
  disputes: phrases(['dispute', 'disputes', 'डिस्प्यूट', 'विवाद', 'kam mila', 'कम मिला', 'कम मिले', 'kam aaya', 'कम आया', 'kam aaye', 'gayab', 'गायब', 'missing', 'short', 'shortfall', 'गड़बड़', 'गडबड', 'gadbad', 'mismatch', 'chori', 'चोरी']),
  active: phrases(['kitne log', 'कितने लोग', 'kaun aaya', 'कौन आया', 'कौन कौन', 'kaun kaun', 'present', 'हाजिर', 'haazir', 'attendance', 'हाजिरी', 'हाज़िरी', 'active', 'एक्टिव', 'kaam par', 'काम पर', 'kitne karigar', 'कितने कारीगर', 'kitne worker', 'कितने वर्कर', 'how many workers', 'who came', 'who is working']),
  money: phrases(['kitne ki', 'कितने की', 'kitne rupaye', 'कितने रुपये', 'rupees', 'रुपये', 'रुपए', 'amount', 'अमाउंट', 'value', 'kitna paisa', 'कितना पैसा']),
};
const RANGE = {
  today: phrases(['aaj', 'आज', 'today', 'todays', 'abhi tak aaj', 'is din']),
  yesterday: phrases(['kal', 'कल', 'yesterday', 'pichhle din', 'बीता कल']),
  week: phrases(['week', 'वीक', 'hafta', 'hafte', 'हफ्ता', 'हफ्ते', 'हफ़्ते', 'saptah', 'सप्ताह', '7 din', 'saat din', 'सात दिन', 'is hafte', 'this week', 'last 7 days']),
  month: phrases(['month', 'मंथ', 'mahina', 'mahine', 'महीना', 'महीने', 'is mahine', 'this month']),
  all: phrases(['total', 'टोटल', 'kul', 'कुल', 'ab tak', 'अब तक', 'abhi tak', 'अभी तक', 'so far', 'all time', 'overall', 'सब मिलाकर', 'sab milakar', 'shuru se', 'शुरू से', 'till now', 'till date']),
};
const STOCK_STRONG = phrases(['stock', 'स्टॉक', 'स्टाक', 'inventory', 'godown', 'गोदाम', 'तैयार माल', 'ready stock']);
const ORDER_NUMBER_WORDS = phrases(['order', 'ऑर्डर', 'आर्डर', 'ऑडर', 'ओर्डर', 'design', 'डिजाइन', 'डिज़ाइन', 'डिजाईन', 'dizain', 'lot', 'लॉट', 'number', 'नंबर', 'नम्बर', 'no', 'नं']);
const WORKER_NUMBER_WORDS = phrases(['worker', 'वर्कर', 'कारीगर', 'karigar', 'id', 'आईडी', 'token', 'टोकन']);
const HINGLISH = new Set(phrases([
  'kya', 'kitna', 'kitne', 'kitni', 'hai', 'hain', 'hua', 'hui', 'hue', 'aaj', 'kal', 'ka', 'ki', 'ke', 'mein', 'kaun', 'kis', 'kisne', 'batao', 'bata', 'bataiye',
  'kaisa', 'kab', 'abhi', 'sabse', 'zyada', 'jyada', 'kaam', 'maal', 'bika', 'biki', 'gaya', 'gaye', 'tak', 'aur', 'nahi', 'haan', 'karo', 'kahan', 'kidhar', 'wala', 'wale', 'hum', 'mera', 'hamara', 'apna', 'chal', 'raha',
  'ko', 'se', 'diye', 'diya', 'di', 'bech', 'bechi', 'beche', 'becha', 'bik', 'bike', 'liya', 'liye', 'aaya', 'aaye', 'bhav', 'chahiye', 'tareekh', 'tarikh', 'wapas',
]));

// ---------------------------------------------------------------- time ranges
function rangeFor(padded, fallback) {
  if (has(padded, RANGE.yesterday)) return 'yesterday';
  if (has(padded, RANGE.week)) return 'week';
  if (has(padded, RANGE.month)) return 'month';
  if (has(padded, RANGE.all)) return 'all';
  if (has(padded, RANGE.today)) return 'today';
  return fallback;
}
function bounds(range, now = new Date()) {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (range === 'today') return [day, Infinity];
  if (range === 'yesterday') return [day - 86400000, day];
  if (range === 'week') return [day - 6 * 86400000, Infinity];
  if (range === 'month') return [new Date(now.getFullYear(), now.getMonth(), 1).getTime(), Infinity];
  return [-Infinity, Infinity];
}
const dateTs = (d) => {
  if (typeof d === 'number') return d;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : NaN;
};
const inRange = (ts, [from, to]) => Number.isFinite(ts) && ts >= from && ts < to;
const RANGE_LABEL = {
  hi: { today: 'आज', yesterday: 'कल', week: 'इस हफ़्ते', month: 'इस महीने', all: 'अब तक' },
  en: { today: 'today', yesterday: 'yesterday', week: 'this week', month: 'this month', all: 'so far' },
};

// ---------------------------------------------------------------- data (business module if present, else local)
const productPrice = (p) => num(p?.price ?? p?.salePrice ?? p?.sellingPrice);

function localSales(state) {
  const sheet = (state.sales ?? []).map((r) => {
    const p = state.products.find((x) => x.id === r.productId);
    const rate = num(r.rate) || productPrice(p);
    return { id: r.id, ts: dateTs(r.date), productId: r.productId, qty: num(r.qty), rate, amount: num(r.qty) * rate, party: r.party ?? '' };
  });
  const voice = (state.ledger ?? [])
    .filter((e) => e.type === 'sale')
    .map((e) => {
      const p = state.products.find((x) => x.id === e.productId);
      const rate = num(e.price ?? e.rate) || productPrice(p);
      return { id: e.id, ts: e.ts, productId: e.productId, qty: num(e.qty), rate, amount: num(e.amount) || num(e.qty) * rate, party: e.party ?? '' };
    });
  return [...sheet, ...voice];
}

function makeData(state, biz, lang = 'hi') {
  const fixOrder = (o) => (o ? { ...o, finished: num(o.made ?? o.finished) } : o);
  const safe = (fn, fallback) => {
    try {
      const v = fn();
      return v ?? fallback();
    } catch {
      return fallback();
    }
  };
  const sales = safe(
    () =>
      biz?.allSales?.(state)?.map((s) => ({ ...s, ts: Number.isFinite(dateTs(s.date)) ? dateTs(s.date) : s.ts, qty: num(s.qty), amount: num(s.amount) || num(s.qty) * num(s.rate) })),
    () => localSales(state),
  );
  const soldOf = (pid) => sales.filter((s) => s.productId === pid).reduce((n, s) => n + s.qty, 0);
  const stock = safe(
    () =>
      biz?.readyStock?.(state)?.map((r) => ({
        product: r.product ?? state.products.find((p) => p.id === r.productId),
        finished: num(r.finished),
        sold: num(r.sold),
        ready: num(r.ready),
        price: num(r.price),
        opening: num(r.opening),
        bySize: r.bySize,
      })),
    () =>
      state.products
        .filter((p) => p.stages?.length)
        .map((p) => {
          const finished = finishedCount(state.ledger, p);
          const opening = Math.max(0, Math.floor(num(p.openingStock)));
          const sold = soldOf(p.id);
          return { product: p, finished, opening, sold, ready: Math.max(0, opening + finished - sold), price: productPrice(p) };
        }),
  );
  const orders = safe(
    () => biz?.orderStatuses?.(state, lang)?.filter(Boolean).map(fixOrder),
    () =>
      (state.orders ?? []).map((o) => {
        const product = state.products.find((p) => p.id === o.productId);
        const qty = num(o.qty ?? o.quantity);
        const made = product ? finishedCount(state.ledger, product) : 0;
        const finished = qty ? Math.min(made, qty) : made;
        const delivered = Math.min(qty || Infinity, num(o.delivered ?? o.deliveredQty) || (product ? soldOf(product.id) : 0));
        const s = String(o.status ?? '').toLowerCase();
        const status =
          /deliver|dispatch|ship/.test(s) || (qty && delivered >= qty)
            ? 'delivered'
            : /complete|ready|done|finish/.test(s) || (qty && finished >= qty)
              ? 'complete'
              : 'in-production';
        const neck = product ? bottleneckOf(state.ledger, product) : null;
        return {
          id: o.id,
          number: String(o.number ?? o.no ?? o.orderNo ?? o.code ?? ''),
          productId: o.productId,
          customer: o.customer ?? o.party ?? '',
          qty,
          due: o.due ?? o.dueDate ?? '',
          finished,
          delivered,
          ready: Math.max(0, finished - delivered),
          status,
          pct: pct(finished, qty),
          bottleneck: neck ? { stage: neck.stage, waiting: neck.waiting } : null,
        };
      }),
  );
  const findOrder = (n) => {
    const key = String(n);
    const viaBiz = safe(
      () => fixOrder(biz?.findOrder?.(state, key, lang)),
      () => null,
    );
    if (viaBiz) return viaBiz;
    return (
      orders.find((o) => String(o.number) === key || String(o.id) === key) ??
      orders.find((o) => String(o.number).replace(/\D/g, '') === key) ??
      null
    );
  };
  const purchases = (state.purchases ?? []).map((r) => ({
    ts: dateTs(r.date),
    item: r.item ?? '',
    party: r.party ?? '',
    qty: num(r.qty),
    amount: num(r.amount) || num(r.qty) * num(r.rate),
  }));
  return { sales, stock, orders, findOrder, purchases };
}

// ---------------------------------------------------------------- entities
const workerWords = (w) => [w.name?.hi, w.name?.en, ...(w.aliases ?? [])].filter(Boolean).map(norm);
const stageWords = (s) => [s.name?.hi, s.name?.en, ...(s.keywords ?? [])].filter(Boolean).map(norm);
const productWords = (p) =>
  [p.name?.hi, p.name?.en, ...(p.keywords ?? [])]
    .filter(Boolean)
    .flatMap((w) => norm(w).split(' '))
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w));

function numberAfter(tokens, words) {
  const spans = findNumbers(tokens);
  for (const s of spans) {
    for (let back = 1; back <= 2; back++) {
      const prev = tokens[s.start - back];
      if (prev && words.includes(prev)) return s.value;
    }
  }
  return null;
}

function entities(text, state) {
  const clean = norm(text);
  const tokens = clean.split(' ').filter(Boolean);
  const padded = ` ${clean} `;

  // Stage (longest phrase wins), with its product(s).
  let stage = null;
  let stageLen = 0;
  const stageHits = [];
  for (const p of state.products) {
    for (const s of p.stages ?? []) {
      for (const w of stageWords(s)) {
        if (w && padded.includes(` ${w} `)) {
          if (w.length > stageLen) [stage, stageLen] = [s, w.length];
          stageHits.push({ product: p, stage: s, len: w.length });
        }
      }
    }
  }
  // The same word (e.g. "packing") can be a stage of several products.
  const stageMatches = stage
    ? [...new Map(stageHits.filter((h) => normName(h.stage) === normName(stage)).map((h) => [`${h.product.id}/${h.stage.id}`, h])).values()]
    : [];

  // Product by name (unique best overlap).
  const NOT_PRODUCT = new Set(['bana', 'bani', 'bane', 'banaa', 'banaya', 'banai', 'banta', 'banti', 'bante', 'banega', 'banenge', 'banna', 'banne', 'kitna', 'kitne', 'kitni']);
  let product = null;
  let best = 0;
  let tie = false;
  const tokenSet = new Set(tokens);
  for (const p of state.products) {
    // Fuzzy prefix match, but never on everyday verbs: "kitna bana" must not mean "Banarasi".
    const near = (w) => tokenSet.has(w) || (/^[a-z]{4,}$/.test(w) && tokens.some((t) => t.length >= 4 && !NOT_PRODUCT.has(t) && t.slice(0, 4) === w.slice(0, 4)));
    const score = [...new Set(productWords(p))].filter(near).length;
    if (score > best) [product, best, tie] = [p, score, false];
    else if (score && score === best) tie = true;
  }
  if (tie) product = null;

  const orderNo = numberAfter(tokens, ORDER_NUMBER_WORDS.filter((w) => !['number', 'नंबर', 'नम्बर', 'no', 'नं'].includes(w))) ??
    (has(padded, W.order) ? numberAfter(tokens, ORDER_NUMBER_WORDS) : null);
  if (!product && orderNo != null) product = state.products.find((p) => String(p.code) === String(orderNo)) ?? null;

  const workerNo = numberAfter(tokens, WORKER_NUMBER_WORDS);
  const worker =
    state.workers.find((w) => workerWords(w).some((n) => n && padded.includes(` ${n} `))) ??
    (workerNo != null ? state.workers.find((w) => w.id === workerNo) : null) ??
    null;

  return { clean, tokens, padded, stage, stageMatches, product, orderNo, worker };
}
const normName = (s) => `${s.name?.en ?? ''}|${s.name?.hi ?? ''}`.toLowerCase();

/** Which language did the owner speak? Devanagari or Hinglish → Hindi; plain English → English. */
export function detectLang(text, fallback = 'hi') {
  const raw = String(text ?? '');
  if (/[ऀ-ॿ]/.test(raw)) return 'hi';
  const tokens = norm(raw).split(' ').filter(Boolean);
  if (!tokens.length) return fallback;
  const hinglish = tokens.filter((t) => HINGLISH.has(t)).length;
  if (hinglish >= 1 && hinglish / tokens.length >= 0.15) return 'hi';
  return /[a-z]/.test(raw.toLowerCase()) ? 'en' : fallback;
}

// ---------------------------------------------------------------- intent
// "कितने पीस तैयार हैं" / "how many pieces are ready" asks about stock lying ready now (the
// dashboard's ready stock), not about today's production — unless a time or a "made" verb is said.
const READY_NOW = phrases(['hai', 'hain', 'है', 'हैं', 'he', 'hein', 'are', 'is', 'padi', 'pade', 'पड़े', 'पड़ी', 'rakhe', 'रखे', 'abhi', 'अभी']);
const MADE_VERB = phrases(['hue', 'हुए', 'hua', 'हुआ', 'hui', 'हुई', 'bane', 'बने', 'bana', 'बना', 'bani', 'बनी', 'ban gaye', 'बन गए', 'ban gaya', 'बन गया', 'made', 'were', 'was', 'did', 'kiye', 'किए', 'किये']);
const readyNow = (p) => has(p, READY_NOW) && !has(p, MADE_VERB) && !rangeFor(p, null);

const INTENTS = ['bye', 'help', 'disputes', 'rejects', 'wages', 'purchase', 'sales', 'delivered', 'stock', 'top', 'active', 'bottleneck', 'production', 'briefing', 'hello'];

export function classify(text, state) {
  const e = entities(text, state);
  const p = e.padded;
  const score = Object.fromEntries(Object.keys(W).map((k) => [k, count(p, W[k])]));
  // Pure courtesy ("thank you") only ends the chat when nothing else was asked.
  const asksSomething = INTENTS.some((k) => !['bye', 'hello', 'help'].includes(k) && score[k] > 0) || e.stage || e.orderNo != null || e.worker;
  let intent = null;

  if (!e.clean) intent = 'empty';
  else if (score.bye && !asksSomething) intent = 'bye';
  else if (score.help && !asksSomething) intent = 'help';
  else if (score.disputes) intent = 'disputes';
  else if (e.worker && (score.wages || score.production || score.rejects || score.top === 0)) intent = score.wages ? 'workerWages' : 'worker';
  else if (score.wages) intent = 'wages';
  else if ((score.top || score.least) && (score.who || score.workerWord || has(p, phrases(['kaam', 'काम', 'work', 'worked', 'pieces', 'पीस', 'production'])))) intent = score.least ? 'leastWorker' : 'topWorker';
  else if (score.active) intent = 'active';
  else if (score.purchase) intent = 'purchase';
  else if (score.delivered && (e.orderNo != null || e.product)) intent = 'order';
  else if (score.sales && !(score.complete && e.orderNo != null)) intent = 'sales';
  else if (e.orderNo != null || (has(p, W.order) && (score.complete || score.delivered || has(p, W.pending)))) intent = e.orderNo != null || e.product ? 'order' : 'orders';
  else if (score.delivered) intent = 'orders';
  else if (e.stage && !has(p, STOCK_STRONG)) intent = 'stage';
  else if (score.bottleneck) intent = 'bottleneck';
  else if (score.rejects) intent = 'rejects';
  else if (score.stock || (score.complete && !e.product && (has(p, W.pending) || readyNow(p)))) intent = 'stock';
  else if (e.product) intent = 'product';
  else if (score.top && score.who) intent = 'topWorker';
  else if (score.production) intent = 'production';
  else if (has(p, W.order)) intent = 'orders';
  else if (score.briefing) intent = 'briefing';
  else if (score.hello) intent = 'hello';
  else if (score.help) intent = 'help';
  return { intent: intent ?? 'unknown', ...e };
}

// ---------------------------------------------------------------- answers
function workerTotals(state, range) {
  const b = bounds(range);
  const stageRate = new Map(state.products.flatMap((p) => (p.stages ?? []).map((s) => [`${p.id}/${s.id}`, num(s.rate)])));
  const rows = new Map(state.workers.map((w) => [w.id, { worker: w, good: 0, rejected: 0, wages: 0, reports: 0 }]));
  for (const e of workEvents(state.ledger)) {
    if (!inRange(e.ts, b)) continue;
    if (!rows.has(e.workerId)) rows.set(e.workerId, { worker: { id: e.workerId, name: e.workerName }, good: 0, rejected: 0, wages: 0, reports: 0 });
    const r = rows.get(e.workerId);
    r.good += num(e.good);
    r.rejected += num(e.rejected);
    r.reports += 1;
    r.wages += num(e.good) * (stageRate.get(`${e.productId}/${e.stageId}`) ?? 0);
  }
  return [...rows.values()];
}

function production(state, range) {
  const b = bounds(range);
  const ev = workEvents(state.ledger).filter((e) => inRange(e.ts, b));
  return {
    good: ev.reduce((n, e) => n + num(e.good), 0),
    rejected: ev.reduce((n, e) => n + num(e.rejected), 0),
    workers: new Set(ev.map((e) => e.workerId)).size,
    entries: ev.length,
  };
}

function biggestBottleneck(state) {
  let best = null;
  for (const p of state.products) {
    if (!p.stages?.length) continue;
    const neck = bottleneckOf(state.ledger, p);
    if (neck && (!best || neck.waiting > best.neck.waiting)) best = { product: p, neck };
  }
  return best;
}

const SUGGEST = {
  hi: ['आज का स्टेटस', 'कटिंग में कितना पेंडिंग है', 'ऑर्डर 7 पूरा हुआ?', 'कितना तैयार स्टॉक है', 'आज कितनी सेल हुई', 'सबसे ज़्यादा काम किसने किया', 'इस हफ़्ते की मज़दूरी', 'माल कहाँ अटका है'],
  en: ["Today's briefing", 'How much is pending in cutting?', 'Is order 7 complete?', 'How much ready stock?', 'Sales today', 'Who worked the most today?', "This week's wages", 'Where is work stuck?'],
};
export const suggestions = (lang) => SUGGEST[lang] ?? SUGGEST.hi;
export const greeting = (lang, owner) =>
  lang === 'en' ? `Namaste${owner ? ` ${owner}` : ''}! How can I help you?` : `नमस्ते${owner ? ` ${owner} जी` : ''}! मैं आपकी क्या मदद कर सकता हूँ?`;

// One greeting only, in the app's language (Hindi unless EN is chosen).
export const greetingBoth = (lang, owner) => [{ lang: lang === 'en' ? 'en' : 'hi', text: greeting(lang === 'en' ? 'en' : 'hi', owner) }];

function answerFor(c, state, lang, data) {
  const hi = lang === 'hi';
  const L = (x) => nameOf(x, lang);
  const R = (range) => RANGE_LABEL[lang][range];
  const pieces = (n) => (hi ? `${N(n)} पीस` : `${N(n)} piece${Math.round(n) === 1 ? '' : 's'}`);
  const design = (p) => (p ? (hi ? `${L(p)} (डिज़ाइन ${p.code})` : `${L(p)} (design ${p.code})`) : '');
  const P = c.padded;

  switch (c.intent) {
    case 'empty':
      return hi ? 'मुझे कुछ सुनाई नहीं दिया। फिर से बोलिए।' : "I didn't catch that. Please say it again.";
    case 'bye':
      return hi ? 'ठीक है, धन्यवाद! जब ज़रूरत हो, माइक दबाइए।' : 'Okay, thank you! Tap the mic whenever you need me.';
    case 'hello':
      return greeting(lang, state.business?.owner);
    case 'help':
      return hi
        ? `आप पूछ सकते हैं: ${SUGGEST.hi.slice(0, 6).join(', ')}।`
        : `You can ask: ${SUGGEST.en.slice(0, 6).join(', ')}.`;

    case 'briefing': {
      const range = rangeFor(P, 'today');
      const pr = production(state, range);
      const b = bounds(range);
      const sales = data.sales.filter((s) => inRange(s.ts, b));
      const salesQty = sales.reduce((n, s) => n + s.qty, 0);
      const revenue = sales.reduce((n, s) => n + s.amount, 0);
      const ready = data.stock.reduce((n, s) => n + s.ready, 0);
      const top = workerTotals(state, range).filter((r) => r.good > 0).sort((a, b2) => b2.good - a.good)[0];
      const neck = biggestBottleneck(state);
      const disp = disputes(state.ledger).filter((e) => inRange(e.ts, b)).length;
      const open = data.orders.filter((o) => o.status !== 'delivered').length;
      const out = [];
      if (hi) {
        out.push(pr.entries ? `${R(range)} ${pieces(pr.good)} तैयार हुए, ${N(pr.rejected)} ख़राब। ${N(state.workers.length)} में से ${N(pr.workers)} कारीगरों ने काम किया।` : `${R(range)} अभी तक कोई काम दर्ज नहीं हुआ।`);
        if (top) out.push(`सबसे ज़्यादा काम ${L(top.worker)} ने किया, ${pieces(top.good)}।`);
        out.push(salesQty ? `${R(range)} ${pieces(salesQty)} बिके, ${money(revenue)} की सेल।` : `${R(range)} कोई सेल दर्ज नहीं।`);
        out.push(`तैयार स्टॉक ${pieces(ready)}।`);
        if (data.orders.length) out.push(`${N(open)} ऑर्डर अभी बाकी हैं।`);
        const late = data.orders.filter((o) => o.overdue).length;
        const behind = data.orders.filter((o) => o.behind).length;
        if (late) out.push(`${N(late)} ऑर्डर की तारीख़ निकल गई है।`);
        if (behind) out.push(`${N(behind)} ऑर्डर इस रफ़्तार से समय पर नहीं बनेंगे।`);
        if (neck) out.push(`सबसे ज़्यादा माल ${L(neck.neck.stage)} पर रुका है, ${pieces(neck.neck.waiting)} (${L(neck.product)})।`);
        if (disp) out.push(`ध्यान दें: ${N(disp)} हैंडओवर में माल कम मिला।`);
      } else {
        out.push(pr.entries ? `${cap(R(range))}, ${pieces(pr.good)} were made and ${N(pr.rejected)} rejected. ${N(pr.workers)} of ${N(state.workers.length)} workers reported work.` : `No work has been recorded ${R(range)} yet.`);
        if (top) out.push(`${L(top.worker)} did the most, ${pieces(top.good)}.`);
        out.push(salesQty ? `${pieces(salesQty)} sold ${R(range)}, worth ${money(revenue)}.` : `No sales recorded ${R(range)}.`);
        out.push(`Ready stock is ${pieces(ready)}.`);
        if (data.orders.length) out.push(`${N(open)} order${open === 1 ? ' is' : 's are'} still open.`);
        const late = data.orders.filter((o) => o.overdue).length;
        const behind = data.orders.filter((o) => o.behind).length;
        if (late) out.push(`${N(late)} order${late === 1 ? ' is' : 's are'} past the due date.`);
        if (behind) out.push(`${N(behind)} order${behind === 1 ? ' is' : 's are'} behind and won't be ready in time at this pace.`);
        if (neck) out.push(`The biggest pile-up is at ${L(neck.neck.stage)}, ${pieces(neck.neck.waiting)} (${L(neck.product)}).`);
        if (disp) out.push(`Note: ${N(disp)} handover${disp === 1 ? '' : 's'} came up short.`);
      }
      return out.join(' ');
    }

    case 'production': {
      const range = rangeFor(P, 'today');
      const pr = production(state, range);
      if (!pr.entries) return hi ? `${R(range)} अभी तक कोई काम दर्ज नहीं हुआ।` : `No work recorded ${R(range)} yet.`;
      return hi
        ? `${R(range)} ${pieces(pr.good)} तैयार हुए और ${N(pr.rejected)} ख़राब निकले। ${N(pr.workers)} कारीगरों ने ${N(pr.entries)} एंट्री कीं।`
        : `${cap(R(range))}, ${pieces(pr.good)} were made and ${N(pr.rejected)} rejected, in ${N(pr.entries)} entries by ${N(pr.workers)} workers.`;
    }

    case 'stage': {
      const matches = c.product ? c.stageMatches.filter((m) => m.product.id === c.product.id) : c.stageMatches;
      const list = matches.length ? matches : c.stageMatches;
      const parts = list.map(({ product, stage }) => {
        const row = stageBalances(state.ledger, product).find((r) => r.stage.id === stage.id);
        return { product, stage, waiting: row.available, awaiting: row.awaiting, good: row.good, rejected: row.rejected };
      });
      const lines = parts.map((x) =>
        hi
          ? !x.waiting && !x.awaiting
            ? `${L(x.stage)} (${L(x.product)}) में अभी कुछ बाकी नहीं है। अब तक ${pieces(x.good)} पूरे हुए।`
            : `${L(x.stage)} (${L(x.product)}) में ${pieces(x.waiting)} काम के लिए बाकी हैं${x.awaiting ? `, और ${pieces(x.awaiting)} हैंडओवर में आने बाकी हैं` : ''}। अब तक ${pieces(x.good)} पूरे हुए।`
          : !x.waiting && !x.awaiting
            ? `Nothing is pending at ${L(x.stage)} (${L(x.product)}). ${pieces(x.good)} done so far.`
            : `${L(x.stage)} (${L(x.product)}) has ${pieces(x.waiting)} waiting to be worked${x.awaiting ? `, plus ${pieces(x.awaiting)} sent but not yet received` : ''}. ${pieces(x.good)} done so far.`,
      );
      return lines.join(' ');
    }

    case 'bottleneck': {
      const necks = state.products
        .filter((p) => p.stages?.length)
        .map((p) => ({ p, neck: bottleneckOf(state.ledger, p) }))
        .filter((x) => x.neck)
        .sort((a, b) => b.neck.waiting - a.neck.waiting);
      const stuck = stuckLots(state, new Date(), { lang });
      const stuckText = stuck
        .slice(0, 3)
        .map((l) => (hi ? `${l.product} के ${N(l.waiting)} पीस ${l.stage} पर ${N(l.days)} दिन से अटके हैं।` : `${N(l.waiting)} pieces of ${l.product} have been stuck at ${l.stage} for ${N(l.days)} days.`))
        .join(' ');
      if (!necks.length) return stuckText || (hi ? 'कहीं भी माल अटका नहीं है, सब ठीक चल रहा है।' : 'Nothing is stuck right now. Work is flowing.');
      return (stuckText ? `${stuckText} ` : '') + necks
        .map(({ p, neck }) => (hi ? `${L(p)} में सबसे ज़्यादा माल ${L(neck.stage)} पर रुका है, ${pieces(neck.waiting)}।` : `${L(p)}: most work is waiting at ${L(neck.stage)}, ${pieces(neck.waiting)}.`))
        .join(' ');
    }

    case 'order': {
      const o = c.orderNo != null ? data.findOrder(c.orderNo) : c.product ? data.orders.find((x) => x.productId === c.product.id) : null;
      const askedDelivered = has(P, W.delivered);
      const askedYesNo = askedDelivered || has(P, W.complete);
      if (o) {
        const p = state.products.find((x) => x.id === o.productId);
        const who = o.customer ? (hi ? `, ${o.customer},` : ` for ${o.customer}`) : '';
        const head = hi ? `ऑर्डर ${o.number}${who}` : `Order ${o.number}${who}`;
        const neck = o.bottleneck ? (hi ? ` ज़्यादातर माल ${L(o.bottleneck.stage)} पर है (${pieces(o.bottleneck.waiting)})।` : ` Most of it is at ${L(o.bottleneck.stage)} (${pieces(o.bottleneck.waiting)}).`) : '';
        const pace = o.overdue
          ? hi ? ' तारीख़ निकल चुकी है।' : ' It is past the due date.'
          : o.behind
            ? o.behindDays
              ? hi ? ` इस रफ़्तार से ${N(o.behindDays)} दिन पीछे है।` : ` At this pace it is ${N(o.behindDays)} day${o.behindDays === 1 ? '' : 's'} behind.`
              : hi ? ' पिछले हफ़्ते कोई पीस तैयार नहीं हुआ, समय पर बनना मुश्किल है।' : ' Nothing was finished last week, so it may not be ready in time.'
            : '';
        const due = (o.due ? (hi ? ` डिलीवरी की तारीख़ ${o.due} है।` : ` It is due on ${o.due}.`) : '') + (o.status === 'in-production' ? pace : '');
        if (o.status === 'delivered')
          return hi ? `हाँ, ${head} डिलीवर हो चुका है। ${pieces(o.delivered || o.qty)} भेजे गए।` : `Yes, ${head} has been delivered. ${pieces(o.delivered || o.qty)} sent.`;
        if (o.status === 'complete')
          return hi
            ? `${askedDelivered ? 'अभी डिलीवर नहीं हुआ, लेकिन ' : askedYesNo ? 'हाँ, ' : ''}${head} पूरा तैयार है। ${pieces(o.qty)} में से ${pieces(o.finished)} बन गए${o.delivered ? `, ${pieces(o.delivered)} भेजे जा चुके हैं` : ''}।${due}`
            : `${askedDelivered ? 'Not delivered yet, but ' : askedYesNo ? 'Yes, ' : ''}${head} is complete. ${N(o.finished)} of ${pieces(o.qty)} made${o.delivered ? `, ${N(o.delivered)} already sent` : ''}.${due}`;
        return hi
          ? `${askedYesNo ? 'नहीं, ' : ''}${head} अभी ${askedDelivered ? 'डिलीवर नहीं हुआ, ' : ''}बन रहा है। ${pieces(o.qty)} में से ${pieces(o.finished)} पूरे, यानी ${o.pct ?? pct(o.finished, o.qty)} प्रतिशत।${neck}${due}`
          : `${askedYesNo ? 'No, ' : ''}${head} is ${askedDelivered ? 'not delivered yet; it is ' : ''}still in production. ${N(o.finished)} of ${pieces(o.qty)} done, ${o.pct ?? pct(o.finished, o.qty)} percent.${neck}${due}`;
      }
      // No order record: answer for the design with that code, if there is one.
      if (c.product) return productAnswer(c.product, state, lang, data, askedDelivered);
      const codes = state.products.map((p) => p.code).filter(Boolean);
      const known = data.orders.map((x) => x.number).filter(Boolean);
      const listed = (known.length ? known : codes).slice(0, 6).join(', ');
      return hi
        ? `ऑर्डर ${c.orderNo} नहीं मिला। ${known.length ? 'दर्ज ऑर्डर' : 'डिज़ाइन नंबर'}: ${listed}।`
        : `I couldn't find order ${c.orderNo}. ${known.length ? 'Orders on file' : 'Design numbers'}: ${listed}.`;
    }

    case 'orders': {
      if (!data.orders.length) {
        const lines = state.products
          .filter((p) => p.stages?.length)
          .map((p) => {
            const f = finishedCount(state.ledger, p);
            return hi ? `${design(p)}: ${p.targetQty} में से ${N(f)} पूरे` : `${design(p)}: ${N(f)} of ${N(p.targetQty)} done`;
          });
        return hi ? `अभी कोई ऑर्डर दर्ज नहीं है। डिज़ाइन की प्रगति: ${lines.join('; ')}।` : `No orders are on file yet. Design progress: ${lines.join('; ')}.`;
      }
      const by = (s) => data.orders.filter((o) => o.status === s);
      const [prod, done, deliv] = [by('in-production'), by('complete'), by('delivered')];
      const nums = (l) => l.map((o) => o.number).slice(0, 5).join(', ');
      return hi
        ? `कुल ${N(data.orders.length)} ऑर्डर: ${N(prod.length)} बन रहे हैं${prod.length ? ` (${nums(prod)})` : ''}, ${N(done.length)} तैयार हैं${done.length ? ` (${nums(done)})` : ''}, ${N(deliv.length)} डिलीवर हो चुके।`
        : `${N(data.orders.length)} orders: ${N(prod.length)} in production${prod.length ? ` (${nums(prod)})` : ''}, ${N(done.length)} complete${done.length ? ` (${nums(done)})` : ''}, ${N(deliv.length)} delivered.`;
    }

    case 'product':
      return productAnswer(c.product, state, lang, data, has(P, W.delivered));

    case 'stock': {
      // "saree ka stock" → just that design's row (same numbers as the dashboard's table).
      const one = c.product ? data.stock.find((r) => r.product?.id === c.product.id) : null;
      if (one) {
        const sizes = (one.bySize ?? []).map((b) => `${b.label || (hi ? 'बिना साइज़' : 'no size')} ${N(b.ready)}`).join(', ');
        const worth = one.ready * one.price ? (hi ? `, क़ीमत लगभग ${money(one.ready * one.price)}` : `, worth about ${money(one.ready * one.price)}`) : '';
        return hi
          ? `${L(one.product)} का तैयार स्टॉक ${pieces(one.ready)} है${worth}${sizes ? ` (${sizes})` : ''}।`
          : `${L(one.product)} ready stock is ${pieces(one.ready)}${worth}${sizes ? ` (${sizes})` : ''}.`;
      }
      const rows = data.stock.filter((r) => r.product);
      const total = rows.reduce((n, r) => n + r.ready, 0);
      const value = rows.reduce((n, r) => n + r.ready * r.price, 0);
      const parts = rows.map((r) => (hi ? `${L(r.product)} ${pieces(r.ready)}` : `${L(r.product)} ${pieces(r.ready)}`));
      const worth = value ? (hi ? `, क़ीमत लगभग ${money(value)}` : `, worth about ${money(value)}`) : '';
      return hi ? `तैयार स्टॉक कुल ${pieces(total)} है${worth}: ${parts.join(', ')}।` : `Ready stock is ${pieces(total)}${worth}: ${parts.join(', ')}.`;
    }

    case 'sales': {
      const range = rangeFor(P, 'today');
      const b = bounds(range);
      const rows = data.sales.filter((s) => inRange(s.ts, b));
      if (!rows.length) return hi ? `${R(range)} कोई सेल दर्ज नहीं हुई।` : `No sales recorded ${R(range)}.`;
      const qty = rows.reduce((n, s) => n + s.qty, 0);
      const amount = rows.reduce((n, s) => n + s.amount, 0);
      const byProduct = new Map();
      for (const s of rows) byProduct.set(s.productId, (byProduct.get(s.productId) ?? 0) + s.qty);
      const parts = [...byProduct].map(([pid, q]) => `${L(state.products.find((p) => p.id === pid)) || '?'} ${pieces(q)}`);
      return hi
        ? `${R(range)} ${pieces(qty)} बिके, कुल ${money(amount)} की सेल (${N(rows.length)} बिल): ${parts.join(', ')}।`
        : `${cap(R(range))}, ${pieces(qty)} sold for ${money(amount)} in ${N(rows.length)} sale${rows.length === 1 ? '' : 's'}: ${parts.join(', ')}.`;
    }

    case 'purchase': {
      const range = rangeFor(P, 'all');
      const b = bounds(range);
      const rows = data.purchases.filter((r) => range === 'all' || inRange(r.ts, b));
      if (!rows.length) return hi ? `${R(range)} कोई ख़रीद दर्ज नहीं है।` : `No purchases recorded ${R(range)}.`;
      const amount = rows.reduce((n, r) => n + r.amount, 0);
      const items = new Map();
      for (const r of rows) {
        const parts2 = String(r.item || '?').split(' / ');
        const label = (hi ? parts2[0] : parts2[1] ?? parts2[0]).trim();
        items.set(label, (items.get(label) ?? 0) + r.qty);
      }
      const parts = [...items].slice(0, 5).map(([item, q]) => `${item} ${N(q)}`);
      return hi
        ? `${R(range)} ${N(rows.length)} ख़रीद, कुल ${money(amount)}: ${parts.join(', ')}।`
        : `${cap(R(range))}, ${N(rows.length)} purchase${rows.length === 1 ? '' : 's'} worth ${money(amount)}: ${parts.join(', ')}.`;
    }

    case 'topWorker':
    case 'leastWorker': {
      let range = rangeFor(P, 'today');
      let rows = workerTotals(state, range).filter((r) => r.good > 0);
      let note = '';
      if (!rows.length && range === 'today') {
        range = 'week';
        rows = workerTotals(state, range).filter((r) => r.good > 0);
        note = hi ? 'आज अभी कोई काम दर्ज नहीं हुआ। ' : 'No work recorded today yet. ';
      }
      if (!rows.length) return hi ? `${R(range)} कोई काम दर्ज नहीं हुआ।` : `No work recorded ${R(range)}.`;
      rows.sort((a, b) => b.good - a.good);
      const pick = c.intent === 'leastWorker' ? rows[rows.length - 1] : rows[0];
      const second = c.intent === 'topWorker' ? rows[1] : null;
      return hi
        ? `${note}${R(range)} सबसे ${c.intent === 'leastWorker' ? 'कम' : 'ज़्यादा'} काम ${L(pick.worker)} (#${pick.worker.id}) ने किया, ${pieces(pick.good)}।${second ? ` उसके बाद ${L(second.worker)}, ${pieces(second.good)}।` : ''}`
        : `${note}${L(pick.worker)} (#${pick.worker.id}) did the ${c.intent === 'leastWorker' ? 'least' : 'most'} ${R(range)}, ${pieces(pick.good)}.${second ? ` Next is ${L(second.worker)} with ${pieces(second.good)}.` : ''}`;
    }

    case 'worker':
    case 'workerWages': {
      const range = rangeFor(P, c.intent === 'workerWages' ? 'week' : 'today');
      const r = workerTotals(state, range).find((x) => x.worker.id === c.worker.id);
      const name = `${L(c.worker)} (#${c.worker.id})`;
      if (!r || !r.reports) {
        const wk = range === 'today' ? workerTotals(state, 'week').find((x) => x.worker.id === c.worker.id) : null;
        const extra = wk?.reports
          ? hi ? ` इस हफ़्ते ${pieces(wk.good)} बनाए, मज़दूरी ${money(wk.wages)}।` : ` This week: ${pieces(wk.good)}, wages ${money(wk.wages)}.`
          : '';
        return (hi ? `${R(range)} ${name} की कोई एंट्री नहीं है।` : `${name} has no entries ${R(range)}.`) + extra;
      }
      return hi
        ? `${R(range)} ${name} ने ${pieces(r.good)} सही बनाए, ${N(r.rejected)} ख़राब। मज़दूरी ${money(r.wages)} बनती है।`
        : `${cap(R(range))}, ${name} made ${pieces(r.good)} good and ${N(r.rejected)} rejected. Wages come to ${money(r.wages)}.`;
    }

    case 'wages': {
      const range = rangeFor(P, 'week');
      const rows = workerTotals(state, range).filter((r) => r.wages > 0).sort((a, b) => b.wages - a.wages);
      if (!rows.length) return hi ? `${R(range)} कोई मज़दूरी नहीं बनती।` : `No wages are due ${R(range)}.`;
      const total = rows.reduce((n, r) => n + r.wages, 0);
      const parts = rows.slice(0, 4).map((r) => `${L(r.worker)} ${money(r.wages)}`);
      return hi
        ? `${R(range)} की कुल मज़दूरी ${money(total)} बनती है, ${N(rows.length)} कारीगरों की। सबसे ज़्यादा: ${parts.join(', ')}।`
        : `Wages ${R(range)} come to ${money(total)} across ${N(rows.length)} workers. Highest: ${parts.join(', ')}.`;
    }

    case 'rejects': {
      const range = rangeFor(P, 'today');
      const b = bounds(range);
      const ev = workEvents(state.ledger).filter((e) => inRange(e.ts, b) && num(e.rejected) > 0);
      const total = ev.reduce((n, e) => n + num(e.rejected), 0);
      if (!total) return hi ? `${R(range)} कोई पीस ख़राब नहीं हुआ।` : `No pieces were rejected ${R(range)}.`;
      const reasons = new Map();
      for (const e of ev) {
        const known = REJECT_REASONS.find((r) => r.hi === e.reason || r.en === e.reason);
        const label = (known ? known[lang] : e.reason) || '?';
        reasons.set(label, (reasons.get(label) ?? 0) + num(e.rejected));
      }
      const top = [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, n]) => `${r} ${N(n)}`);
      const q = qualityReport(state, { from: b[0], to: b[1], lang });
      const P1 = (v) => String(Math.round(v * 10) / 10);
      const worst = q.byStage.find((x) => x.rejected > 0);
      const share = ` (${P1(q.pct)}%)`;
      const where = worst ? (hi ? ` सबसे ज़्यादा ${worst.stage} पर, ${P1(worst.pct)}%।` : ` Highest at ${worst.stage}, ${P1(worst.pct)}%.`) : '';
      return hi
        ? `${R(range)} ${pieces(total)} ख़राब हुए${share}। वजह: ${top.join(', ')}।${where}`
        : `${cap(R(range))}, ${pieces(total)} were rejected${share}. Reasons: ${top.join(', ')}.${where}`;
    }

    case 'disputes': {
      const list = disputes(state.ledger);
      if (!list.length) return hi ? 'कोई गड़बड़ नहीं, हर हैंडओवर पूरा मिला।' : 'No disputes. Every handover was received in full.';
      const total = list.reduce((n, e) => n + num(e.shortfall), 0);
      const last = list[list.length - 1];
      return hi
        ? `${N(list.length)} हैंडओवर में माल कम मिला, कुल ${pieces(total)} गायब। आख़िरी: ${L(last.stageName)} पर ${L(last.workerName)} को ${N(last.shortfall)} कम मिले।`
        : `${N(list.length)} handover${list.length === 1 ? '' : 's'} came up short, ${pieces(total)} missing in all. Latest: ${L(last.workerName)} at ${L(last.stageName)} got ${N(last.shortfall)} fewer.`;
    }

    case 'active': {
      const range = rangeFor(P, 'today');
      const rows = workerTotals(state, range).filter((r) => r.reports > 0);
      if (!rows.length) return hi ? `${R(range)} अभी तक किसी कारीगर ने एंट्री नहीं की।` : `No worker has reported ${R(range)} yet.`;
      const names = rows.map((r) => L(r.worker)).join(', ');
      return hi
        ? `${R(range)} ${N(state.workers.length)} में से ${N(rows.length)} कारीगरों ने काम किया: ${names}।`
        : `${cap(R(range))}, ${N(rows.length)} of ${N(state.workers.length)} workers reported work: ${names}.`;
    }

    default:
      return hi
        ? `माफ़ कीजिए, यह मैं समझ नहीं पाया। आप ऐसे पूछ सकते हैं: ${SUGGEST.hi.slice(0, 4).join(', ')}।`
        : `Sorry, I didn't understand that. Try asking: ${SUGGEST.en.slice(0, 4).join(', ')}.`;
  }
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function productAnswer(p, state, lang, data, askedDelivered) {
  const hi = lang === 'hi';
  const L = (x) => nameOf(x, lang);
  const st = data.stock.find((r) => r.product?.id === p.id) ?? { sold: 0, ready: finishedCount(state.ledger, p) };
  const finished = finishedCount(state.ledger, p) + num(st.opening);
  const neck = bottleneckOf(state.ledger, p);
  const name = hi ? `${L(p)} (डिज़ाइन ${p.code})` : `${L(p)} (design ${p.code})`;
  const done = p.targetQty && finished >= p.targetQty;
  const lead = hi ? (done ? 'हाँ, ' : 'अभी नहीं, ') : done ? 'Yes, ' : 'Not yet. ';
  const base = hi
    ? `${lead}${name}: ${N(p.targetQty)} में से ${N(finished)} पूरे (${pct(finished, p.targetQty)} प्रतिशत)।`
    : `${lead}${name}: ${N(finished)} of ${N(p.targetQty)} finished (${pct(finished, p.targetQty)} percent).`;
  const sold = hi ? ` ${N(st.sold)} ${askedDelivered ? 'भेजे/बिक चुके' : 'बिक चुके'}, ${N(st.ready)} तैयार स्टॉक में।` : ` ${N(st.sold)} ${askedDelivered ? 'sent or sold' : 'sold'}, ${N(st.ready)} in ready stock.`;
  const n = neck ? (hi ? ` सबसे ज़्यादा माल ${L(neck.stage)} पर है (${N(neck.waiting)} पीस)।` : ` Most work is waiting at ${L(neck.stage)} (${N(neck.waiting)} pieces).`) : '';
  return base + sold + n;
}

/** Make the text pleasant for text-to-speech (₹ → rupees, drop brackets/#). */
export function toSpeech(text, lang) {
  return String(text)
    .replace(/₹\s?([\d,]+)/g, (_, v) => (lang === 'hi' ? `${v} रुपये` : `${v} rupees`))
    .replace(/#(\d+)/g, lang === 'hi' ? 'नंबर $1' : 'number $1')
    .replace(/\s*\(([^()]*)\)/g, ', $1,')
    .replace(/,\s*([,.:;।?!])/g, '$1')
    .replace(/\s+,/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The one entry point. opts: { lang (app language), biz (optional business module) }. */
export function answerOwner(question, state, { lang: appLang = 'hi', biz = null } = {}) {
  const lang = detectLang(question, appLang);
  const c = classify(question, state);
  let text;
  try {
    text = answerFor(c, state, lang, makeData(state, biz, lang));
  } catch {
    text = lang === 'hi' ? 'माफ़ कीजिए, अभी यह जानकारी नहीं निकाल पाया। फिर से पूछिए।' : "Sorry, I couldn't work that out right now. Please ask again.";
  }
  return { intent: c.intent, lang, text, speech: toSpeech(text, lang), end: c.intent === 'bye' };
}
