// The worker's conversation with the app:
//   identify → speak (or keypad) → ask ONE missing thing at a time → validate →
//   READ BACK → "हाँ" saves (append to ledger) / "नहीं" redoes → duplicate guard.
import { useCallback, useEffect, useRef, useState } from 'react';
import { LOCALES, ensureMicPermission, finishListening, listen, micSupported, setVoiceAuth, speak, stopAll } from './voice.js';
import { parseReport, parseYesNo } from './parse.js';
import {
  findDuplicate,
  lastReversible,
  validateReceive,
  validateReversal,
  validateWork,
  workableProducts,
} from './validate.js';
import { STRINGS, localName } from './i18n.js';
import { VOICE } from './voiceStrings.js';
import { useStore } from './store.jsx';
import { parseSale } from './parseSale.js';
import { reversalKeepsStock, validateSale } from './business.js';
import { stockStrings } from './i18nStock.js';
import { hasSizes, needsSize, parseSize, resolveSize, sizeLabel, sizeList } from './sizes.js';
import { doubtOf, todayTally } from './workerStats.js';
import { cue } from './earcon.js';
import { lockedWorker, setLockedWorker, workerToken } from './workerLock.js';
import { canPurchase, ownStages } from './workerJoin.js';
import { purchaseKind } from './voicePurchase.js';
import { taskProgressSpeech } from './voiceTask.js';
import { liveReady, markLiveDown, refreshCloudStatus, workerCloud } from './cloudVoice.js';
import { fetchLiveToken, liveSupported, prepareLiveAudio, startLive } from './liveAgent.js';
import { WORKER_TOOLS, makeWorkerTools, workerSystem } from './liveWorkerTools.js';

// Each phone is locked to its worker after a one-time pick (see workerLock.js).
const loadWorker = lockedWorker;
const saveWorker = setLockedWorker;
const AUTO_SAVE_MS = 3000; // a clear entry saves by itself after the read-back unless the worker says "नहीं"
const MAX_TURNS = 8; // the little conversation shown under the mic

const EMPTY = {
  intent: null, // 'work' | 'receive' | 'reversal' | 'sale'
  productId: null,
  stageId: null,
  stageCandidates: [],
  good: null,
  rejected: null,
  reason: null,
  received: null,
  sold: null, // sale: pieces sold
  party: null, // sale: customer
  orderId: null, // sale: the order it delivers (optional)
  sizeId: null, // a design with sizes: the size (asked only from the design's size stage on, and for sales)
  raw: [],
};
const MAX_MISSES = 3;
const FIELDS = ['intent', 'productId', 'stageId', 'good', 'rejected', 'reason', 'received', 'sold', 'party', 'orderId', 'sizeId'];

const normWords = (s) =>
  ` ${String(s ?? '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()} `;

/**
 * "डिज़ाइन 7, काम कटाई" when design 7 (a saree) has no cutting: the stage of ANOTHER design that the
 * words name, so the app can say so plainly instead of silently asking "कौन सा काम?" again.
 */
export function foreignStage(text, product, products) {
  if (!product) return null;
  const t = normWords(text);
  const said = (s) => [s.name?.hi, s.name?.en].filter((w) => w && w.length >= 2).some((w) => t.includes(normWords(w)));
  if ((product.stages ?? []).some(said)) return null;
  const own = new Set((product.stages ?? []).map((s) => s.name?.hi));
  for (const p of products ?? []) for (const s of p.stages ?? []) if (!own.has(s.name?.hi) && said(s)) return s;
  return null;
}

/** Which field a bare answer fills: the only one asked, else the count if a count was asked. */
function expectFrom(asking) {
  if (!Array.isArray(asking)) return null;
  if (asking.length === 1) return asking[0];
  return asking.includes('good') ? 'good' : asking.includes('received') ? 'received' : asking.includes('sold') ? 'sold' : null;
}

/** Keep the draft consistent: single product implied; stage must belong to the product. */
function settle(d, products) {
  const next = { ...d };
  if (products.length === 1) next.productId = products[0].id;
  const product = products.find((p) => p.id === next.productId);
  if (product) {
    if (next.stageId && !product.stages.some((s) => s.id === next.stageId)) next.stageId = null;
    if (!next.stageId && next.stageCandidates.length) {
      next.stageId = next.stageCandidates.find((c) => c.productId === product.id)?.stageId ?? null;
    }
    if (next.stageId) next.stageCandidates = [];
    if (next.sizeId && !sizeList(product).some((z) => z.id === next.sizeId)) next.sizeId = null;
  }
  return next;
}

/**
 * The worker's own stages they can report at now (receiving needs a stage after the first),
 * or null when the worker picked no stages (then every stage is open, as before).
 */
function usableOwnStages(c, workerId, intent) {
  const mine = ownStages(c.workers?.find((w) => w.id === workerId), c.products);
  if (!mine) return null;
  const usable = intent === 'receive' ? mine.filter((m) => m.product.stages.findIndex((s) => s.id === m.stageId) > 0) : mine;
  return usable.length ? usable : null;
}

export function useReportSession() {
  const { appendEvent, getLatest } = useStore();

  const [phase, setPhase] = useState('idle'); // idle | listening | heard | speaking
  // The remembered worker for this phone (only if they still exist in setup).
  const [identity, setIdentityState] = useState(() => {
    const id = loadWorker();
    return id != null && (getLatest()?.workers ?? []).some((w) => w.id === id) ? id : null;
  }); // workerId
  const [draft, setDraftState] = useState(EMPTY);
  const [asking, setAskingState] = useState(null); // field | 'confirm' | 'duplicate'
  const [pending, setPendingState] = useState(null); // { event, readback, dupChecked }
  const [outcome, setOutcome] = useState(null); // saved | rejected | discarded
  const [transcript, setTranscript] = useState('');
  const [message, setMessage] = useState(null); // { tone, text }
  const [autoUntil, setAutoUntil] = useState(null); // when a hands-free save will happen (for the countdown)
  const [turns, setTurns] = useState([]); // [{ who: 'app'|'me', text, tone? }] — what was said, newest last
  const addTurn = (who, text, tone) =>
    text && setTurns((list) => [...(list ?? []), { who, text, tone, at: Date.now() }].slice(-MAX_TURNS));

  // Mirrors of state for the async voice loop.
  const ref = useRef({ identity, draft: EMPTY, asking: null, pending: null, token: 0 });
  const setIdentity = (v) => ((ref.current.identity = v), saveWorker(v), setIdentityState(v));
  const setDraft = (v) => ((ref.current.draft = v), setDraftState(v));
  const setAsking = (v) => ((ref.current.asking = v), setAskingState(v));
  const setPending = (v) => ((ref.current.pending = v), setPendingState(v));

  /** Latest store state, with only reportable products. */
  const ctx = () => {
    const st = getLatest();
    return { ...st, products: workableProducts(st.products), t: STRINGS[st.lang] };
  };

  /** AI voice (Groq Whisper on the server) is for approved workers: who is speaking on this phone. */
  const cloudAuth = () => {
    const id = ref.current.identity ?? lockedWorker();
    return workerCloud((getLatest()?.workers ?? []).find((x) => x.id === id), workerToken.get());
  };

  /**
   * A Store / Supervisor said a raw-material purchase ("40 kg resham Shah Yarn se 300 rupaye") into the
   * production mic: pass it to their purchase card instead of reading it as pieces made.
   */
  const handOffPurchase = (text) => {
    if (typeof window === 'undefined' || ref.current.asking != null || ref.current.pending != null) return false;
    const st = getLatest();
    const me = (st?.workers ?? []).find((x) => x.id === (ref.current.identity ?? lockedWorker()));
    if (!me || !canPurchase(me) || !['purchase', 'order', 'receive', 'stockQuery', 'supplierQuery'].includes(purchaseKind(text, st))) return false;
    window.dispatchEvent(new CustomEvent('kaamtrack:purchase', { detail: { text } }));
    return true;
  };

  /**
   * AI brain first: every fresh entry goes to Groq (server/understand.js), which picks design, stage and
   * counts from fast, loose speech ("aaj saree ki bunai pachas hui, do kharab"). The rules fill anything
   * the AI left out, and we rebuild a plain sentence from the REAL names for the same parser, read-back
   * and "हाँ" — the AI never saves. No AI (offline, no key, slow) → null = the words as said, rules only.
   */
  const aiEntryText = async (text) => {
    if (typeof fetch !== 'function') return null;
    // Mid-entry answers go to the AI too, WITH the entry so far, so it reads the whole talk as one entry
    // (before, only the first sentence reached the AI and every answer after it was rules-only).
    // Not for yes/no, who-is-speaking, reject reasons, sizes, sales or corrections: those have their own words.
    const asking = ref.current.asking;
    const d0 = ref.current.draft;
    const midEntry = Array.isArray(asking);
    if (asking != null && !midEntry) return null;
    if (midEntry && (asking.some((f) => ['worker', 'reason', 'size', 'reverseReason', 'sold', 'party'].includes(f)) || ['sale', 'reversal'].includes(d0.intent))) return null;
    const auth = cloudAuth();
    if (!auth) return null;
    const c = ctx();
    const rules = parseReport(text, { workers: c.workers, products: c.products, identityKnown: ref.current.identity != null });
    // Corrections and sales have their own clear words and flows: leave them to the rules.
    if (rules.intent === 'reversal') return null;
    if (parseSale(text, { products: c.products, orders: c.orders ?? [], parties: (c.sales ?? []).map((r) => r.party) })?.intent === 'sale') return null;
    let r;
    try {
      const res = await fetch('/api/voice/understand', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...auth.headers },
        body: JSON.stringify({ text, ...(midEntry ? { context: entryContext(c, d0) } : {}) }),
        signal: AbortSignal.timeout?.(5000), // at most 5 s for the AI; then the rules
      });
      r = await res.json();
    } catch {
      return null;
    }
    if (!r?.ok || !['work', 'receive'].includes(r.intent)) return null;
    const e = r.entry ?? {};
    const pos = (v) => (Number(v) > 0 ? Number(v) : null);
    // A number the worker said as digits wins over a different number the AI made up.
    const digits = new Set((text.match(/\d+/g) ?? []).map(Number));
    const count = (ai, rule) => {
      const a = pos(ai);
      const b = pos(rule);
      if (a != null && b != null && a !== b && digits.size && !digits.has(a) && digits.has(b)) return b;
      return a ?? b;
    };
    const productId = e.productId ?? rules.productId;
    const product = c.products.find((p) => p.id === productId);
    const stage = product?.stages?.find((x) => x.id === (e.stageId ?? (rules.productId === productId ? rules.stageId : null)));
    // No single design named ("बुनाई के दस पीस", and बुनाई is on six designs): keep what the AI DID
    // understand — the stage and the counts. The worker's own stages pick the design, else we ask it.
    // (Before, the whole AI answer was thrown away here, and the rules could not read "दास" = 10.)
    const stageHi = stage?.name?.hi ?? (typeof e.stageName === 'string' ? e.stageName : '');
    const design = !product ? '' : product.code ? `डिज़ाइन ${product.code}` : localName(product, 'hi');
    const size = product && hasSizes(product) ? parseSize(text, product) : null;
    const sizeId = size ? resolveSize(product, size.canon) : null;
    const sizeWords = sizeId ? ` ${sizeLabel(product, sizeId)} साइज़` : ''; // keep the size the worker said
    const stageWords = stageHi ? ` ${stageHi}` : '';
    if (r.intent === 'receive') {
      const n = count(e.received, rules.received);
      if (!product && !stageHi && !n) return null;
      return `${design}${stageWords}${sizeWords}${n ? ` के ${n} पीस` : ''} मिले`.replace(/\s+/g, ' ').trim();
    }
    const good = count(e.good, rules.good);
    const bad = count(e.rejected, rules.rejected);
    if (!product && !stageHi && !good) return null;
    const reason = e.reason ?? rules.reason ?? '';
    return `${design}${stageWords}${sizeWords}${good ? ` ${good} पीस हो गए` : ''}${bad ? `, ${bad} रिजेक्ट ${reason}` : ''}`.replace(/\s+/g, ' ').trim();
  };

  /** "बुनाई" said before the design: the stage the candidates share (they are all the same stage name). */
  const candidateStage = (c, d) => {
    const x = d.stageCandidates?.[0];
    return x ? c.products.find((p) => p.id === x.productId)?.stages?.find((s) => s.id === x.stageId) ?? null : null;
  };

  /** What the AI needs to carry the entry on: the draft in plain names, earlier sentences, the last question. */
  const entryContext = (c, d) => {
    const product = c.products.find((p) => p.id === d.productId);
    const stage = product?.stages?.find((s) => s.id === d.stageId) ?? candidateStage(c, d);
    return {
      draft: {
        intent: d.intent,
        design_code: product ? String(product.code ?? product.id) : null,
        stage: stage?.name?.hi ?? null,
        good: d.good,
        rejected: d.rejected,
        reason: d.reason,
        received: d.received,
      },
      earlier: (d.raw ?? []).slice(-4),
      asked: ref.current.lastSpeech ?? null,
    };
  };

  const resetEntry = () => {
    setDraft(EMPTY);
    setAsking(null);
    setPending(null);
  };

  // ---------- describing things ----------
  const designLabel = (c, product) => (product?.code ? c.t.designCode(product.code) : localName(product, c.lang));
  const sizedLabel = (c, product, sizeId) => (sizeId ? `${designLabel(c, product)} (${sizeLabel(product, sizeId)})` : designLabel(c, product));
  const workerName = (c, id) => localName(c.workers.find((w) => w.id === id), c.lang) || `#${id}`;

  /**
   * The follow-up for what's missing. One field → a precise question (with options);
   * several → ONE combined question ("बस इतना और बताइए — कौन सा काम, कितने पीस बने").
   */
  const question = (c, fields, product) => {
    const { t, lang, products } = c;
    if (ref.current.draft.intent === 'sale' || fields.includes('sold')) {
      const S = stockStrings(lang);
      if (fields.length > 1) return t.askMissing(fields.map((f) => (f === 'sold' ? S.askSoldShort : f === 'size' ? S.askSizeShort : t.askShort[f])));
      if (fields[0] === 'size') return S.askSize(sizeList(product).map((z) => z.label));
      if (fields[0] === 'product') return S.askProductSale(products.map((p) => designLabel(c, p)));
      if (fields[0] === 'sold') return S.askSold(product ? designLabel(c, product) : '');
    }
    if (fields.length > 1) return t.askMissing(fields.map((f) => (f === 'size' ? stockStrings(lang).askSizeShort : t.askShort[f])));
    if (fields[0] === 'size') return stockStrings(lang).askSize(sizeList(product).map((z) => z.label));
    const [field] = fields;
    if (field === 'product') return t.ask.product(products.map((p) => designLabel(c, p)));
    if (field === 'stage') {
      const receiving = ref.current.draft.intent === 'receive';
      const mine = usableOwnStages(c, ref.current.identity, receiving ? 'receive' : 'work');
      // Only the worker's own stages (of this design, else of any design).
      if (mine) {
        const here = mine.filter((m) => !product || m.productId === product.id);
        return t.ask.stage([...new Set((here.length ? here : mine).map((m) => localName(m.stage, lang)))]);
      }
      const stages = (product?.stages ?? []).filter((_, i) => !receiving || i > 0);
      return t.ask.stage(stages.map((s) => localName(s, lang)));
    }
    return t.ask[field]();
  };

  /** "ठीक है, बुनाई, 100 पीस। " — what the worker already said, before the next question. */
  const understood = (c, d, product) => {
    const v = VOICE[c.lang] ?? VOICE.hi;
    const parts = [];
    const stage = product?.stages.find((s) => s.id === d.stageId) ?? (!product ? candidateStage(c, d) : null);
    if (stage) parts.push(localName(stage, c.lang));
    if (product && c.products.length > 1) parts.push(designLabel(c, product));
    if (d.good != null) parts.push(v.pieces(d.good));
    if (d.received != null) parts.push(v.receivedPieces(d.received));
    if (d.rejected) parts.push(v.rejectedPieces(d.rejected));
    if (d.sizeId && product) parts.push(stockStrings(c.lang).sizeSaid(sizeLabel(product, d.sizeId)));
    if (d.intent === 'sale' && d.sold != null) parts.push(v.pieces(d.sold));
    return parts.length ? `${v.ack(parts)} ` : '';
  };

  // ---------- the decision step ----------
  /** Look at the current draft and decide: ask one thing, refuse, or read back. */
  const evaluate = (prefix = '') => {
    const c = ctx();
    const { t, lang } = c;
    let d = ref.current.draft;
    const workerId = ref.current.identity;

    let quiet = false; // no "ठीक है, …" acknowledgement when re-asking after a problem
    const ask = (fields) => {
      const product = c.products.find((p) => p.id === d.productId);
      setAsking(fields);
      const speech = prefix + (quiet ? '' : understood(c, ref.current.draft, product)) + question(c, fields, product);
      setMessage({ tone: prefix ? 'error' : 'info', text: speech });
      return { speech, done: false };
    };
    /** Explain what was wrong with one value, forget it, and ask for it again. */
    const askAgain = (field, why) => {
      setDraft({ ...ref.current.draft, [field]: null });
      prefix = `${prefix}${why} `;
      quiet = true;
      return ask([field]);
    };
    const refuse = (text) => {
      setAsking(null);
      setOutcome('rejected');
      setMessage({ tone: 'error', text: prefix + text });
      return { speech: prefix + text, done: true };
    };
    const readBack = (event, readback) => {
      // Odd but possible (far above the usual count, many rejects): say why, still let them confirm.
      const doubt = event.type === 'work' ? doubtOf(event, c.ledger) : null;
      const v = VOICE[lang] ?? VOICE.hi;
      const warning = !doubt
        ? ''
        : doubt.code === 'unusual-count'
          ? v.doubtCount(event.good + event.rejected, doubt.usual)
          : v.doubtRejects(event.rejected);
      if (doubt) cue('doubt');
      // Hands-free: a clear work/receive entry spoken by voice saves itself after a short pause.
      const auto = Boolean(ref.current.voiceMode) && !doubt && (event.type === 'work' || event.type === 'receive');
      setPending({ event, readback, dupChecked: false, doubt, warning, auto });
      setAsking('confirm');
      const speech = `${prefix}${warning ? `${warning} ` : ''}${readback} ${auto ? v.autoSave : t.confirmQuestion}`;
      setMessage({ tone: doubt ? 'warn' : 'info', text: speech });
      return { speech, done: false };
    };

    // The ONLY up-front question is who is speaking.
    if (workerId == null) return ask(['worker']);
    const who = workerName(c, workerId);
    const intent = d.intent ?? 'work';

    // ---- correction of the worker's last entry ----
    if (intent === 'reversal') {
      const target = lastReversible(c.ledger, workerId);
      if (!target) return refuse(t.nothingToReverse);
      if (target.type !== 'sale' && (!validateReversal(target, c.ledger, c.products).ok || !reversalKeepsStock(target, c))) {
        return refuse(t.cannotReverse);
      }
      if (!d.reason) return ask(['reverseReason']);
      const stage = localName(target.stageName, lang);
      const summary =
        target.type === 'sale'
          ? stockStrings(lang).saleSummary(target.qty, designLabel(c, c.products.find((p) => p.id === target.productId) ?? { name: target.productName, code: target.productCode }))
          : target.type === 'work'
            ? `${stage}, ${target.good} ${t.good}`
            : `${stage}, ${target.received} ${t.received}`;
      return readBack(
        {
          type: 'reversal',
          workerId,
          reverses: target.id,
          productId: target.productId,
          stageId: target.stageId,
          reason: d.reason,
        },
        t.readbackReversal({ worker: who, summary, reason: d.reason }),
      );
    }

    // ---- sale of finished pieces, at the catalogue price ----
    if (intent === 'sale') {
      const S = stockStrings(lang);
      const missing = [];
      if (c.products.length > 1 && !d.productId) missing.push('product');
      if (hasSizes(c.products.find((p) => p.id === d.productId)) && !d.sizeId) missing.push('size');
      if (d.sold == null) missing.push('sold');
      if (missing.length) return ask(missing);
      const product = c.products.find((p) => p.id === d.productId);
      const entry = { workerId, productId: product.id, qty: d.sold, ...(d.sizeId ? { sizeId: d.sizeId } : {}) };
      const check = validateSale(entry, c);
      if (!check.ok) {
        if (check.code === 'not-enough-stock') {
          // Nothing ready at all → stop; otherwise say how many are ready and ask the count again.
          if (check.ready <= 0) return refuse(S.notEnoughStock(sizedLabel(c, product, d.sizeId), 0));
          return askAgain('sold', S.notEnoughStock(sizedLabel(c, product, d.sizeId), check.ready));
        }
        return askAgain('sold', t.invalidCount);
      }
      const order = (c.orders ?? []).find((o) => o.id === d.orderId && o.productId === product.id);
      return readBack(
        {
          type: 'sale',
          ...entry,
          price: check.price,
          amount: check.price * d.sold,
          party: d.party ?? '',
          ...(order ? { orderId: order.id } : {}),
        },
        S.readbackSale({
          worker: who,
          design: sizedLabel(c, product, d.sizeId),
          qty: d.sold,
          party: d.party,
          order: order?.number,
          price: check.price,
          amount: check.price * d.sold,
        }),
      );
    }

    // ---- work / receive ----
    // A worker who picked their line of work at sign-up: only their own stages are offered and
    // expected — one own stage fills itself in ("100 पीस" is enough), another stage is asked again.
    const mine = usableOwnStages(c, workerId, intent);
    if (mine) {
      let nd = { ...d };
      const isMine = (pid, sid) => mine.some((m) => m.productId === pid && m.stageId === sid);
      if (nd.stageCandidates?.length) nd.stageCandidates = nd.stageCandidates.filter((x) => isMine(x.productId, x.stageId));
      if (nd.stageId && nd.productId && !isMine(nd.productId, nd.stageId)) {
        nd.stageId = null;
        prefix = `${prefix}${(VOICE[lang] ?? VOICE.hi).notYourStage ?? ''} `;
        quiet = true;
      }
      if (!nd.stageId) {
        const pool = nd.stageCandidates?.length ? nd.stageCandidates : mine.filter((m) => !nd.productId || m.productId === nd.productId);
        if (pool.length === 1) nd = { ...nd, productId: pool[0].productId, stageId: pool[0].stageId, stageCandidates: [] };
        // All their stages are on one design: no need to ask which design.
        else if (!nd.productId && new Set(pool.map((m) => m.productId)).size === 1) nd = { ...nd, productId: pool[0].productId };
      }
      if (JSON.stringify(nd) !== JSON.stringify(d)) {
        setDraft(nd);
        d = nd;
      }
    }
    // ---- work / receive: the whole sentence has been parsed; ask only for ESSENTIALS still missing ----
    const missing = [];
    if (c.products.length > 1 && !d.productId) missing.push('product');
    if (!d.stageId && !(d.stageCandidates?.length && !d.productId)) missing.push('stage');
    // A design with sizes: from its size stage on, the size is needed too ("कौन सा साइज़?").
    const sizeNeeded = intent !== 'receive' && Boolean(d.stageId) && needsSize(c.products.find((p) => p.id === d.productId), d.stageId);
    if (sizeNeeded && !d.sizeId) missing.push('size');
    if (intent === 'receive') {
      if (d.received == null) missing.push('received');
    } else {
      if (d.good == null) missing.push('good');
      if ((d.rejected ?? 0) > 0 && !d.reason) missing.push('reason');
    }
    if (missing.length) return ask(missing);

    const product = c.products.find((p) => p.id === d.productId);
    const stage = product.stages.find((s) => s.id === d.stageId);
    const stageName = localName(stage, lang);

    if (intent === 'receive') {
      const entry = { workerId, productId: product.id, stageId: stage.id, received: d.received };
      const check = validateReceive(entry, c);
      if (!check.ok) {
        if (check.code === 'first-stage') return refuse(t.firstStage(stageName));
        if (check.code === 'over-receive') {
          if (check.awaiting > 0) return askAgain('received', t.overReceive(stageName, check.awaiting));
          return refuse(t.overReceive(stageName, check.awaiting));
        }
        if (check.code === 'bad-count') return askAgain('received', (VOICE[lang] ?? VOICE.hi).zeroCount);
        return refuse(t.invalidCount);
      }
      return readBack(
        { type: 'receive', ...entry, sent: check.sent, shortfall: check.shortfall, settles: check.settles },
        t.readbackReceive({
          worker: who,
          stage: stageName,
          received: d.received,
          sent: check.sent,
          shortfall: check.shortfall,
        }),
      );
    }

    const rejected = d.rejected ?? 0;
    const entry = {
      workerId,
      productId: product.id,
      stageId: stage.id,
      good: d.good,
      rejected,
      reason: rejected > 0 ? d.reason : '',
      ...(sizeNeeded && d.sizeId ? { sizeId: d.sizeId } : {}),
    };
    const check = validateWork(entry, c);
    if (!check.ok) {
      if (check.code === 'exceeds') {
        const hint = check.awaiting > 0 ? t.notEnoughAwaiting(check.awaiting) : '';
        if (check.available > 0) return askAgain('good', t.notEnough(stageName, check.available) + hint);
        return refuse(t.notEnough(stageName, check.available) + hint);
      }
      if (check.code === 'bad-count') return askAgain('good', (VOICE[lang] ?? VOICE.hi).zeroCount);
      return refuse(t.invalidCount);
    }
    return readBack(
      { type: 'work', ...entry },
      t.readbackWork({
        worker: who,
        stage: stageName,
        design: sizedLabel(c, product, entry.sizeId),
        good: d.good,
        rejected,
        reason: d.reason,
      }),
    );
  };

  /** Save the confirmed entry — re-checked against the latest ledger first. */
  const commit = () => {
    const c = ctx();
    const { t } = c;
    const { event, readback, doubt, duplicate } = ref.current.pending;
    let final = event;
    if (event.type === 'work') {
      if (!validateWork(event, c).ok) return evaluate(); // something changed meanwhile → explain afresh
    } else if (event.type === 'receive') {
      const check = validateReceive(event, c);
      if (!check.ok) return evaluate();
      final = { ...event, sent: check.sent, shortfall: check.shortfall, settles: check.settles };
    } else if (event.type === 'sale') {
      const check = validateSale(event, c);
      if (!check.ok) return evaluate(); // someone else sold those pieces meanwhile → explain afresh
      final = { ...event, price: check.price, amount: check.price * event.qty };
    } else {
      const target = c.ledger.find((e) => e.id === event.reverses);
      if (target?.type !== 'sale' && (!validateReversal(target, c.ledger, c.products).ok || !reversalKeepsStock(target, c))) {
        return evaluate();
      }
    }
    const flag = doubt ? { ...doubt } : duplicate ? { code: 'duplicate' } : null;
    appendEvent({ ...final, ...(flag ? { flag } : {}), raw: ref.current.draft.raw.join(' · ') });
    const v = VOICE[c.lang] ?? VOICE.hi;
    let speech = event.type === 'reversal' ? t.reversedSaved : t.saved;
    if (flag) speech += ` ${v.flaggedSaved}`;
    if (event.type === 'work') {
      const tally = todayTally(getLatest().ledger, c.products, event.workerId);
      if (tally.good > event.good) speech += ` ${v.todaySoFar(tally.good)}`;
      // This entry counts toward a task the owner / supervisor gave: "काम: 200 में से 150 हो गया।"
      try {
        const progress = taskProgressSpeech({ ...event, ts: Date.now() }, getLatest(), c.lang === 'en' ? 'en' : 'hi');
        if (progress) speech += ` ${progress}`;
      } catch {
        /* progress is a nicety — never block a save */
      }
    }
    cue('saved');
    setOutcome('saved');
    setMessage({ tone: 'ok', text: `${readback} ${speech}` });
    resetEntry();
    return { speech, done: true };
  };

  /** A yes/no to the read-back (or duplicate) question. */
  const handleAnswer = (answer) => {
    const c = ctx();
    const { t } = c;
    if (!ref.current.pending) return { speech: t.askAll, done: true, progressed: false };
    if (answer === 'yes') {
      const p = ref.current.pending;
      if (ref.current.asking === 'confirm' && p.event.type === 'work' && !p.dupChecked) {
        setPending({ ...p, dupChecked: true });
        if (findDuplicate(p.event, c.ledger)) {
          setAsking('duplicate');
          setMessage({ tone: 'info', text: t.duplicateQuestion });
          return { speech: t.duplicateQuestion, done: false, progressed: true };
        }
      }
      if (ref.current.asking === 'duplicate') setPending({ ...ref.current.pending, duplicate: true });
      return { ...commit(), progressed: true };
    }
    if (answer === 'no') {
      if (ref.current.asking === 'duplicate') {
        setOutcome('discarded');
        setMessage({ tone: 'info', text: t.discarded });
        resetEntry();
        return { speech: t.discarded, done: true, progressed: true };
      }
      resetEntry();
      setMessage({ tone: 'info', text: t.redo });
      return { speech: t.redo, done: false, progressed: true };
    }
    const q = ref.current.asking === 'duplicate' ? t.duplicateQuestion : t.sayYesNo;
    return { speech: q, done: false, progressed: false };
  };

  /**
   * At the read-back, "नहीं, 80 पीस" / "no, 90" / "रंगाई थी" changes the draft and reads it back again.
   * Returns null when the words carry no new value (then it is a plain yes/no).
   */
  const correctReadback = (text, c) => {
    const p = ref.current.pending;
    if (p?.event.type === 'sale') {
      // "नहीं, 40" during a sale read-back corrects the count.
      const s = parseSale(text, { products: c.products, orders: c.orders ?? [], expect: 'sold' });
      if (s?.sold == null || s.sold === ref.current.draft.sold) return null;
      setPending(null);
      setAsking(['sold']);
      return handleText(text);
    }
    if (!p || !['work', 'receive'].includes(p.event.type)) return null;
    const d = ref.current.draft;
    const field = d.intent === 'receive' ? 'received' : 'good';
    const parsed = parseReport(text, {
      workers: c.workers,
      products: c.products,
      productId: d.productId,
      identityKnown: true,
      expect: field,
    });
    const changes = ['stageId', 'good', 'rejected', 'received'].some((k) => parsed[k] != null && parsed[k] !== d[k]);
    if (!changes) return null;
    setPending(null);
    setAsking([field]);
    return handleText(text);
  };

  /** One utterance (voice or typed). */
  // said: the worker's own words when text is the AI's clean version (the audit keeps what was SAID).
  const handleText = (text, said = text) => {
    const c = ctx();
    const { t } = c;
    setOutcome(null);
    if (['confirm', 'duplicate'].includes(ref.current.asking)) {
      const yn = parseYesNo(text);
      const fixed = ref.current.asking === 'confirm' && yn !== 'yes' ? correctReadback(text, c) : null;
      return fixed ?? handleAnswer(yn);
    }

    const prev = ref.current.draft;
    // A size ("L साइज़", "medium", "XL") is read first and taken out, so "32" as a size is never a count.
    const sizeAsked = Array.isArray(ref.current.asking) && ref.current.asking.includes('size');
    const prevProduct = c.products.find((p) => p.id === prev.productId);
    const sizeHit = parseSize(text, prevProduct ?? c.products, { asked: sizeAsked });
    const words = sizeHit ? sizeHit.text : text;
    const parsed = parseReport(words, {
      workers: c.workers,
      products: c.products,
      productId: prev.productId,
      identityKnown: ref.current.identity != null,
      expect: expectFrom(ref.current.asking),
      expectAll: Array.isArray(ref.current.asking) ? ref.current.asking : null,
    });

    // ---- sale? ("50 साड़ी बेच दी गुप्ता जी को") — checked before the work/receive reading wins ----
    const sale = parseSale(words, {
      products: c.products,
      orders: c.orders ?? [],
      parties: (c.sales ?? []).map((r) => r.party),
      expect: expectFrom(ref.current.asking),
    });
    const saleMode =
      parsed.intent !== 'reversal' && (sale?.intent === 'sale' || (prev.intent === 'sale' && parsed.intent !== 'receive'));
    // Which design this sentence itself names: the order's, the spoken code/name (not a leftover from earlier).
    const saleProduct = saleMode
      ? (sale?.productId ??
        parseReport(words, { workers: c.workers, products: c.products, productId: null, identityKnown: true, expect: null }).productId ??
        sale?.namedProductId ??
        null)
      : null;
    // A whole new sale sentence ("10 कुर्ते बेचे") starts afresh — nothing carries over from an earlier sale.
    const freshSale =
      saleMode && sale?.intent === 'sale' && sale.sold != null &&
      (ref.current.asking == null || (saleProduct != null && saleProduct !== prev.productId));
    let salePrefix = '';
    if (saleMode) {
      Object.assign(parsed, {
        intent: 'sale',
        stageId: null,
        stageCandidates: [],
        good: null,
        rejected: null,
        reason: null,
        received: null,
        sold: sale?.sold ?? null,
        party: sale?.party ?? null,
        orderId: sale?.orderId ?? null,
      });
      parsed.productId = saleProduct;
      if (sale?.productId || sale?.unknownOrder != null) parsed.unknownDesign = null; // "ऑर्डर 12" is an order, not a design
      if (sale?.unknownOrder != null) salePrefix = `${stockStrings(c.lang).unknownOrder(sale.unknownOrder)} `;
      if (ref.current.identity != null) parsed.workerId = null; // a customer's name is not a change of speaker
    }

    let prefix = '';
    const prevIdentity = ref.current.identity;
    // The phone is locked to its worker: a number or name heard later is not a change of speaker.
    if (parsed.workerId != null && prevIdentity == null) {
      setIdentity(parsed.workerId);
      const w = c.workers.find((x) => x.id === parsed.workerId);
      prefix = `${t.greeting(localName(w, c.lang), w.id)}। `;
    } else if (parsed.unknownWorkerId != null && prevIdentity == null) {
      prefix = `${t.unknownWorker(parsed.unknownWorkerId)} `;
    }

    const designBad = parsed.unknownDesign != null;
    if (designBad) prefix += `${t.unknownDesign(parsed.unknownDesign)} `;
    prefix += salePrefix;
    const pick = (k) => parsed[k] ?? (freshSale ? EMPTY[k] : prev[k]);
    const next = settle(
      {
        intent: parsed.intent ?? prev.intent,
        productId: designBad ? null : pick('productId'),
        stageId: designBad ? null : pick('stageId'),
        stageCandidates: parsed.stageCandidates?.length ? parsed.stageCandidates : prev.stageCandidates,
        good: pick('good'),
        rejected: pick('rejected'),
        reason: pick('reason'),
        received: pick('received'),
        sold: pick('sold'),
        party: pick('party'),
        orderId: pick('orderId'),
        sizeId: freshSale ? null : prev.sizeId,
        raw: [...prev.raw, said],
      },
      c.products,
    );
    if (sizeHit) {
      const sized = resolveSize(c.products.find((p) => p.id === next.productId), sizeHit.canon);
      if (sized) next.sizeId = sized;
    }
    // A stage this design does not have: say so, forget the old stage, and ask with this design's stages.
    const wrongStage = next.intent !== 'sale' && next.intent !== 'reversal' ? foreignStage(words, c.products.find((p) => p.id === next.productId), c.products) : null;
    if (wrongStage) {
      const product = c.products.find((p) => p.id === next.productId);
      next.stageId = null;
      next.stageCandidates = [];
      prefix += `${(VOICE[c.lang] ?? VOICE.hi).stageNotOnDesign(designLabel(c, product), localName(wrongStage, c.lang))} `;
    }
    const progressed =
      Boolean(wrongStage) ||
      ref.current.identity !== prevIdentity ||
      FIELDS.some((k) => next[k] !== prev[k]) ||
      next.stageCandidates.length !== prev.stageCandidates.length;
    setDraft(next);
    if (!progressed && !prefix) prefix = `${t.notUnderstood} `;
    return { ...evaluate(prefix), progressed };
  };

  // ---------- voice ----------
  const cancel = useCallback(() => {
    ref.current.live?.close('cancel');
    ref.current.live = null;
    ref.current.token += 1;
    setAutoUntil(null);
    stopAll();
    setPhase('idle');
  }, []);

  const say = async (text, token) => {
    ref.current.lastSpeech = text;
    addTurn('app', text);
    setPhase('speaking');
    await speak(text, LOCALES[getLatest().lang]);
    return ref.current.token === token;
  };

  /**
   * Gemini Live: one session hears, understands the whole talk, saves through the checked tools and
   * talks back. Resolves true when it ran (the old loop is not needed), false to use the old loop.
   */
  const runLive = async (audio, alive) => {
    const auth = cloudAuth();
    const workerId = ref.current.identity;
    const st = getLatest();
    const worker = (st?.workers ?? []).find((w) => w.id === workerId);
    if (!audio || !auth || !worker) return false;
    await refreshCloudStatus();
    if (!alive() || !liveReady()) return false;
    const live = await fetchLiveToken(auth.headers);
    if (!alive() || !live) return false;
    const lang = st.lang === 'en' ? 'en' : 'hi';
    let lastHeard = '';
    const products = workableProducts(st.products);
    let session;
    try {
      session = await startLive({
        audio,
        live,
        system: workerSystem({ worker, products, lang, mine: ownStages(worker, products) }),
        tools: WORKER_TOOLS,
        runTool: async (name, args) => {
          const r = await makeWorkerTools({ getState: getLatest, workerId, appendEvent, lang, heard: () => lastHeard })(name, args);
          if (r.ok && name !== 'today_summary') {
            cue('saved');
            setOutcome('saved');
            setMessage({ tone: 'ok', text: `${r.said ?? ''} ${STRINGS[lang].saved}`.trim() });
          } else if (!r.ok) setMessage({ tone: 'error', text: r.problem ?? '' });
          return r;
        },
        onTurn: (who, text) => {
          if (who === 'me') {
            lastHeard = text;
            setTranscript(text);
          }
          addTurn(who, text);
        },
        onState: (s) => alive() && setPhase(s === 'speaking' ? 'speaking' : s === 'thinking' ? 'heard' : 'listening'),
      });
    } catch (e) {
      if (e?.code === 'denied') {
        setMessage({ tone: 'error', text: STRINGS[lang].micErrors?.denied ?? STRINGS[lang].micError });
        return true; // no mic at all: the old loop would fail the same way
      }
      markLiveDown(); // Gemini Live did not open: the old pipeline for a few minutes
      return false;
    }
    if (!alive()) {
      session.close('cancel');
      return true;
    }
    ref.current.live = session;
    cue('listen');
    setMessage({ tone: 'info', text: STRINGS[lang].speakEntry });
    await session.done;
    if (ref.current.live === session) ref.current.live = null;
    if (alive()) setPhase('idle');
    return true;
  };

  /** Hands-free loop: listen → handle → speak, until saved/refused or stuck. */
  const startVoice = async () => {
    // Inside the tap (iPhone needs it): sound for Gemini Live, used only if Live really opens.
    const fresh = ref.current.asking == null && ref.current.pending == null && ref.current.identity != null;
    const audio = fresh && liveSupported && !ref.current.live ? prepareLiveAudio() : null;
    setVoiceAuth(cloudAuth()?.headers); // so replies can use Gemini's voice
    const token = ++ref.current.token;
    ref.current.voiceMode = true;
    const alive = () => ref.current.token === token;
    stopAll();
    if (audio) {
      setPhase('listening');
      if (await runLive(audio, alive)) return;
      audio.out.close?.().catch?.(() => {});
      audio.inp.close?.().catch?.(() => {});
      if (!alive()) return;
    }

    // Ask for the mic explicitly so a block/unsupported browser gets a clear message, not silence.
    setPhase('listening');
    const perm = await ensureMicPermission();
    if (!alive()) return;
    if (!perm.ok) {
      const { t } = ctx();
      setMessage({ tone: 'error', text: t.micErrors[perm.code] ?? t.micError });
      setPhase('idle');
      return;
    }

    let misses = 0;
    while (alive()) {
      const { lang } = getLatest();
      const t = STRINGS[lang];
      setPhase('listening');
      setTranscript('');
      // The beep comes when the mic is REALLY recording (onStart below), not before it opens:
      // words said in the 0.3–1 s the mic takes to open used to be lost.
      // After a clear read-back: wait a few seconds for "नहीं"/a correction; silence means "save".
      const autoWait = ref.current.asking === 'confirm' && Boolean(ref.current.pending?.auto);
      if (autoWait) setAutoUntil(Date.now() + AUTO_SAVE_MS);
      let text;
      try {
        // No "हाँ/नहीं" question any more: a clear entry is approved by itself. The worker only has
        // the 3-second "Undo" bar on screen (AutoSaveBar); the mic stays closed meanwhile.
        if (autoWait) {
          setPhase('heard');
          await new Promise((r) => setTimeout(r, AUTO_SAVE_MS));
          text = '';
        } else
        text = await listen({
          lang: LOCALES[lang],
          cloud: cloudAuth(),
          // Workers stop to think mid-sentence ("डिज़ाइन सात … बुनाई के पचास"): 1.6 s of silence cut them off.
          silenceMs: 1500,
          onInterim: (s) => alive() && setTranscript(s),
          onStart: () => alive() && cue('listen'),
          ...(autoWait ? { startTimeoutMs: AUTO_SAVE_MS } : {}),
        });
      } catch (e) {
        setAutoUntil(null);
        if (!alive()) return;
        setMessage({ tone: 'error', text: t.micErrors[e.code] ?? t.micError });
        setPhase('idle');
        return;
      }
      setAutoUntil(null);
      if (!alive() || text === null) return; // cancelled
      setTranscript(text);
      if (text) setPhase('heard'); // the worker sees their words while the answer is worked out

      let result;
      if (!text && autoWait) {
        result = handleAnswer('yes'); // nothing said → save (a duplicate still asks)
      } else if (!text) {
        const asking = ref.current.asking;
        const c = ctx();
        const q = ['confirm', 'duplicate'].includes(asking)
          ? t.sayYesNo
          : asking
            ? question(c, asking, c.products.find((p) => p.id === ref.current.draft.productId))
            : ref.current.identity == null
              ? t.ask.worker()
              : t.speakEntry;
        result = { speech: `${t.didntHear} ${q}`, done: false, progressed: false };
        setMessage({ tone: 'error', text: result.speech });
      } else if (handOffPurchase(text)) {
        addTurn('me', text);
        if (alive()) setPhase('idle');
        return; // the Store's purchase card (WorkerPurchase) takes the sentence from here
      } else {
        addTurn('me', text);
        const plain = await aiEntryText(text); // loose speech → a sentence the rules read (or null)
        if (!alive()) return;
        result = handleText(plain ?? text, text);
      }
      misses = result.progressed ? 0 : misses + 1;
      const stuck = !result.done && misses >= MAX_MISSES;
      if (stuck) setMessage({ tone: 'info', text: t.giveUp });
      if (!(await say(stuck ? t.giveUp : result.speech, token))) return;
      if (result.done || stuck) break;
    }
    if (alive()) setPhase('idle');
  };

  /** A non-voice step (keypad, buttons): speak the result; keep listening only if asked. */
  const runStep = async (fn, { voice = false } = {}) => {
    const token = ++ref.current.token;
    ref.current.voiceMode = voice;
    setAutoUntil(null);
    stopAll();
    const result = fn();
    if (!(await say(result.speech, token))) return;
    if (!result.done && voice && micSupported) startVoice();
    else setPhase('idle');
  };

  // ---------- public API ----------
  const toggleMic = () => (phase === 'idle' ? startVoice() : cancel());

  const pickWorker = (workerId, opts) =>
    runStep(() => {
      const c = ctx();
      setIdentity(workerId);
      resetEntry();
      setOutcome(null);
      const w = c.workers.find((x) => x.id === workerId);
      const text = `${c.t.greeting(localName(w, c.lang), w.id)}। ${c.t.speakEntry}।`;
      setMessage({ tone: 'info', text });
      return { speech: text, done: false }; // then just listen for the entry
    }, opts);

  const changeWorker = () => {
    cancel();
    setIdentity(null);
    resetEntry();
    setOutcome(null);
    setMessage(null);
    setTranscript('');
    setTurns([]);
  };

  /** "Undo" on the latest entry: the same read-back → हाँ path as saying "पिछली एंट्री रद्द करो". */
  const undoLast = (opts) =>
    runStep(() => {
      const c = ctx();
      setOutcome(null);
      setDraft({ ...EMPTY, intent: 'reversal', reason: (VOICE[c.lang] ?? VOICE.hi).undoReason, raw: ['[undo]'] });
      return evaluate();
    }, opts);

  /** Keypad: a whole draft at once, then the same evaluate → read-back path. */
  const submitDraft = (fields) =>
    runStep(() => {
      setOutcome(null);
      setDraft(settle({ ...EMPTY, ...fields, raw: [fields.rawLabel ?? '[keypad]'] }, ctx().products));
      return evaluate();
    });

  /** Yes/No buttons under the read-back. */
  const answer = (yesNo, opts) => runStep(() => handleAnswer(yesNo), opts);

  const newEntry = () => {
    cancel();
    resetEntry();
    setOutcome(null);
    setMessage(null);
    setTranscript('');
  };

  useEffect(
    () => () => {
      ref.current.token += 1;
      stopAll();
    },
    [],
  );

  return {
    phase,
    identity,
    draft,
    asking,
    pending,
    outcome,
    transcript,
    message,
    toggleMic,
    pickWorker,
    changeWorker,
    submitDraft,
    answer,
    turns,
    autoUntil,
    autoSaveMs: AUTO_SAVE_MS,
    undoLast,
    handleTyped: (text, opts) => runStep(() => (addTurn('me', text), handleText(text)), opts),
    finishSpeaking: finishListening, // the "हो गया / Done" button
    newEntry,
  };
}
