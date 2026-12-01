// Turns a spoken sentence into a structured entry.
// Grammar (any order, any subset): worker · design/order · stage · good count · rejects + reason
//   "0042, बुनाई, डिज़ाइन 7, 100 पीस, 3 ख़राब टूटी तार"
//   "रंगाई, 100 मिले"                      → receive (handover confirmation)
//   "पिछली एंट्री रद्द करो, गिनती ग़लत थी"   → reversal
import { findNumbers, normalizeDevanagari } from './numbers.js';

const set = (words) => new Set(words.map((w) => normalizeDevanagari(w.toLowerCase())));

const ID_WORDS = set(['id', 'आईडी', 'नंबर', 'नम्बर', 'नं', 'number', 'no', 'num', 'worker', 'कारीगर', 'token', 'टोकन']);
const DESIGN_WORDS = set(['डिज़ाइन', 'डिजाइन', 'डिज़ाईन', 'design', 'dizain', 'ऑर्डर', 'आर्डर', 'order', 'लॉट', 'lot']);
const PIECE_WORDS = set(['piece', 'pieces', 'peace', 'pcs', 'pc', 'pis', 'पीस', 'पिस', 'पीसेस', 'नग']);
// Words that mark a count as GOOD pieces completed at this stage ("100 पीस निकल गए", "100 done").
const GOOD_WORDS = set([
  'सही', 'अच्छे', 'ठीक', 'पास', 'निकल', 'निकले', 'निकली', 'निकाले', 'बन', 'बने', 'बनी', 'तैयार', 'पूरे', 'पूरा',
  'good', 'ok', 'sahi', 'pass', 'done', 'complete', 'completed', 'ready', 'finished', 'nikal', 'nikle', 'ban', 'bane', 'taiyar', 'pure',
]);
// "हो गए" / "ho gaye" — and "नहीं गए", a common mis-hearing of "निकल गए".
const HELPER_VERBS = set(['हो', 'ho', 'नहीं', 'nahi']);
const GONE = set(['गए', 'गये', 'गई', 'गयी', 'gaye', 'gae', 'gai']);
// Little words that are never part of a reject reason.
const FILLER = set([
  'out', 'हो', 'गए', 'गये', 'गई', 'है', 'हैं', 'था', 'थे', 'थी', 'वाले', 'के', 'की', 'का', 'से', 'में', 'और', 'भी', 'वजह', 'कारण',
  'ho', 'gaye', 'hai', 'hain', 'the', 'se', 'ki', 'ke', 'ka', 'aur', 'because', 'of', 'due', 'to', 'reason', 'and', 'with',
]);
const REJECT_WORDS = set(['ख़राब', 'खराब', 'खराबी', 'रिजेक्ट', 'रिजेक्टेड', 'बेकार', 'reject', 'rejected', 'rejects', 'kharab', 'kharaab', 'damage', 'damaged', 'defect', 'defective', 'faulty']);
const RECEIVE_WORDS = set(['मिले', 'मिला', 'मिली', 'मिल', 'प्राप्त', 'रिसीव', 'आए', 'आये', 'mile', 'mila', 'mili', 'mil', 'received', 'receive', 'got', 'aaye', 'aaye', 'aye']);
const REVERSE_WORDS = set(['रद्द', 'कैंसल', 'कैन्सल', 'cancel', 'undo', 'मिटाओ', 'हटाओ', 'radd']);
const YES_WORDS = set([
  'हाँ', 'हां', 'हा', 'जी', 'हांजी', 'ठीक', 'सही', 'बिल्कुल', 'बिलकुल', 'यस', 'ओके', 'सेव', 'करो',
  'yes', 'yeah', 'yep', 'haan', 'han', 'ha', 'haa', 'ok', 'okay', 'theek', 'thik', 'confirm', 'save',
  'correct', 'right', 'sure', 'perfect', 'bilkul', 'sahi',
]);
const NO_WORDS = set([
  'नहीं', 'नही', 'ना', 'मत', 'दोबारा', 'गलत', 'ग़लत', 'फिर', 'रुको', 'रुकिए', 'नो',
  'no', 'nahi', 'nahin', 'nope', 'wrong', 'again', 'redo', 'cancel', 'incorrect', 'stop', 'ruko', 'galat', 'mat',
]);
// "नहीं नहीं 80", "100 मतलब 90", "sorry 90", "I mean 110": the next number replaces the one before.
const CORRECTION_SINGLE = set(['नहीं', 'नही', 'nahi', 'nahin', 'मतलब', 'matlab', 'sorry', 'सॉरी', 'actually', 'एक्चुअली', 'balki', 'बल्कि']);
const CORRECTION_PHRASES = [['no', 'no'], ['i', 'mean'], ['आई', 'मीन']];
// "कर दो", "लिख दो", "save kar do": here दो/do is a verb, not the number 2.
const VERB_STEMS = set(['कर', 'लिख', 'दे', 'बता', 'सेव', 'डाल', 'भेज', 'kar', 'likh', 'de', 'bata', 'save', 'daal', 'bhej']);
const VERB_DO = set(['दो', 'do']);
// Words around a "cancel" that are not the reason for it.
const REVERSE_NOISE = set([
  'पिछली', 'पिछला', 'आखिरी', 'आख़िरी', 'लास्ट', 'वाली', 'वाला', 'एंट्री', 'मेरी', 'मेरा', 'यह', 'ये', 'वो', 'इसे', 'उसे',
  'करो', 'कर', 'दो', 'दीजिए', 'दीजिये', 'करना', 'करें', 'कीजिए', 'प्लीज', 'क्योंकि', 'गया', 'गयी', 'गई', 'थी', 'था',
  'last', 'previous', 'my', 'the', 'this', 'that', 'it', 'entry', 'karo', 'kar', 'do', 'please', 'kyunki', 'kyuki',
  'pichli', 'pichhli', 'wali', 'gayi', 'gaya', 'thi', 'tha', 'was', 'is',
]);
// Typical recogniser spellings of stage words (both sides of a match go through this).
const ALIASES = {
  'वीविंग': 'weaving', 'विविंग': 'weaving', 'वीव': 'weave', 'डाईंग': 'dyeing', 'प्रेसिंग': 'pressing', 'आयरनिंग': 'ironing',
  'आयरन': 'iron', 'एम्ब्रॉयडरी': 'embroidery', 'एंब्रॉयडरी': 'embroidery', 'एम्ब्रायडरी': 'embroidery', 'हैंड वर्क': 'हैंडवर्क',
  'क्वालिटी चेक': 'qc', 'q c': 'qc', 'weeving': 'weaving', 'weving': 'weaving', 'bunayi': 'bunai', 'bunaayi': 'bunai',
  'rangayi': 'rangai', 'rangaayi': 'rangai', 'kadhayi': 'kadhai', 'kadai': 'kadhai', 'kadaai': 'kadhai', 'karhai': 'kadhai',
  'silayi': 'silai', 'silaai': 'silai', 'katayi': 'katai', 'kataai': 'katai', 'paking': 'packing', 'pakking': 'packing',
  'quality check': 'qc', 'embroidry': 'embroidery', 'पाकिंग': 'packing', 'पेकिंग': 'packing', 'कटिंग': 'cutting', 'स्टिचिंग': 'stitching',
};

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** Lowercase, unify scripts/spellings, strip punctuation, split digits from words. */
export function normalizeText(text) {
  let s = normalizeDevanagari(String(text ?? '').toLowerCase());
  s = s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
  s = s.replace(/(\d),(?=\d{2,3}\b)/g, '$1'); // 1,000 → 1000
  s = s.replace(/आई\s*डी/g, 'आईडी').replace(/\bi\.?\s?d\b\.?/g, 'id').replace(/क्यू\s*सी/g, 'क्यूसी');
  s = s.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ');
  s = s.replace(/([\p{L}\p{M}]+?)(पीस)(?=\s|$)/gu, '$1 $2'); // Whisper glues the count on: "असीपीस" → "असी पीस"
  s = s.replace(/(\d)(\D)/g, '$1 $2').replace(/(\D)(\d)/g, '$1 $2');
  s = ` ${s.replace(/\s+/g, ' ').trim()} `;
  for (const [from, to] of ALIAS_LIST) s = s.split(` ${from} `).join(` ${to} `);
  return s.trim();
}

const ALIAS_LIST = Object.entries(ALIASES).map(([a, b]) => [normalizeDevanagari(a), normalizeDevanagari(b)]);

/**
 * A looser spelling key for fuzzy matches: short/long vowels, aspirates and doubled letters
 * are what speech recognisers mix up most ("बुनाइ"/"बुनाई", "geetha"/"gita", "bunaai"/"bunai").
 */
export function looseKey(s) {
  return String(s)
    .replace(/ी/g, 'ि').replace(/ू/g, 'ु').replace(/ै/g, 'े').replace(/ौ/g, 'ो')
    .replace(/ई/g, 'इ').replace(/ऊ/g, 'उ').replace(/ऐ/g, 'ए').replace(/ढ/g, 'ड').replace(/ण/g, 'न')
    .replace(/ee/g, 'i').replace(/oo/g, 'u')
    .replace(/([kgcjtdpb])h/g, '$1').replace(/w/g, 'v').replace(/z/g, 'j')
    .replace(/([a-z])\1+/g, '$1');
}

/** Edit distance ≤ 1 (one letter added, dropped or changed). */
function oneEditApart(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function containsPhrase(padded, phrase) {
  const p = normalizeText(phrase);
  return Boolean(p) && padded.includes(` ${p} `);
}

const stageWords = (stage) => [stage.name?.hi, stage.name?.en, ...(stage.keywords ?? [])].filter(Boolean);

function matchStageIn(padded, tokens, stages) {
  // Longest phrase wins, so "ग्रे चेकिंग" beats a bare "चेकिंग" elsewhere.
  let best = null;
  let bestLen = 0;
  for (const stage of stages) {
    for (const w of stageWords(stage)) {
      const p = normalizeText(w);
      if (p.length > bestLen && containsPhrase(padded, w)) {
        best = stage;
        bestLen = p.length;
      }
    }
  }
  if (best) return best;
  for (const stage of stages) {
    const long = stageWords(stage).map(normalizeText).filter((k) => k.length >= 5);
    if (tokens.some((t) => long.some((k) => t.startsWith(k)))) return stage;
  }
  // Same again on loose spellings ("बुनाइ", "चैकिंग", "कड़ाई", "bunaai").
  const loosePadded = ` ${tokens.map(looseKey).join(' ')} `;
  for (const stage of stages) {
    for (const w of stageWords(stage)) {
      const p = looseKey(normalizeText(w));
      if (p.length > bestLen && loosePadded.includes(` ${p} `)) {
        best = stage;
        bestLen = p.length;
      }
    }
  }
  if (best) return best;
  // Last try: one letter off on a long English/Hinglish word ("finising", "stiching").
  const latin = tokens.filter((t) => /^[a-z]{6,}$/.test(t)).map(looseKey);
  if (!latin.length) return null;
  const hits = stages.filter((stage) =>
    stageWords(stage)
      .map((w) => looseKey(normalizeText(w)))
      .filter((k) => /^[a-z]{6,}$/.test(k))
      .some((k) => latin.some((t) => oneEditApart(t, k))),
  );
  return hits.length === 1 ? hits[0] : null;
}

/** Product by spoken name: unique best word-overlap wins; a tie stays undecided. */
function matchProductByName(tokens, products) {
  const tokenSet = new Set([...tokens, ...tokens.map(looseKey)]);
  let best = null;
  let bestScore = 0;
  let tie = false;
  for (const p of products) {
    const words = new Set(
      [p.name?.hi, p.name?.en, ...(p.keywords ?? [])]
        .filter(Boolean)
        .flatMap((w) => normalizeText(w).split(' '))
        .filter((w) => w.length >= 3 && !/^\d+$/.test(w))
        .flatMap((w) => [w, looseKey(w)]),
    );
    const score = [...words].filter((w) => tokenSet.has(w)).length;
    if (score > bestScore) [best, bestScore, tie] = [p, score, false];
    else if (score && score === bestScore) tie = true;
  }
  return tie ? null : best;
}

function matchWorkerName(padded, workers) {
  const names = (w) => [w.name?.hi, w.name?.en, ...(w.aliases ?? [])].filter(Boolean);
  const exact = workers.find((w) => names(w).some((n) => containsPhrase(padded, n)));
  if (exact) return exact;
  const loose = ` ${padded.trim().split(' ').map(looseKey).join(' ')} `;
  const hits = workers.filter((w) =>
    names(w).some((n) => {
      const k = looseKey(normalizeText(n));
      return k.length >= 3 && loose.includes(` ${k} `);
    }),
  );
  return hits.length === 1 ? hits[0] : null;
}

/**
 * Apply spoken corrections by rewriting the tokens: "100 पीस, नहीं नहीं 80 पीस" → "80 पीस".
 * The number after the correction word takes the place of the last number before it.
 */
function applyCorrections(tokens) {
  let toks = tokens;
  for (let guard = 0; guard < 5; guard++) {
    const spans = findNumbers(toks);
    let fixed = false;
    for (let m = 0; m < toks.length && !fixed; m++) {
      let len = 0;
      if (CORRECTION_SINGLE.has(toks[m])) {
        len = 1;
        while (CORRECTION_SINGLE.has(toks[m + len])) len++;
      } else {
        const ph = CORRECTION_PHRASES.find((p) => p.every((w, k) => normalizeDevanagari(w) === toks[m + k]));
        if (ph) len = ph.length;
      }
      if (!len) continue;
      if (REJECT_WORDS.has(toks[m - 1])) continue; // "कोई ख़राब नहीं" is a negation, not a correction
      const next = spans.find((sp) => sp.start === m + len);
      const prev = [...spans].reverse().find((sp) => sp.end <= m);
      if (!next || !prev) continue;
      toks = [
        ...toks.slice(0, prev.start),
        ...toks.slice(next.start, next.end),
        ...toks.slice(prev.end, m),
        ...toks.slice(next.end),
      ];
      fixed = true;
    }
    if (!fixed) break;
  }
  return toks;
}

/** "कर दो" / "save kar do": that दो is a verb. Drop it so it isn't read as 2. */
const dropVerbDo = (tokens) => tokens.filter((t, i) => !(VERB_DO.has(t) && VERB_STEMS.has(tokens[i - 1] ?? '')));

/**
 * Digit-by-digit IDs: "zero zero four two", "चार दो" (when asked for an ID), "00 42" → 42.
 * Merges runs of adjacent single-digit numbers.
 */
function mergeDigitRuns(spans, tokens, idContext) {
  const out = [];
  for (let i = 0; i < spans.length; i++) {
    const run = [spans[i]];
    const single = (sp) => sp.end - sp.start === 1 && (/^\d+$/.test(tokens[sp.start]) || sp.value <= 9);
    while (i + 1 < spans.length && spans[i + 1].start === run[run.length - 1].end && single(spans[i + 1]) && single(run[0])) {
      run.push(spans[++i]);
    }
    const leadingZero = /^0/.test(tokens[run[0].start]) || run[0].value === 0;
    const allDigits = run.every((sp) => sp.value <= 9 || /^\d+$/.test(tokens[sp.start]));
    const ok = run.length > 1 && allDigits && (leadingZero || idContext(run[0].start));
    if (!ok) {
      out.push(...run);
      continue;
    }
    const digits = run.map((sp) => (/^\d+$/.test(tokens[sp.start]) ? tokens[sp.start] : String(sp.value))).join('');
    out.push({ value: parseInt(digits, 10), start: run[0].start, end: run[run.length - 1].end });
  }
  return out;
}

/** 'yes' | 'no' | null — for the read-back question. "No" wins if both appear ("नहीं, सही नहीं"). */
export function parseYesNo(text) {
  const tokens = normalizeText(text).split(' ').filter(Boolean);
  if (tokens.some((t) => NO_WORDS.has(t))) return 'no';
  if (tokens.some((t) => YES_WORDS.has(t))) return 'yes';
  return null;
}

/**
 * Parse one utterance.
 * ctx: { workers, products, productId?, identityKnown?, expect? }
 *   expect: the field we just asked for — 'worker'|'product'|'stage'|'good'|'received'|'reason'|'reverseReason'
 * Returns { intent, productId, stageId, stageCandidates, workerId, unknownWorkerId,
 *           good, rejected, reason, received, unknownDesign }
 */
export function parseReport(text, { workers, products, productId = null, identityKnown = false, expect = null, expectAll = null }) {
  const raw = normalizeText(text);
  const tokens = raw ? applyCorrections(dropVerbDo(raw.split(' '))) : [];
  const clean = tokens.join(' ');
  const padded = ` ${clean} `;
  const asked = new Set(expectAll ?? (expect ? [expect] : []));
  const has = (words) => tokens.some((t) => words.has(t));
  const at = (i, words) => i >= 0 && i < tokens.length && words.has(tokens[i]);

  // Answers to a "why?" question are free text.
  if (expect === 'reason' || expect === 'reverseReason') {
    return { intent: null, reason: String(text).trim(), good: null, rejected: null, received: null, stageCandidates: [] };
  }

  const intent = has(REVERSE_WORDS) ? 'reversal' : has(RECEIVE_WORDS) || expect === 'received' ? 'receive' : null;

  // A design/order code is one token: stop number-reading right after it.
  const stopAt = new Set();
  tokens.forEach((tok, i) => {
    if (!DESIGN_WORDS.has(tok)) return;
    const codeAt = ID_WORDS.has(tokens[i + 1]) ? i + 2 : i + 1;
    stopAt.add(codeAt + 1);
  });
  const idContext = (i) => expect === 'worker' || ID_WORDS.has(tokens[i - 1] ?? '') || (ID_WORDS.has(tokens[i - 2] ?? '') && tokens[i - 1] === 'is');
  const spans = mergeDigitRuns(findNumbers(tokens, stopAt), tokens, idContext);
  const used = new Set();
  const take = (pred) => {
    const s = spans.find((x) => !used.has(x) && pred(x));
    if (s) used.add(s);
    return s ?? null;
  };

  // ---- design / order code: "डिज़ाइन 7", "ऑर्डर नंबर 7" ----
  const WALA = set(['वाला', 'वाली', 'वाले', 'wala', 'wali', 'wale']);
  const isCode = (s) => products.some((p) => String(p.code ?? '').trim() === String(s.value));
  let designSpan = take(
    (s) =>
      at(s.start - 1, DESIGN_WORDS) ||
      (at(s.start - 1, ID_WORDS) && at(s.start - 2, DESIGN_WORDS)) ||
      // "7 नंबर डिज़ाइन", "7 वाला डिज़ाइन" (but not "ID 42 design 7")
      (!at(s.start - 1, ID_WORDS) && (at(s.end, ID_WORDS) || at(s.end, WALA)) && at(s.end + 1, DESIGN_WORDS)),
  );
  // Answering "कौन सा डिज़ाइन?" with just "7" / "सात".
  if (!designSpan && asked.has('product')) {
    const codeSpans = spans.filter((x) => !used.has(x) && isCode(x));
    if (codeSpans.length && (asked.size === 1 || spans.length > 1 || !(asked.has('good') || asked.has('received')))) designSpan = take((x) => x === codeSpans[0]);
  }
  let pid = products.length === 1 ? products[0].id : null;
  let unknownDesign = null;
  if (designSpan) {
    const byCode = products.find((p) => String(p.code ?? '').trim() === String(designSpan.value));
    if (byCode) pid = byCode.id;
    else unknownDesign = designSpan.value;
  }
  if (!pid) pid = matchProductByName(tokens, products)?.id ?? null;
  if (!pid) pid = productId;

  // ---- counts ----
  // Product nouns count pieces too: "100 साड़ी", "50 कुर्ते", "100 sarees".
  const PRODUCT_WORDS = new Set(
    products
      .flatMap((p) => [p.name?.hi, p.name?.en, ...(p.keywords ?? [])])
      .filter(Boolean)
      .flatMap((w) => normalizeText(w).split(' '))
      .filter((w) => w.length >= 3 && !/^\d+$/.test(w)),
  );
  const SOFT = set(['of', 'them', 'उनमें', 'इनमें', 'में', 'से', 'hue', 'हुए', 'हुई', 'are', 'were', 'got', 'gaye', 'गए', 'गये', 'हो', 'ho']);
  // Next index after s that isn't a piece/product word or a soft filler ("3 पीस ख़राब", "5 of them rejected").
  const skipSoft = (i) => {
    while (i < tokens.length && (PIECE_WORDS.has(tokens[i]) || PRODUCT_WORDS.has(tokens[i]) || SOFT.has(tokens[i]))) i++;
    return i;
  };
  const rejectSpan = take((s) => at(s.end, REJECT_WORDS) || at(s.start - 1, REJECT_WORDS) || at(skipSoft(s.end), REJECT_WORDS));
  const receiveSpan = take((s) => at(s.end, RECEIVE_WORDS) || (at(s.end, PIECE_WORDS) && at(s.end + 1, RECEIVE_WORDS)));
  const completes = (i) => at(i, GOOD_WORDS) || (at(i, HELPER_VERBS) && at(i + 1, GONE));
  // "100 में से 3 ख़राब" / "5 rejected out of 100": the good count is the rest.
  const OUT_OF_HI = set(['में', 'mein', 'me', 'men']);
  const outOfSpan = rejectSpan
    ? take((s) => (at(s.end, OUT_OF_HI) && tokens[s.end + 1] === 'से') || (at(s.end, OUT_OF_HI) && tokens[s.end + 1] === 'se') || (tokens[s.start - 2] === 'out' && tokens[s.start - 1] === 'of'))
    : null;
  let countSpan = outOfSpan ?? take((s) => at(s.end, PIECE_WORDS) || completes(s.end) || at(s.end, PRODUCT_WORDS));
  let workerSpan = take((s) => at(s.start - 1, ID_WORDS) || (at(s.end, ID_WORDS) && !at(s.start - 1, DESIGN_WORDS)));

  const namedWorker = matchWorkerName(padded, workers);
  const workerKnown = () => Boolean(workerSpan || namedWorker || identityKnown);
  const rest = spans.filter((s) => !used.has(s));

  if (expect === 'worker' && !workerSpan && !namedWorker && rest.length) workerSpan = rest.shift();
  if ((expect === 'good' || expect === 'received') && !countSpan && !receiveSpan && rest.length) countSpan = rest.shift();

  // ---- stage (inside the product if known, else across products) ----
  let stageId = null;
  let stageCandidates = [];
  const known = products.find((p) => p.id === pid);
  if (known) stageId = matchStageIn(padded, tokens, known.stages)?.id ?? null;
  else {
    stageCandidates = products
      .map((p) => ({ productId: p.id, stageId: matchStageIn(padded, tokens, p.stages)?.id }))
      .filter((c) => c.stageId);
    if (stageCandidates.length === 1) {
      pid = stageCandidates[0].productId;
      stageId = stageCandidates[0].stageId;
      stageCandidates = [];
    }
  }
  const stageSaid = Boolean(stageId || stageCandidates.length);

  // ---- positional fallback for bare numbers ----
  if (!workerKnown() && !countSpan && !receiveSpan && rest.length >= 2) {
    workerSpan = rest.shift();
    countSpan = rest.pop();
  } else if (rest.length) {
    const s = rest[0];
    const isWorkerId = workers.some((w) => w.id === s.value);
    if (!countSpan && !receiveSpan && workerKnown()) countSpan = s;
    else if (!workerKnown() && (countSpan || receiveSpan)) workerSpan = s;
    // A known worker ID said first ("42, बुनाई") is the speaker, not a count.
    else if (!workerKnown() && isWorkerId && (!stageSaid || s.start === 0)) workerSpan = s;
    else if (!countSpan && !receiveSpan) countSpan = s;
  }

  let workerId = namedWorker?.id ?? null;
  let unknownWorkerId = null;
  if (workerSpan) {
    if (workers.some((w) => w.id === workerSpan.value)) workerId = workerSpan.value;
    else if (!namedWorker) unknownWorkerId = workerSpan.value;
  }

  // ---- reject reason: the words after "ख़राब" that aren't numbers ----
  let reason = null;
  const rejectAt = tokens.findIndex((t) => REJECT_WORDS.has(t));
  if (rejectAt >= 0) {
    // Everything after "ख़राब" except numbers, fillers and words that name a design/stage/count.
    const vocab = new Set(
      products
        .flatMap((p) => [p.name?.hi, p.name?.en, ...(p.keywords ?? []), ...p.stages.flatMap(stageWords)])
        .filter(Boolean)
        .flatMap((w) => normalizeText(w).split(' ')),
    );
    const skip = (t) =>
      FILLER.has(t) || PIECE_WORDS.has(t) || GOOD_WORDS.has(t) || GONE.has(t) || DESIGN_WORDS.has(t) || ID_WORDS.has(t) || vocab.has(t);
    const inSpan = (i) => spans.some((s) => i >= s.start && i < s.end);
    const words = tokens.slice(rejectAt + 1).filter((t, k) => !inSpan(rejectAt + 1 + k) && !skip(t));
    reason = words.join(' ').trim() || null;
    // "टूटी तार की वजह से 3 ख़राब": the reason came before the reject count.
    if (!reason && rejectSpan) {
      const before = [];
      for (let i = rejectSpan.start - 1; i >= 0 && !inSpan(i); i--) before.unshift(tokens[i]);
      reason = before.filter((t) => !skip(t) && !REJECT_WORDS.has(t)).join(' ').trim() || null;
    }
  }

  // ---- reason for a cancel: whatever is left once the cancel words are gone ----
  if (intent === 'reversal') {
    const inSpan = (i) => spans.some((s) => i >= s.start && i < s.end);
    const left = tokens.filter((t, i) => !inSpan(i) && !REVERSE_WORDS.has(t) && !REVERSE_NOISE.has(t) && !FILLER.has(t));
    reason = left.join(' ').trim() || null;
  }

  const finalIntent = intent ?? (receiveSpan ? 'receive' : countSpan || rejectSpan || stageSaid ? 'work' : null);
  const receivedValue = receiveSpan?.value ?? (finalIntent === 'receive' ? (countSpan?.value ?? null) : null);

  return {
    intent: finalIntent,
    productId: pid,
    stageId,
    stageCandidates,
    workerId,
    unknownWorkerId,
    unknownDesign,
    good:
      finalIntent === 'receive'
        ? null
        : outOfSpan && countSpan === outOfSpan
          ? Math.max(0, outOfSpan.value - rejectSpan.value)
          : (countSpan?.value ?? null),
    rejected: rejectSpan?.value ?? null,
    reason,
    received: receivedValue,
  };
}
