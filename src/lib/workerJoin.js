// Worker self sign-up, owner approval and roles — pure helpers for the browser AND the server.
//
// A worker row in setup may now carry (all optional, so older rows keep working):
//   status:        'pending' (signed up on a phone, waiting for the owner) | 'approved' | 'rejected'
//                  — missing means approved (every worker the owner added before this feature).
//   stages:        ['productId/stageId', …] — the worker's line of work. Missing/empty = all stages.
//   role:          'worker' | 'supervisor' | 'store' — missing means 'worker'. Only the owner sets it.
//   requestedRole: the role the worker asked for at sign-up (the owner decides).
//   joinedAt:      when they signed up.
//
// Entries a pending worker makes are saved with `held: true`. They stay in the ledger (nothing is
// lost) but are not counted in stock or wages until the owner approves the worker, which appends
// one owner-only ledger event: { type: 'worker-approve', workerId: 0, payee: <worker id> }.

export const ROLES = ['worker', 'supervisor', 'store'];
export const DEFAULT_JOIN_CODE = '4321';
export const JOIN_CODE_RE = /^\d{4,8}$/;

export const roleOf = (worker) => (ROLES.includes(worker?.role) ? worker.role : 'worker');
export const isPending = (worker) => worker?.status === 'pending';
export const isRejected = (worker) => worker?.status === 'rejected';
/** Can buy raw material by voice from the worker screen. */
export const canPurchase = (worker) => !isPending(worker) && !isRejected(worker) && ['store', 'supervisor'].includes(roleOf(worker));
/** Can confirm a Store person's purchases (and add the rate). */
export const canConfirmPurchases = (worker) => !isPending(worker) && !isRejected(worker) && roleOf(worker) === 'supervisor';
/** Purchases a Store person makes wait for the owner or a supervisor. */
export const purchaseNeedsCheck = (worker) => roleOf(worker) === 'store';

export const stageKey = (productId, stageId) => `${productId}/${stageId}`;

/** Worker ids the owner approved in the ledger. */
export function approvedInLedger(ledger) {
  const ids = new Set();
  for (const e of ledger ?? []) if (e.type === 'worker-approve' && Number.isInteger(e.payee)) ids.add(e.payee);
  return ids;
}

/** Entries saved while their worker was waiting for approval, and still not approved. */
export function heldEvents(ledger) {
  const ok = approvedInLedger(ledger);
  return (ledger ?? []).filter((e) => e.held && !ok.has(e.workerId));
}

/** Workers that signed up and wait for the owner. */
export const pendingWorkers = (workers) => (workers ?? []).filter(isPending);

/** The worker's own stages as [{ productId, stageId, product, stage }] (only ones that still exist), or null = all. */
export function ownStages(worker, products) {
  const keys = Array.isArray(worker?.stages) ? worker.stages : [];
  if (!keys.length) return null;
  const out = [];
  for (const p of products ?? []) {
    for (const s of p.stages ?? []) {
      if (keys.includes(stageKey(p.id, s.id))) out.push({ productId: p.id, stageId: s.id, product: p, stage: s });
    }
  }
  return out.length ? out : null;
}

const nameIn = (thing, lang) => {
  const n = thing?.name ?? thing;
  if (typeof n === 'string') return n;
  return n?.[lang] || n?.en || n?.hi || '';
};

/** "कटाई, सिलाई" — a worker's stages in words (unique names). */
export function stagesText(worker, products, lang = 'hi') {
  const mine = ownStages(worker, products);
  if (!mine) return '';
  return [...new Set(mine.map((m) => nameIn(m.stage, lang)).filter(Boolean))].join(', ');
}

/** Same-script-free spelling key: "शाह यार्न" and "Shah Yarn" both → "syrn". */
const DEV = {
  क: 'k', ख: 'k', ग: 'g', घ: 'g', ङ: 'n', च: 'c', छ: 'c', ज: 'j', झ: 'j', ञ: 'n', ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n',
  त: 't', थ: 't', द: 'd', ध: 'd', न: 'n', प: 'p', फ: 'f', ब: 'b', भ: 'b', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 's',
  ष: 's', स: 's', ह: '', ळ: 'l', 'ं': 'n', 'ः': '', ऋ: 'r',
};
export function skeleton(text) {
  let s = String(text ?? '').normalize('NFC').replace(/़/g, '').toLowerCase();
  s = [...s].map((ch) => (ch in DEV ? DEV[ch] : /[ऀ-ॿ]/.test(ch) ? '' : ch)).join('');
  s = s.replace(/sh/g, 's').replace(/ch/g, 'c').replace(/ph/g, 'f').replace(/[wv]/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/x/g, 'ks');
  s = s.replace(/h/g, '').replace(/[aeiou]/g, '').replace(/[^a-z0-9]/g, '');
  return s.replace(/(.)\1+/g, '$1');
}

/** An existing worker whose name sounds like this one (to link an old worker on a new phone). */
export function findWorkerByName(workers, name) {
  const k = skeleton(name);
  if (k.length < 2) return null;
  return (
    (workers ?? []).find((w) => !isRejected(w) && [w.name?.hi, w.name?.en, ...(w.aliases ?? [])].some((n) => n && skeleton(n) === k)) ?? null
  );
}

/** Next free worker id. */
export const nextWorkerId = (workers) => Math.max(0, ...(workers ?? []).map((w) => Number(w.id) || 0)) + 1;

/** The setup row for a new sign-up. */
export function signupWorker({ name, stages, requestedRole }, workers, now = Date.now()) {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const latin = /^[\x20-\x7E]+$/.test(clean);
  return {
    id: nextWorkerId(workers),
    name: { hi: clean, en: latin ? clean : '' },
    aliases: [],
    status: 'pending',
    role: 'worker',
    requestedRole: ROLES.includes(requestedRole) && requestedRole !== 'worker' ? requestedRole : null,
    stages: [...new Set((stages ?? []).filter((k) => typeof k === 'string' && k.includes('/')))].slice(0, 30),
    joinedAt: now,
  };
}

/** Check a sign-up body. Returns an error code or null. */
export function checkSignup(body, products) {
  const name = String(body?.name ?? '').trim();
  if (name.length < 2 || name.length > 60) return 'bad-name';
  const keys = new Set((products ?? []).flatMap((p) => (p.stages ?? []).map((s) => stageKey(p.id, s.id))));
  const stages = Array.isArray(body?.stages) ? body.stages : [];
  if (stages.some((k) => !keys.has(k))) return 'unknown-stage';
  const role = body?.requestedRole ?? 'worker';
  if (!ROLES.includes(role)) return 'bad-role';
  if (!stages.length && role === 'worker') return 'no-stage';
  return null;
}

// ---------------------------------------------------------------- owner approval by voice
const vnorm = (t) => String(t ?? '').normalize('NFC').replace(/़/g, '').replace(/ँ/g, 'ं').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
const V_YES = new Set(['हां', 'हा', 'जी', 'हांजी', 'ठीक', 'सही', 'बिल्कुल', 'बिलकुल', 'yes', 'haan', 'han', 'ha', 'ok', 'okay', 'theek', 'thik', 'sure', 'ji', 'ओके']);
const V_NO = new Set(['नहीं', 'नही', 'ना', 'मत', 'no', 'nahi', 'nahin', 'not', 'नो']);
const V_MINE = new Set(['मेरा', 'मेरी', 'मेरे', 'हमारा', 'हमारी', 'mera', 'meri', 'mere', 'hamara', 'my', 'our', 'mine']);
const V_APPROVE = new Set(['approve', 'approved', 'अप्रूव', 'मंजूर', 'मंजूरी', 'manjur', 'manzoor', 'manjoor', 'accept', 'स्वीकार', 'पास']);
const V_WORKER = new Set(['worker', 'workers', 'वर्कर', 'कारीगर', 'karigar', 'मजदूर', 'mazdoor', 'आदमी', 'staff']);

/**
 * The owner answering "नया कारीगर … मंज़ूर करें?" — or saying "रमेश को approve करो" any time.
 * focusId: the worker we just asked about (a bare "हाँ" is enough then).
 * Returns null (not about approval) | { approve: id } | { reject: id } | { ask: [workers] }.
 */
export function approvalReply(text, workers, focusId = null) {
  const waiting = pendingWorkers(workers);
  if (!waiting.length) return null;
  const tokens = vnorm(text);
  const has = (set) => tokens.some((t) => set.has(t));
  const named = waiting.filter((w) => [w.name?.hi, w.name?.en].filter(Boolean).some((n) => {
    const k = skeleton(n);
    return k.length >= 2 && tokens.some((t, i) => skeleton(t) === k || skeleton(`${t} ${tokens[i + 1] ?? ''}`) === k);
  }));
  const yes = has(V_YES) || has(V_MINE) || has(V_APPROVE);
  const no = has(V_NO) && !has(V_MINE) && !has(V_APPROVE);
  const focus = waiting.find((w) => w.id === focusId) ?? null;
  const about = named.length === 1 ? named[0] : focus;
  if (focus && tokens.length <= 8) {
    if (no) return { reject: (about ?? focus).id };
    if (yes) return { approve: (about ?? focus).id };
  }
  if (!(has(V_APPROVE) || (has(V_WORKER) && (has(V_MINE) || yes)))) return null;
  if (no) return about ? { reject: about.id } : null;
  if (named.length === 1) return { approve: named[0].id };
  if (waiting.length === 1) return { approve: waiting[0].id };
  return { ask: named.length ? named : waiting };
}
