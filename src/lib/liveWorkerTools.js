// The worker's Gemini Live tools. Gemini understands the talk; these functions DO the work, and every
// save goes through the same checks as the old flow (validate.js): Gemini can never save a wrong
// count — a refused tool call comes back with the reason in plain Hindi, and Gemini asks again.
import { findDuplicate, lastReversible, validateReceive, validateReversal, validateWork, workableProducts } from './validate.js';
import { STRINGS, localName } from './i18n.js';
import { VOICE } from './voiceStrings.js';
import { reversalKeepsStock } from './business.js';
import { hasSizes, needsSize, parseSize, resolveSize, sizeLabel, sizeList } from './sizes.js';
import { doubtOf, todayTally } from './workerStats.js';
import { ownStages } from './workerJoin.js';
import { taskProgressSpeech } from './voiceTask.js';

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/़/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
const words = (x) => [x?.name?.hi, x?.name?.en, x?.id, ...(x?.keywords ?? [])].filter(Boolean).map(norm);
const int = (v) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Math.round(Number(v)) : NaN);

/** The design the worker meant: by code ("7", "डिज़ाइन 7"), name or keyword. */
export function findProduct(products, said) {
  if (products.length === 1 && (said == null || said === '')) return products[0];
  const s = norm(said).replace(/^(design|डिजाइन|डिज़ाइन)\s*/, '');
  if (!s) return null;
  return (
    products.find((p) => norm(p.code) === s || norm(p.id) === s) ??
    products.find((p) => words(p).includes(s)) ??
    (() => {
      const hits = products.filter((p) => words(p).some((w) => w.length >= 3 && (s.includes(w) || w.includes(s))));
      return hits.length === 1 ? hits[0] : null;
    })()
  );
}

/** A stage of this design by any of its names; null if the design has no such stage. */
export function findStage(product, said) {
  const s = norm(said);
  if (!product || !s) return null;
  return product.stages.find((x) => words(x).includes(s)) ?? product.stages.find((x) => words(x).some((w) => w.length >= 3 && (s.includes(w) || w.includes(s)))) ?? null;
}

const designLabel = (t, p, lang) => (p?.code ? t.designCode(p.code) : localName(p, lang));

/** The catalog in the instruction: every design, its stages in order, its sizes. */
function catalogText(products, mine, lang) {
  return products
    .map((p) => {
      const stages = p.stages.map((s) => `${localName(s, lang)}${s.name?.en && lang !== 'en' ? ` (${s.name.en})` : ''}`).join(' → ');
      const sizes = hasSizes(p) ? ` | sizes: ${sizeList(p).map((z) => z.label).join(', ')}` : '';
      return `- design ${p.code ?? p.id}: ${p.name?.hi ?? ''} / ${p.name?.en ?? ''} | stages: ${stages}${sizes}`;
    })
    .concat(mine ? [`THIS WORKER does only: ${mine.map((m) => `design ${m.product.code ?? m.product.id} ${localName(m.stage, lang)}`).join(', ')}`] : [])
    .join('\n');
}

export function workerSystem({ worker, products, lang = 'hi', mine = null }) {
  const name = localName(worker, lang) || `#${worker?.id}`;
  return [
    `You are the voice helper of a small Indian textile factory app (KaamTrack). You are talking with worker ${name} (#${worker?.id}) on their phone.`,
    lang === 'en'
      ? 'Speak simple, warm English. Very short: one or two sentences.'
      : 'Speak simple, warm, everyday Hindi (the worker may use Hinglish; answer in Hindi). Very short: one or two sentences. Use Hindi number words naturally.',
    'Your job: record the work they did. Workers speak fast and speech may be unclear: understand the meaning across the WHOLE conversation (they may give design, stage and count in different sentences). "सी पीस"/"सीपीस" means सौ पीस (100).',
    'Pieces they FINISHED at a stage → call record_work. Pieces they GOT from the previous stage (मिले, आए, receive) → call record_receive. As soon as you know design, stage and count, call the tool — do not read it back first and do not ask "सही है?".',
    'If something is missing, ask for ONLY that, in one short question (e.g. "कौन सा डिज़ाइन?"). If rejected/ख़राब pieces are said, a short reason is needed: ask for it.',
    'If they name a stage the design does not have, say so plainly ("डिज़ाइन 7 में कटाई नहीं होती") and name that design\'s stages.',
    'Every tool answers ok:true or ok:false with "problem". On ok:false tell the worker the problem in simple words and ask what to change. NEVER say it is saved unless the tool said ok:true.',
    'After ok:true say in one short line what was saved (design, stage, count) using the tool\'s "said" text. If the worker then says it was wrong ("नहीं, 80 थे", "गलत हो गया"), call undo_last, then record the right one.',
    'Sales, orders, purchases and payments are not for this mic: say the owner or store handles them. Do not chat about other topics.',
    'DESIGNS:',
    catalogText(products, mine, lang),
  ].join('\n');
}

const S = { type: 'STRING' };
const N = { type: 'INTEGER' };
export const WORKER_TOOLS = [
  {
    name: 'record_work',
    description: 'Save pieces the worker finished at one stage of one design. The app checks the count and refuses wrong entries.',
    parameters: {
      type: 'OBJECT',
      properties: {
        design: { ...S, description: 'design code (e.g. "7") or name' },
        stage: { ...S, description: 'stage name, e.g. बुनाई' },
        good: { ...N, description: 'good pieces finished' },
        rejected: { ...N, description: 'rejected / ख़राब pieces (0 if none)' },
        reason: { ...S, description: 'short reason for rejects' },
        size: { ...S, description: 'size, only for designs with sizes' },
        confirm_duplicate: { type: 'BOOLEAN', description: 'true only after the worker confirmed a repeated entry' },
      },
      required: ['design', 'stage', 'good'],
    },
  },
  {
    name: 'record_receive',
    description: 'Save pieces the worker RECEIVED from the previous stage (handover).',
    parameters: { type: 'OBJECT', properties: { design: S, stage: S, received: N }, required: ['design', 'stage', 'received'] },
  },
  {
    name: 'undo_last',
    description: "Cancel the worker's last entry today (when they say it was wrong).",
    parameters: { type: 'OBJECT', properties: { reason: S } },
  },
  {
    name: 'today_summary',
    description: 'How many pieces this worker has done today.',
    parameters: { type: 'OBJECT', properties: {} },
  },
];

/**
 * The tool runner. getState() → latest store state; appendEvent(e) saves; heard() → the worker's
 * own last words (kept in the entry, for the owner's audit).
 */
export function makeWorkerTools({ getState, workerId, appendEvent, lang = 'hi', heard = () => '' }) {
  const t = STRINGS[lang] ?? STRINGS.hi;
  const v = VOICE[lang] ?? VOICE.hi;
  const ctx = () => {
    const st = getState();
    return { ...st, products: workableProducts(st.products) };
  };
  const raw = () => `[Gemini Live] ${String(heard() ?? '').slice(0, 300)}`.trim();

  const pick = (c, args, intent) => {
    const product = findProduct(c.products, args.design);
    if (!product) return { problem: `${args.design ? t.unknownDesign?.(args.design) ?? 'यह डिज़ाइन नहीं मिला।' : 'कौन सा डिज़ाइन?'} Designs: ${c.products.map((p) => p.code ?? localName(p, lang)).join(', ')}` };
    const stage = findStage(product, args.stage);
    if (!stage) {
      const list = product.stages.map((s) => localName(s, lang)).join(', ');
      return { problem: args.stage ? `${v.stageNotOnDesign(designLabel(t, product, lang), args.stage)} ${list}` : `कौन सा काम? ${list}` };
    }
    const mine = ownStages(c.workers?.find((w) => w.id === workerId), c.products);
    if (mine && !mine.some((m) => m.productId === product.id && m.stageId === stage.id)) {
      return { problem: `${v.notYourStage} ${mine.map((m) => `${designLabel(t, m.product, lang)} ${localName(m.stage, lang)}`).join(', ')}` };
    }
    if (intent === 'receive' && product.stages[0]?.id === stage.id) return { problem: t.firstStage(localName(stage, lang)) };
    return { product, stage };
  };

  const recordWork = (args) => {
    const c = ctx();
    const p = pick(c, args, 'work');
    if (p.problem) return { ok: false, problem: p.problem };
    const { product, stage } = p;
    const stageName = localName(stage, lang);
    const good = int(args.good);
    const rejected = int(args.rejected) ?? 0;
    if (!Number.isInteger(good) || good < 0 || !Number.isInteger(rejected) || rejected < 0 || good + rejected <= 0) return { ok: false, problem: v.zeroCount };
    if (rejected > 0 && !String(args.reason ?? '').trim()) return { ok: false, problem: 'ख़राब पीस का कारण बताइए।' };
    let sizeId = null;
    if (needsSize(product, stage.id)) {
      const hit = args.size ? parseSize(String(args.size), product, { asked: true }) : null;
      sizeId = hit ? resolveSize(product, hit.canon) : null;
      if (!sizeId) return { ok: false, problem: `कौन सा साइज़? ${sizeList(product).map((z) => z.label).join(', ')}` };
    }
    const entry = { workerId, productId: product.id, stageId: stage.id, good, rejected, reason: rejected > 0 ? String(args.reason).trim().slice(0, 80) : '', ...(sizeId ? { sizeId } : {}) };
    const check = validateWork(entry, c);
    if (!check.ok) {
      if (check.code === 'exceeds') return { ok: false, problem: t.notEnough(stageName, check.available) + (check.awaiting > 0 ? t.notEnoughAwaiting(check.awaiting) : ''), available: check.available };
      if (check.code === 'bad-count') return { ok: false, problem: v.zeroCount };
      return { ok: false, problem: t.invalidCount };
    }
    const duplicate = findDuplicate(entry, c.ledger);
    if (duplicate && !args.confirm_duplicate) return { ok: false, problem: t.duplicateQuestion, needs: 'confirm_duplicate' };
    const doubt = doubtOf(entry, c.ledger);
    const flag = doubt ? { ...doubt } : duplicate ? { code: 'duplicate' } : null;
    const saved = appendEvent({ type: 'work', ...entry, ...(flag ? { flag } : {}), raw: raw() });
    if (saved === undefined && getState().ledger.length === c.ledger.length) return { ok: false, problem: 'एंट्री सेव नहीं हुई, दोबारा बोलिए।' };
    const after = getState();
    const tally = todayTally(after.ledger, c.products, workerId);
    let progress = '';
    try {
      progress = taskProgressSpeech({ ...entry, type: 'work', ts: Date.now() }, after, lang === 'en' ? 'en' : 'hi') || '';
    } catch {
      progress = '';
    }
    const said = `${designLabel(t, product, lang)}${sizeId ? ` (${sizeLabel(product, sizeId)})` : ''}, ${stageName}, ${good} पीस${rejected ? `, ${rejected} ख़राब` : ''}`;
    return { ok: true, said, today_total: tally.good, ...(flag ? { note: v.flaggedSaved } : {}), ...(progress ? { task: progress } : {}) };
  };

  const recordReceive = (args) => {
    const c = ctx();
    const p = pick(c, args, 'receive');
    if (p.problem) return { ok: false, problem: p.problem };
    const { product, stage } = p;
    const stageName = localName(stage, lang);
    const received = int(args.received);
    const entry = { workerId, productId: product.id, stageId: stage.id, received };
    const check = validateReceive(entry, c);
    if (!check.ok) {
      if (check.code === 'first-stage') return { ok: false, problem: t.firstStage(stageName) };
      if (check.code === 'over-receive') return { ok: false, problem: t.overReceive(stageName, check.awaiting), waiting: check.awaiting };
      if (check.code === 'bad-count') return { ok: false, problem: v.zeroCount };
      return { ok: false, problem: t.invalidCount };
    }
    appendEvent({ type: 'receive', ...entry, sent: check.sent, shortfall: check.shortfall, settles: check.settles, raw: raw() });
    return { ok: true, said: `${designLabel(t, product, lang)}, ${stageName}, ${received} पीस मिले`, ...(check.shortfall ? { shortfall: check.shortfall } : {}) };
  };

  const undoLast = (args) => {
    const c = ctx();
    const target = lastReversible(c.ledger, workerId);
    if (!target) return { ok: false, problem: t.nothingToReverse };
    if (target.type !== 'sale' && (!validateReversal(target, c.ledger, c.products).ok || !reversalKeepsStock(target, c))) return { ok: false, problem: t.cannotReverse };
    appendEvent({ type: 'reversal', workerId, reverses: target.id, productId: target.productId, stageId: target.stageId, reason: String(args.reason ?? '').trim().slice(0, 80) || v.undoReason, raw: raw() });
    const product = c.products.find((x) => x.id === target.productId);
    const what = target.type === 'work' ? `${target.good} पीस` : target.type === 'receive' ? `${target.received} पीस मिले` : '';
    return { ok: true, said: `${designLabel(t, product, lang) ?? ''} ${localName(target.stageName, lang) ?? ''} ${what} रद्द`.replace(/\s+/g, ' ').trim() };
  };

  const today = () => {
    const c = ctx();
    const tally = todayTally(c.ledger, c.products, workerId);
    return { ok: true, today_good: tally.good, today_rejected: tally.rejected ?? 0 };
  };

  return async (name, args = {}) => {
    if (name === 'record_work') return recordWork(args);
    if (name === 'record_receive') return recordReceive(args);
    if (name === 'undo_last') return undoLast(args);
    if (name === 'today_summary') return today();
    return { ok: false, problem: `unknown tool ${name}` };
  };
}
