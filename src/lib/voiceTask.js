// Tasks for workers, given by voice — pure helpers for the browser AND the server.
//
//   Owner / supervisor: "रमेश, शर्मा ऑर्डर की 200 कुर्ते की कटाई आज करो"
//   → reads back "रमेश को काम: … सही है?" → "हाँ" → one ledger event:
//   { type: 'task', workerId: 0, assignee: 12, by: 0 | <supervisor id>, byName,
//     productId, stageId, qty, date: 'YYYY-MM-DD', orderId?, raw }
//
// workerId is always 0 (like the owner's other ledger events), so a worker's "रद्द करो" or
// today's tally never touches a task. Progress is not stored: it is the assignee's own good pieces
// at that design + stage on that day (effective work entries: corrections and held entries excluded).
// A newer task for the same worker + design + stage + day replaces the older one (a correction).
import { findNumbers } from './numbers.js';
import { normalizeText, parseYesNo } from './parse.js';
import { workEvents } from './validate.js';
import { isPending, isRejected, ownStages, roleOf, skeleton } from './workerJoin.js';

// ---------------------------------------------------------------- small helpers
const N = (w) => normalizeText(w);
const set = (list) => new Set(list.map(N).flatMap((w) => w.split(' ')).filter(Boolean));
const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayOfTs = (ts) => isoDay(new Date(ts));
const nameIn = (thing, lang) => {
  const n = thing?.name ?? thing;
  if (typeof n === 'string') return n;
  return n?.[lang] || n?.en || n?.hi || '';
};
const fmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const num = (v) => fmt.format(Math.round(Number(v) || 0));

const VERBS = set([
  'करो', 'कर', 'करना', 'करनी', 'करने', 'करें', 'करिए', 'करिये', 'कीजिए', 'कीजिये', 'करवाओ', 'करवा', 'बनाओ', 'बनाना', 'बनाने', 'निकालो', 'सौंपो', 'सौंप', 'सौंपना',
  'लगाओ', 'खत्म', 'ख़त्म', 'पूरा', 'पूरी', 'निपटाओ', 'karo', 'kar', 'karna', 'karni', 'karen', 'kijiye', 'banao', 'banana', 'nikalo', 'saunpo', 'khatam', 'pura', 'poora',
  'do', 'make', 'finish', 'complete', 'please',
]);
const TASK_WORDS = set(['टास्क', 'task', 'tasks', 'assign', 'assigned', 'ज़िम्मा', 'जिम्मा', 'ज़िम्मेदारी', 'जिम्मेदारी', 'काम दो', 'काम दे', 'काम देना', 'kaam do', 'target', 'टारगेट']);
const QUESTION = set(['कितना', 'कितने', 'कितनी', 'क्या', 'कौन', 'कौनसा', 'कहाँ', 'कहां', 'कब', 'क्यों', 'kitna', 'kitne', 'kitni', 'kya', 'kaun', 'kahan', 'kab', 'kyon', 'how', 'what', 'who', 'which', 'where', 'when', 'why', 'is', 'did', 'has']);
const PAST = set(['ने', 'ne', 'किया', 'kiya', 'हुआ', 'hua', 'हुए', 'did', 'made']);
const DESIGN = set(['डिज़ाइन', 'डिजाइन', 'design', 'dizain', 'code', 'कोड']);
const ORDER = set(['ऑर्डर', 'आर्डर', 'ओर्डर', 'order', 'ordar']);
const NUMBER = set(['नंबर', 'नम्बर', 'number', 'no', 'नं']);
const DATE = set(['तारीख़', 'तारीख', 'tarikh', 'date']);
const PIECES = set(['पीस', 'piece', 'pieces', 'pcs', 'नग', 'peace']);
const TODAY = set(['आज', 'aaj', 'aj', 'today']);
const TOMORROW = set(['कल', 'kal', 'tomorrow']);
const DAY_AFTER = set(['परसों', 'parson', 'parso']);
const DO_BEFORE = set(['काम', 'कर', 'करवा', 'दे', 'kaam', 'kam', 'kar', 'karva', 'de', 'please']);
const CANCEL = set(['रहने', 'छोड़ो', 'छोड़िए', 'cancel', 'रद्द', 'rehne', 'chhodo', 'stop', 'बस']);
// Words in a customer's name that say nothing about which customer it is.
const GENERIC = set([
  'जी', 'ji', 'भंडार', 'bhandar', 'गारमेंट्स', 'garments', 'garment', 'टेक्सटाइल्स', 'टेक्सटाइल', 'textiles', 'textile', 'स्टोर', 'store', 'एंड', 'and', 'संस',
  'sons', 'कंपनी', 'company', 'co', 'दिल्ली', 'delhi', 'साड़ी', 'saree', 'sari', 'वाले', 'wale', 'traders', 'ट्रेडर्स', 'एंटरप्राइज़', 'enterprises',
]);

/** Workers a task can go to: everyone except people still waiting for approval or turned away. */
export const assignable = (workers) => (workers ?? []).filter((w) => !isPending(w) && !isRejected(w));
/** Who may give tasks from a worker phone (the owner always may). */
export const canAssignTasks = (worker) => !isPending(worker) && !isRejected(worker) && roleOf(worker) === 'supervisor';

const workerNames = (w) => [w.name?.hi, w.name?.en, ...(w.aliases ?? [])].filter(Boolean).map(N).filter(Boolean);
const stageNames = (s) => [s.name?.hi, s.name?.en, ...(s.keywords ?? [])].filter(Boolean).map(N).filter(Boolean);
const productNames = (p) => [p.name?.hi, p.name?.en, ...(p.keywords ?? [])].filter(Boolean).map(N).filter(Boolean);
const stageIdentity = (s) => `${N(s.name?.en ?? '')}|${N(s.name?.hi ?? '')}`;

/** Every [start, end) span where the phrase's tokens appear in the token list. */
function spansOf(tokens, phrase) {
  const w = phrase.split(' ');
  const out = [];
  for (let i = 0; i + w.length <= tokens.length; i++) if (w.every((x, k) => tokens[i + k] === x)) out.push([i, i + w.length]);
  return out;
}

function findWorker(tokens, workers) {
  let best = null;
  for (const w of assignable(workers)) {
    for (const n of workerNames(w)) {
      for (const [a, b] of spansOf(tokens, n)) {
        if (!best || b - a > best.end - best.start || (b - a === best.end - best.start && a < best.start)) best = { worker: w, start: a, end: b };
      }
    }
  }
  if (best) return best;
  // Same-sounding spelling ("Ramesh" said, "रमेश" saved).
  for (let i = 0; i < tokens.length; i++) {
    const k = skeleton(tokens[i]);
    if (k.length < 3) continue;
    const w = assignable(workers).find((x) => [x.name?.hi, x.name?.en, ...(x.aliases ?? [])].some((n) => n && skeleton(n) === k));
    if (w) return { worker: w, start: i, end: i + 1 };
  }
  return null;
}

function findStages(tokens, products) {
  const hits = [];
  for (const p of products ?? []) {
    for (const s of p.stages ?? []) {
      for (const n of stageNames(s)) for (const [a, b] of spansOf(tokens, n)) hits.push({ product: p, stage: s, start: a, end: b, len: n.length });
    }
  }
  if (!hits.length) return null;
  const top = hits.reduce((a, b) => (b.len > a.len ? b : a));
  const same = hits.filter((h) => stageIdentity(h.stage) === stageIdentity(top.stage));
  const byKey = new Map(same.map((h) => [`${h.product.id}/${h.stage.id}`, h]));
  return { candidates: [...byKey.values()].map((h) => ({ productId: h.product.id, stageId: h.stage.id })), spans: same.map((h) => [h.start, h.end]) };
}

function findProduct(tokens, products) {
  let best = null;
  for (const p of products ?? []) {
    for (const n of productNames(p)) {
      for (const [a, b] of spansOf(tokens, n)) if (!best || b - a > best.end - best.start) best = { product: p, start: a, end: b };
    }
  }
  return best;
}

/** Read whatever task fields the sentence has. Each field is null when not said. */
export function parseTask(text, state, { now = new Date() } = {}) {
  const tokens = N(text).split(' ').filter(Boolean);
  const used = new Set();
  const mark = (a, b) => {
    for (let i = a; i < b; i++) used.add(i);
  };
  const products = (state.products ?? []).filter((p) => p.stages?.length);
  const out = { assignee: null, productId: null, stageId: null, stageOptions: null, qty: null, date: null, orderId: null };

  const w = findWorker(tokens, state.workers);
  if (w) {
    out.assignee = w.worker.id;
    mark(w.start, w.end);
  }
  const st = findStages(tokens, products);
  if (st) st.spans.forEach(([a, b]) => mark(a, b));
  const pr = findProduct(tokens, products);
  if (pr) mark(pr.start, pr.end);
  let productId = pr?.product.id ?? null;

  // Numbers: a design code, an order number, a date, or the piece count.
  const stopAt = new Set(tokens.map((t, i) => (DESIGN.has(t) || ORDER.has(t) || NUMBER.has(t) || PIECES.has(t) || DATE.has(t) ? i : -1)).filter((i) => i >= 0));
  let orderId = null;
  const qtys = [];
  for (const s of findNumbers(tokens, stopAt)) {
    if ([...Array(s.end - s.start).keys()].some((k) => used.has(s.start + k))) continue;
    // "काम दो" / "कर दो" / a closing "दो" is "give / do", not the number 2.
    if (s.end - s.start === 1 && ['दो', 'do'].includes(tokens[s.start]) && (s.end === tokens.length || DO_BEFORE.has(tokens[s.start - 1] ?? ''))) continue;
    const before = tokens[s.start - 1] ?? '';
    const before2 = tokens[s.start - 2] ?? '';
    const after = tokens[s.end] ?? '';
    if (DESIGN.has(before) || (NUMBER.has(before) && DESIGN.has(before2))) {
      const p = products.find((x) => String(x.code ?? '').toLowerCase() === String(s.value));
      if (p) productId = p.id;
      mark(s.start, s.end);
      continue;
    }
    if (ORDER.has(before) || (NUMBER.has(before) && ORDER.has(before2))) {
      const o = (state.orders ?? []).find((x) => String(x.number) === String(s.value));
      if (o) orderId = o.id;
      mark(s.start, s.end);
      continue;
    }
    if (DATE.has(after)) {
      if (s.value >= 1 && s.value <= 31) {
        let d = new Date(now.getFullYear(), now.getMonth(), s.value);
        if (d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) d = new Date(now.getFullYear(), now.getMonth() + 1, s.value);
        out.date = isoDay(d);
      }
      mark(s.start, s.end + 1);
      continue;
    }
    if (s.value > 0) qtys.push(s);
  }
  // The piece count: the first number, but a lone "दो / do" only when nothing else was said.
  const q = qtys.find((s) => !(s.end - s.start === 1 && ['दो', 'do'].includes(tokens[s.start]))) ?? qtys[0];
  if (q) {
    out.qty = q.value;
    mark(q.start, q.end);
  }

  // The order by its customer's name ("शर्मा ऑर्डर").
  if (!orderId) {
    const free = tokens.map((t, i) => ({ t, i })).filter(({ t, i }) => !used.has(i) && t.length >= 3 && !GENERIC.has(t) && !/^\d+$/.test(t));
    const scored = (state.orders ?? [])
      .map((o) => {
        const words = N(o.customer ?? '').split(' ').filter((x) => x.length >= 3 && !GENERIC.has(x));
        const hits = free.filter(({ t }) => words.some((x) => x === t || (skeleton(x).length >= 2 && skeleton(x) === skeleton(t))));
        return { o, hits };
      })
      .filter((x) => x.hits.length);
    if (scored.length) {
      const top = Math.max(...scored.map((x) => x.hits.length));
      let best = scored.filter((x) => x.hits.length === top);
      if (best.length > 1 && productId) best = best.filter((x) => x.o.productId === productId);
      if (best.length === 1) {
        orderId = best[0].o.id;
        best[0].hits.forEach(({ i }) => used.add(i));
      }
    }
  }
  out.orderId = orderId;
  const orderProduct = orderId ? (state.orders ?? []).find((o) => o.id === orderId)?.productId ?? null : null;

  // Which design + stage: the order's design wins, then the design said, then the worker's own line.
  if (st) {
    let c = st.candidates;
    const pick = (pid) => c.filter((x) => x.productId === pid);
    if (orderProduct && pick(orderProduct).length) c = pick(orderProduct);
    else if (productId && pick(productId).length) {
      c = pick(productId);
      if (orderProduct && orderProduct !== productId) out.orderId = null;
    } else if (c.length > 1 && out.assignee != null) {
      const mine = ownStages(w.worker, products);
      const own = mine ? c.filter((x) => mine.some((m) => m.productId === x.productId && m.stageId === x.stageId)) : [];
      if (own.length) c = own;
    }
    if (c.length === 1) {
      out.productId = c[0].productId;
      out.stageId = c[0].stageId;
    } else {
      out.stageOptions = c;
      out.productId = null;
    }
  } else out.productId = orderProduct ?? productId;

  if (out.date == null) {
    const k = tokens.findIndex((t) => TOMORROW.has(t) || DAY_AFTER.has(t) || TODAY.has(t));
    const add = k < 0 || TODAY.has(tokens[k]) ? null : DAY_AFTER.has(tokens[k]) ? 2 : 1;
    if (add) out.date = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + add));
  }
  return out;
}

/** Is this a task being given ("रमेश, 200 कटाई आज करो"), not a question about a worker? */
export function isTaskCommand(text, state) {
  const tokens = N(text).split(' ').filter(Boolean);
  if (!tokens.length || /[?？]/.test(String(text))) return false;
  const w = findWorker(tokens, state.workers);
  if (!w) return false;
  if (tokens.some((t) => QUESTION.has(t))) return false;
  const padded = ` ${tokens.join(' ')} `;
  const taskWord = [...TASK_WORDS].some((x) => padded.includes(` ${x} `)) || /(^| )काम (दो|दे|देना|दीजिए|सौंपो)( |$)/.test(tokens.join(' ')) || /(^| )kaam (do|de|dena)( |$)/.test(tokens.join(' '));
  if (taskWord) return true;
  if (tokens.some((t, i) => PAST.has(t) && i >= w.end && i <= w.end + 1)) return false; // "रमेश ने …" is a report
  const verb = tokens.some((t) => VERBS.has(t));
  const st = findStages(tokens, state.products);
  const hasNum = findNumbers(tokens).some((s) => s.value > 0);
  if (verb && (st || hasNum)) return true;
  // "Ramesh, cutting 200 today" — the name first, then the work and a count.
  return w.start === 0 && Boolean(st) && hasNum;
}

export const taskMissing = (d) => [
  ...(d.assignee == null ? ['assignee'] : []),
  ...(d.stageId == null && !d.stageOptions ? ['stage'] : []),
  ...(d.stageId == null && d.stageOptions ? ['productId'] : []),
  ...(d.qty == null ? ['qty'] : []),
];

/** Merge an answer into the draft: fills what is still empty (the asked field first). */
export function mergeTask(draft, text, state, { now = new Date(), asking = null } = {}) {
  const f = parseTask(text, state, { now });
  const next = { ...draft };
  if (next.assignee == null && f.assignee != null) next.assignee = f.assignee;
  if (next.qty == null && f.qty != null) next.qty = f.qty;
  if (next.date == null && f.date != null) next.date = f.date;
  if (!next.orderId && f.orderId) next.orderId = f.orderId;
  if (next.stageId == null) {
    if (f.stageId) {
      next.stageId = f.stageId;
      next.productId = f.productId;
      next.stageOptions = null;
    } else if (next.stageOptions) {
      // We asked "which design?": take a design said by name / code / order, among the options.
      const products = state.products ?? [];
      const toks = N(text).split(' ').filter(Boolean);
      const pr = findProduct(toks, products)?.product?.id;
      const code = findNumbers(toks).map((s) => products.find((p) => String(p.code) === String(s.value))?.id).find(Boolean);
      const orderP = f.orderId ? (state.orders ?? []).find((o) => o.id === f.orderId)?.productId : null;
      const pid = [orderP, pr, f.productId, asking === 'productId' ? code : null].find((x) => x && next.stageOptions.some((o) => o.productId === x));
      if (pid) {
        const o = next.stageOptions.find((x) => x.productId === pid);
        next.productId = o.productId;
        next.stageId = o.stageId;
        next.stageOptions = null;
      }
    } else if (f.stageOptions) next.stageOptions = f.stageOptions;
  }
  // A count said only to answer "which design?" with a code must not become the quantity.
  if (asking === 'productId' && draft.qty == null && next.qty != null && next.productId) {
    const p = (state.products ?? []).find((x) => x.id === next.productId);
    if (String(p?.code) === String(next.qty) && !/पीस|piece|pcs/i.test(text)) next.qty = null;
  }
  return next;
}

// ---------------------------------------------------------------- words
const dayWord = (date, lang, now = new Date()) => {
  if (!date) return lang === 'hi' ? 'आज' : 'today';
  const today = isoDay(now);
  const t1 = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  if (date === today) return lang === 'hi' ? 'आज' : 'today';
  if (date === t1) return lang === 'hi' ? 'कल' : 'tomorrow';
  const [y, m, d] = date.split('-').map(Number);
  const s = new Date(y, m - 1, d).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long' });
  return lang === 'hi' ? `${s} को` : `on ${s}`;
};

/** "शर्मा गारमेंट्स ऑर्डर, कॉटन कुर्ता (डिज़ाइन 3) की 200 पीस कटाई" — the task in words. */
export function taskWords(task, state, lang = 'hi', { withQty = true } = {}) {
  const hi = lang === 'hi';
  const p = (state.products ?? []).find((x) => x.id === task.productId);
  const s = p?.stages?.find((x) => x.id === task.stageId);
  const o = task.orderId ? (state.orders ?? []).find((x) => x.id === task.orderId) : null;
  const design = p ? `${nameIn(p, lang)}${p.code ? (hi ? ` (डिज़ाइन ${p.code})` : ` (design ${p.code})`) : ''}` : '';
  const stage = nameIn(s, lang) || (hi ? 'काम' : 'work');
  const order = o ? (hi ? `${o.customer || `#${o.number}`} ऑर्डर, ` : `for the ${o.customer || `#${o.number}`} order, `) : '';
  if (hi) return `${order}${design} की ${withQty ? `${num(task.qty)} पीस ` : ''}${stage}`;
  return `${stage.toLowerCase()} ${withQty ? `${num(task.qty)} pieces of ` : ''}${design}${o ? ` ${order.replace(/, $/, '')}` : ''}`;
}

const workerName = (state, id, lang) => nameIn((state.workers ?? []).find((w) => w.id === id), lang) || `#${id}`;

/** What the assistant says at each step of giving a task. */
export function taskSpeech(lang, step, { draft, state, now = new Date() } = {}) {
  const hi = lang === 'hi';
  switch (step) {
    case 'ask': {
      const q = {
        assignee: hi ? 'किसको' : 'who should do it',
        stage: hi ? 'कौन सा काम, जैसे कटाई या सिलाई' : 'which work, like cutting or stitching',
        productId: hi
          ? `कौन सा डिज़ाइन — ${(draft.stageOptions ?? []).map((o) => nameIn(state.products.find((p) => p.id === o.productId), lang)).join(' या ')}`
          : `which design — ${(draft.stageOptions ?? []).map((o) => nameIn(state.products.find((p) => p.id === o.productId), lang)).join(' or ')}`,
        qty: hi ? 'कितने पीस' : 'how many pieces',
      };
      const list = taskMissing(draft).map((k) => q[k]).join(', ');
      const who = draft.assignee != null ? workerName(state, draft.assignee, lang) : '';
      return hi ? `${who ? `${who} को ` : ''}काम देना है। ${list}?` : `A task${who ? ` for ${who}` : ''}. ${list[0].toUpperCase()}${list.slice(1)}?`;
    }
    case 'confirm':
      return hi
        ? `${workerName(state, draft.assignee, lang)} को काम: ${taskWords(draft, state, lang)}, ${dayWord(draft.date, lang, now)}। सही है?`
        : `Task for ${workerName(state, draft.assignee, lang)}: ${taskWords(draft, state, lang)}, ${dayWord(draft.date, lang, now)}. Is that right?`;
    case 'saved':
      return hi
        ? `ठीक है, ${workerName(state, draft.assignee, lang)} को काम दे दिया। उनकी स्क्रीन पर दिखेगा और सुनाई देगा।`
        : `Done. ${workerName(state, draft.assignee, lang)} will see and hear the task on their screen.`;
    case 'cancelled':
      return hi ? 'ठीक है, काम नहीं दिया।' : "Okay, I didn't give the task.";
    case 'yesno':
      return hi ? 'हाँ या नहीं बोलिए। काम दे दूँ?' : 'Please say yes or no. Shall I give the task?';
    case 'gaveUp':
      return hi ? 'काम पूरा समझ नहीं आया। फिर से बोलिए, जैसे: रमेश, 200 कुर्ते की कटाई आज करो।' : "I couldn't get the whole task. Say it again, like: Ramesh, cut 200 kurtas today.";
    default:
      return '';
  }
}

/** The ledger event for a confirmed task. by = the supervisor giving it (null/undefined = the owner). */
export function taskEvent(draft, { by = null, now = new Date(), raw = '' } = {}) {
  return {
    type: 'task',
    workerId: 0,
    assignee: draft.assignee,
    by: by?.id ?? 0,
    byName: by ? { ...(by.name ?? {}) } : null,
    productId: draft.productId,
    stageId: draft.stageId,
    qty: draft.qty,
    date: draft.date ?? isoDay(now),
    ...(draft.orderId ? { orderId: draft.orderId } : {}),
    raw: String(raw || '[task by voice]').slice(0, 500),
  };
}

/**
 * One turn of the task conversation. flow = null (not started) or what the last turn returned.
 * Returns null (not about a task) | { say, flow } (asking / confirming) | { say, save: event }.
 */
export function taskTurn(flow, text, state, { lang = 'hi', now = new Date(), by = null } = {}) {
  let cur = flow;
  if (!cur) {
    if (!isTaskCommand(text, state)) return null;
    cur = { draft: parseTask(text, state, { now }), tries: 0, raw: String(text) };
  } else if (cur.confirming) {
    const yn = parseYesNo(text);
    if (yn === 'yes') {
      const draft = { ...cur.draft, date: cur.draft.date ?? isoDay(now) };
      return { say: taskSpeech(lang, 'saved', { draft, state, now }), save: taskEvent(draft, { by, now, raw: cur.raw }), draft };
    }
    // "नहीं, 300" → change the count and read it back again.
    const changed = parseTask(text, state, { now });
    if (yn === 'no' && changed.qty != null) {
      cur = { ...cur, draft: { ...cur.draft, qty: changed.qty }, tries: 0 };
      return { say: taskSpeech(lang, 'confirm', { draft: cur.draft, state, now }), flow: cur };
    }
    if (yn === 'no' || ++cur.tries > 1) return { say: taskSpeech(lang, 'cancelled'), flow: null };
    return { say: taskSpeech(lang, 'yesno'), flow: cur };
  } else {
    const toks = N(text).split(' ');
    if ((parseYesNo(text) === 'no' || toks.some((t) => CANCEL.has(t))) && !/\d/.test(text)) return { say: taskSpeech(lang, 'cancelled'), flow: null };
    cur = { ...cur, draft: mergeTask(cur.draft, text, state, { now, asking: cur.asking }), raw: `${cur.raw} · ${text}` };
  }
  if (taskMissing(cur.draft).length) {
    if (++cur.tries > 3) return { say: taskSpeech(lang, 'gaveUp'), flow: null };
    cur = { ...cur, asking: taskMissing(cur.draft)[0] };
    return { say: taskSpeech(lang, 'ask', { draft: cur.draft, state, now }), flow: cur };
  }
  cur = { ...cur, confirming: true, tries: 0 };
  return { say: taskSpeech(lang, 'confirm', { draft: cur.draft, state, now }), flow: cur };
}

// ---------------------------------------------------------------- the server's check
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A task the server accepts. Returns an error code or null. */
export function checkTask(e, state) {
  if (!Number.isInteger(e.assignee) || !(e.assignee > 0)) return 'assignee-missing';
  if (!Number.isInteger(e.qty) || e.qty <= 0 || e.qty > 1000000) return 'bad-qty';
  if (typeof e.date !== 'string' || !DAY_RE.test(e.date)) return 'bad-date';
  const w = (state.workers ?? []).find((x) => x.id === e.assignee);
  if (!w || isRejected(w)) return 'unknown-worker';
  const p = (state.products ?? []).find((x) => x.id === e.productId);
  if (!p?.stages?.some((s) => s.id === e.stageId)) return 'unknown-stage';
  if (e.orderId != null && !(state.orders ?? []).some((o) => o.id === e.orderId)) return 'unknown-order';
  return null;
}

// ---------------------------------------------------------------- progress
const taskKey = (t) => `${t.assignee}|${t.productId}|${t.stageId}|${t.date}`;

/** Tasks in force (latest per worker + design + stage + day), optionally for one day / one worker. */
export function tasksOf(ledger, { date = null, assignee = null } = {}) {
  const reversed = new Set((ledger ?? []).filter((e) => e.type === 'reversal').map((e) => e.reverses));
  const latest = new Map();
  for (const e of ledger ?? []) {
    if (e.type !== 'task' || reversed.has(e.id)) continue;
    latest.set(taskKey(e), e);
  }
  return [...latest.values()].filter((t) => (date == null || t.date === date) && (assignee == null || t.assignee === assignee));
}

/** Good pieces the assignee made at that design + stage on the task's day. */
export function taskDone(task, ledger) {
  return workEvents(ledger ?? [])
    .filter((e) => e.workerId === task.assignee && e.productId === task.productId && e.stageId === task.stageId && dayOfTs(e.ts) === task.date)
    .reduce((n, e) => n + (Number(e.good) || 0), 0);
}

/** "19:00" → 1140. The owner's evening-summary time (default 7 PM). */
export const DEFAULT_SUMMARY_TIME = '19:00';
export function summaryTime(business) {
  const t = String(business?.summaryTime ?? '');
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : DEFAULT_SUMMARY_TIME;
}
export const minutesOf = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};
const DAY_START = 9 * 60; // pace is judged from 9 AM

/**
 * Every task of the day with its progress:
 * [{ task, worker, done, qty, left, pct, status: 'done'|'ok'|'slow'|'behind'|'upcoming' }]
 *  behind = not finished and the evening-summary time has passed (or the day is over);
 *  slow   = after noon, less than half of what an even pace would have made by now.
 */
export function taskBoard(state, { now = new Date(), date = isoDay(now) } = {}) {
  const today = isoDay(now);
  const evening = minutesOf(summaryTime(state.business));
  const mins = now.getHours() * 60 + now.getMinutes();
  return tasksOf(state.ledger, { date })
    .map((task) => {
      const done = taskDone(task, state.ledger);
      const qty = Number(task.qty) || 0;
      const left = Math.max(0, qty - done);
      const pct = qty ? Math.min(100, Math.round((done / qty) * 100)) : 0;
      let status = 'ok';
      if (left === 0) status = 'done';
      else if (task.date > today) status = 'upcoming';
      else if (task.date < today || mins >= evening) status = 'behind';
      else if (mins >= 12 * 60 && evening > DAY_START && done < 0.5 * qty * Math.min(1, (mins - DAY_START) / (evening - DAY_START))) status = 'slow';
      return { task, worker: (state.workers ?? []).find((w) => w.id === task.assignee) ?? null, done, qty, left, pct, status };
    })
    .sort((a, b) => ['behind', 'slow', 'ok', 'upcoming', 'done'].indexOf(a.status) - ['behind', 'slow', 'ok', 'upcoming', 'done'].indexOf(b.status));
}

/** "रमेश: … — 200 में से 150 हुआ" */
export function boardLine(row, state, lang = 'hi') {
  const who = nameIn(row.worker, lang) || `#${row.task.assignee}`;
  return lang === 'hi'
    ? `${who}: ${taskWords(row.task, state, lang, { withQty: false })} — ${num(row.qty)} में से ${num(row.done)} हुआ`
    : `${who}: ${taskWords(row.task, state, lang, { withQty: false })} — ${num(row.done)} of ${num(row.qty)} done`;
}

/** What the worker's screen says when it opens: their tasks for today. Empty string = none. */
export function workerTaskSpeech(worker, state, lang = 'hi', now = new Date()) {
  const rows = taskBoard(state, { now }).filter((r) => r.task.assignee === worker?.id);
  if (!rows.length) return '';
  const hi = lang === 'hi';
  const name = nameIn(worker, lang);
  const parts = rows.map((r) =>
    r.left === 0
      ? hi
        ? `${taskWords(r.task, state, lang)} — पूरा हो गया, शाबाश!`
        : `${taskWords(r.task, state, lang)}: done, well done!`
      : hi
        ? `${taskWords(r.task, state, lang)}। अभी तक ${num(r.done)} हुआ, ${num(r.left)} बाकी।`
        : `${taskWords(r.task, state, lang)}. ${num(r.done)} done so far, ${num(r.left)} left.`,
  );
  return hi ? `${name} जी, आज आपका काम: ${parts.join(' ')}` : `${name}, your task for today: ${parts.join(' ')}`;
}

/** After a worker saves an entry that counts toward a task: "काम: 200 में से 150 हो गया।" ('' = no task). */
export function taskProgressSpeech(event, state, lang = 'hi', now = new Date()) {
  if (event?.type !== 'work') return '';
  const row = taskBoard(state, { now, date: dayOfTs(event.ts ?? now.getTime()) }).find(
    (r) => r.task.assignee === event.workerId && r.task.productId === event.productId && r.task.stageId === event.stageId,
  );
  if (!row) return '';
  const hi = lang === 'hi';
  if (row.left === 0) return hi ? `आज का काम पूरा हो गया, ${num(row.qty)} में से ${num(row.done)}। शाबाश!` : `Today's task is complete: ${num(row.done)} of ${num(row.qty)}. Well done!`;
  return hi ? `काम: ${num(row.qty)} में से ${num(row.done)} हो गया, ${num(row.left)} बाकी।` : `Task: ${num(row.done)} of ${num(row.qty)} done, ${num(row.left)} left.`;
}

const ASK_TASKS = set(['टास्क', 'task', 'tasks', 'सौंपा', 'सौंपे', 'assigned', 'target', 'टारगेट']);
/** The owner asking "आज के टास्क कहाँ तक पहुँचे?" / "task status". null = not a task question. */
export function taskAnswer(text, state, lang = 'hi', now = new Date()) {
  const tokens = N(text).split(' ').filter(Boolean);
  if (!tokens.some((t) => ASK_TASKS.has(t)) && !/दिया (हुआ )?काम|दिए (हुए )?काम|काम का हाल/.test(tokens.join(' '))) return null;
  if (isTaskCommand(text, state)) return null;
  const hi = lang === 'hi';
  let rows = taskBoard(state, { now });
  const w = findWorker(tokens, state.workers);
  if (w) rows = rows.filter((r) => r.task.assignee === w.worker.id);
  if (!rows.length) return hi ? 'आज के लिए कोई काम नहीं सौंपा गया है। जैसे बोलिए: रमेश, 200 कुर्ते की कटाई आज करो।' : 'No tasks are given for today. Say for example: Ramesh, cut 200 kurtas today.';
  const behind = rows.filter((r) => r.status === 'behind' || r.status === 'slow').length;
  const lines = rows.map((r) => boardLine(r, state, lang)).join(hi ? '। ' : '. ');
  return `${lines}${hi ? '।' : '.'}${behind ? (hi ? ` ${num(behind)} काम पीछे चल रहे हैं।` : ` ${num(behind)} behind.`) : ''}`;
}
