// DEMO MODE ONLY — a big, realistic factory for the video / judges.
// 12 designs (sarees, kurtas, dupattas, lehenga), 40 workers, ~3 weeks of ledger history,
// raw-material purchases, owner-entered sales and orders in every state.
// Pure (no React, no DOM). Never sent to the server: demo mode keeps everything in this browser.
import { REJECT_REASONS } from '../data/products.js';
import { settleReceipt, stageBalances } from '../lib/validate.js';
import { stampEvent } from '../lib/ledgerShape.js';

// Seeded random so every reset gives the same factory (a stable video take).
function rng(seed = 20261129) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- stages ----------
const ST = {
  weave: [{ hi: 'बुनाई', en: 'Weaving' }, ['बुनना', 'करघा', 'weaving', 'weave', 'loom', 'bunai', 'bunaai']],
  grey: [{ hi: 'ग्रे चेकिंग', en: 'Grey checking' }, ['ग्रे', 'चेकिंग', 'grey', 'gray', 'checking']],
  dye: [{ hi: 'रंगाई', en: 'Dyeing' }, ['रंगायी', 'रंग', 'डाइंग', 'dyeing', 'dying', 'dye', 'rangai']],
  print: [{ hi: 'छपाई', en: 'Printing' }, ['प्रिंट', 'प्रिंटिंग', 'print', 'printing', 'chhapai']],
  tie: [{ hi: 'बांधनी', en: 'Tie & dye' }, ['बंधेज', 'बांधना', 'tie', 'bandhani', 'bandhej']],
  hand: [{ hi: 'कढ़ाई', en: 'Hand-work' }, ['हैंडवर्क', 'ज़री', 'जरी', 'embroidery', 'handwork', 'hand work', 'zari', 'kadhai']],
  chikan: [{ hi: 'चिकनकारी', en: 'Chikankari' }, ['चिकन', 'chikan', 'chikankari', 'कढ़ाई', 'embroidery']],
  cut: [{ hi: 'कटाई', en: 'Cutting' }, ['कटिंग', 'कट', 'cutting', 'cut', 'katai']],
  stitch: [{ hi: 'सिलाई', en: 'Stitching' }, ['सिलायी', 'स्टिचिंग', 'stitching', 'stitch', 'sewing', 'silai']],
  wash: [{ hi: 'धुलाई', en: 'Washing' }, ['धोना', 'वॉश', 'wash', 'washing', 'dhulai']],
  press: [{ hi: 'प्रेस', en: 'Ironing' }, ['इस्त्री', 'ironing', 'iron', 'press', 'pressing']],
  finish: [{ hi: 'फिनिशिंग', en: 'Finishing' }, ['फिनिश', 'finishing', 'finish']],
  qc: [{ hi: 'क्यूसी', en: 'QC' }, ['qc', 'क्वालिटी', 'quality', 'जाँच', 'जांच', 'kyusi']],
  pack: [{ hi: 'पैकिंग', en: 'Packing' }, ['पैक', 'packing', 'pack']],
};
const RATES = { weave: 120, grey: 5, dye: 25, print: 18, tie: 30, hand: 60, chikan: 90, cut: 3, stitch: 8, wash: 2, press: 1.5, finish: 10, qc: 4, pack: 3 };

// The two original designs keep their ids and stage ids, so the voice tests and examples still match.
const KEEP_IDS = {
  'p-saree': { weave: 's-weave', grey: 's-grey', dye: 's-dye', hand: 's-hand', finish: 's-finish', qc: 's-qc', pack: 's-pack' },
  'p-kurta': { cut: 'k-cut', stitch: 'k-stitch', press: 'k-press', pack: 'k-pack' },
};

// code, id, hi, en, keywords, stages, target, price, opening, maturity (how far production has gone)
const DESIGNS = [
  ['7', 'p-saree', 'बनारसी सिल्क साड़ी', 'Banarasi Silk Saree', ['बनारसी', 'banarasi'], ['weave', 'grey', 'dye', 'hand', 'finish', 'qc', 'pack'], 400, 4500, 40, 0.55],
  ['3', 'p-kurta', 'कॉटन कुर्ता', 'Cotton Kurta', ['कुर्ता', 'कुर्ते', 'kurta', 'kurtas'], ['cut', 'stitch', 'press', 'pack'], 900, 650, 60, 0.7],
  ['11', 'p-kanji', 'कांजीवरम साड़ी', 'Kanjivaram Saree', ['कांजीवरम', 'कांजीवरम्', 'kanjivaram', 'kanchipuram'], ['weave', 'dye', 'hand', 'finish', 'qc', 'pack'], 150, 6800, 12, 0.85],
  ['14', 'p-chanderi', 'चंदेरी साड़ी', 'Chanderi Saree', ['चंदेरी', 'chanderi'], ['weave', 'dye', 'finish', 'pack'], 300, 2200, 25, 0.9],
  ['18', 'p-georgette', 'जॉर्जेट प्रिंटेड साड़ी', 'Georgette Printed Saree', ['जॉर्जेट', 'georgette'], ['print', 'finish', 'qc', 'pack'], 500, 1400, 80, 0.75],
  ['21', 'p-bandhani', 'बांधनी दुपट्टा', 'Bandhani Dupatta', ['दुपट्टा', 'dupatta', 'chunri'], ['tie', 'dye', 'finish', 'pack'], 600, 550, 100, 0.6],
  ['24', 'p-chikan', 'लखनवी चिकन कुर्ता', 'Lucknowi Chikan Kurta', ['चिकन', 'लखनवी', 'chikan', 'lucknowi'], ['cut', 'stitch', 'chikan', 'wash', 'press', 'pack'], 350, 1250, 20, 0.45],
  ['27', 'p-patola', 'पटोला साड़ी', 'Patola Saree', ['पटोला', 'patola'], ['weave', 'dye', 'finish', 'qc', 'pack'], 80, 9500, 5, 0.35],
  ['31', 'p-tussar', 'टसर सिल्क साड़ी', 'Tussar Silk Saree', ['टसर', 'tussar', 'tasar'], ['weave', 'grey', 'dye', 'finish', 'pack'], 200, 3200, 15, 0.65],
  ['35', 'p-organza', 'ऑर्गेंज़ा साड़ी', 'Organza Saree', ['ऑर्गेंज़ा', 'ऑर्गेंजा', 'organza'], ['weave', 'hand', 'finish', 'qc', 'pack'], 250, 2600, 18, 0.5],
  ['38', 'p-cdupatta', 'कॉटन दुपट्टा', 'Cotton Dupatta', ['कॉटन दुपट्टा', 'cotton dupatta'], ['print', 'press', 'pack'], 800, 300, 150, 0.8],
  ['45', 'p-lehenga', 'लहंगा चोली', 'Lehenga Choli', ['लहंगा', 'लेहंगा', 'lehenga', 'choli'], ['cut', 'stitch', 'hand', 'finish', 'pack'], 120, 7800, 6, 0.3],
];

// Raw material per piece (stage where it is used). Item + unit match the purchase rows.
const ITEMS = {
  silk: ['रेशम धागा / Silk yarn', 'kg'],
  zari: ['ज़री / Zari thread', 'kg'],
  dye: ['रंग / Dye', 'kg'],
  cotton: ['कॉटन कपड़ा / Cotton fabric', 'meter'],
  thread: ['सिलाई धागा / Sewing thread', 'roll'],
  box: ['पैकिंग डिब्बे / Packing boxes', 'piece'],
  poly: ['पॉली बैग / Poly bags', 'piece'],
  tussar: ['टसर धागा / Tussar yarn', 'kg'],
  chanderi: ['चंदेरी धागा / Chanderi yarn', 'kg'],
  georgette: ['जॉर्जेट कपड़ा / Georgette fabric', 'meter'],
  ink: ['प्रिंटिंग इंक / Printing ink', 'litre'],
  mulmul: ['मलमल कपड़ा / Mulmul fabric', 'meter'],
  organza: ['ऑर्गेंज़ा कपड़ा / Organza fabric', 'meter'],
  base: ['कॉटन मलमल / Bandhani base', 'meter'],
  lace: ['लेस और बॉर्डर / Lace & border', 'roll'],
  patola: ['पटोला रेशम / Patola silk yarn', 'kg'],
};
const RECIPES = {
  'p-saree': [['silk', 0.5, 'weave'], ['zari', 0.05, 'weave'], ['dye', 0.1, 'dye'], ['box', 1, 'pack']],
  'p-kurta': [['cotton', 2.25, 'cut'], ['thread', 0.2, 'stitch'], ['box', 1, 'pack']],
  'p-kanji': [['silk', 0.6, 'weave'], ['zari', 0.08, 'hand'], ['dye', 0.1, 'dye'], ['box', 1, 'pack']],
  'p-chanderi': [['chanderi', 0.3, 'weave'], ['dye', 0.08, 'dye'], ['box', 1, 'pack']],
  'p-georgette': [['georgette', 5.5, 'print'], ['ink', 0.05, 'print'], ['box', 1, 'pack']],
  'p-bandhani': [['base', 2.5, 'tie'], ['dye', 0.04, 'dye'], ['poly', 1, 'pack']],
  'p-chikan': [['mulmul', 2.5, 'cut'], ['thread', 0.15, 'stitch'], ['poly', 1, 'pack']],
  'p-patola': [['patola', 0.6, 'weave'], ['dye', 0.12, 'dye'], ['box', 1, 'pack']],
  'p-tussar': [['tussar', 0.45, 'weave'], ['dye', 0.1, 'dye'], ['box', 1, 'pack']],
  'p-organza': [['organza', 5.5, 'weave'], ['zari', 0.03, 'hand'], ['box', 1, 'pack']],
  'p-cdupatta': [['cotton', 2.2, 'print'], ['ink', 0.02, 'print'], ['poly', 1, 'pack']],
  'p-lehenga': [['georgette', 6, 'cut'], ['thread', 0.3, 'stitch'], ['lace', 0.25, 'hand'], ['box', 1, 'pack']],
};

const stageIdOf = (pid, k) => KEEP_IDS[pid]?.[k] ?? `${pid}-${k}`;

export function demoProducts() {
  return DESIGNS.map(([code, id, hi, en, keywords, stages, targetQty, price, openingStock]) => ({
    id,
    code,
    name: { hi, en },
    keywords,
    targetQty,
    price,
    openingStock,
    stages: stages.map((k) => ({ id: stageIdOf(id, k), name: { ...ST[k][0] }, keywords: [...ST[k][1]], rate: RATES[k] })),
    materials: (RECIPES[id] ?? []).map(([key, perPiece, st], i) => ({
      id: `m-${id}-${i}`,
      item: ITEMS[key][0],
      unit: ITEMS[key][1],
      perPiece,
      stageId: stageIdOf(id, st),
    })),
  }));
}

// ---------- workers (40) ----------
const W = [
  [7, 'सुनीता', 'Sunita', ['सुनिता', 'sunita', 'sunitha']], [12, 'रमेश', 'Ramesh', ['ramesh', 'rameshji']],
  [15, 'सलमा', 'Salma', ['salma', 'सलमा जी']], [21, 'मोहन', 'Mohan', ['mohan']], [23, 'कविता', 'Kavita', ['kavita', 'kavitha']],
  [30, 'इमरान', 'Imran', ['imran', 'इमरान भाई']], [42, 'गीता', 'Geeta', ['geeta', 'gita', 'गिता']],
  [2, 'राजू', 'Raju', ['raju']], [4, 'शबाना', 'Shabana', ['shabana']], [5, 'अनिल', 'Anil', ['anil']],
  [9, 'पूजा', 'Pooja', ['pooja', 'puja']], [10, 'अशोक', 'Ashok', ['ashok']], [11, 'रुखसाना', 'Rukhsana', ['rukhsana']],
  [14, 'दिनेश', 'Dinesh', ['dinesh']], [16, 'मीना', 'Meena', ['meena']], [17, 'अकबर', 'Akbar', ['akbar']],
  [18, 'लक्ष्मी', 'Lakshmi', ['lakshmi', 'laxmi']], [19, 'संजय', 'Sanjay', ['sanjay']], [20, 'नसरीन', 'Nasreen', ['nasreen']],
  [22, 'विजय', 'Vijay', ['vijay']], [25, 'रेखा', 'Rekha', ['rekha']], [26, 'फ़ारूक़', 'Farooq', ['farooq', 'फारूक']],
  [27, 'सरिता', 'Sarita', ['sarita']], [28, 'गोपाल', 'Gopal', ['gopal']], [29, 'आयशा', 'Ayesha', ['ayesha', 'aisha']],
  [31, 'सुरेश', 'Suresh', ['suresh']], [32, 'ममता', 'Mamta', ['mamta']], [33, 'जावेद', 'Javed', ['javed']],
  [34, 'उषा', 'Usha', ['usha']], [36, 'प्रकाश', 'Prakash', ['prakash']], [37, 'ज़ीनत', 'Zeenat', ['zeenat', 'जीनत']],
  [39, 'हरीश', 'Harish', ['harish']], [40, 'सीमा', 'Seema', ['seema']], [41, 'रफ़ीक़', 'Rafiq', ['rafiq', 'रफीक']],
  [43, 'कमला', 'Kamla', ['kamla', 'kamala']], [44, 'मनोज', 'Manoj', ['manoj']], [46, 'शाहिद', 'Shahid', ['shahid']],
  [47, 'नीलम', 'Neelam', ['neelam']], [48, 'बबलू', 'Bablu', ['bablu']], [49, 'परवीन', 'Parveen', ['parveen']],
];
export const demoWorkers = () => W.map(([id, hi, en, aliases]) => ({ id, name: { hi, en }, aliases }));

// ---------- dates ----------
const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const dateStr = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dayOffset = (n, now) => dateStr(now + n * DAY);

/**
 * Working-hours timeline: 9:00–19:00 on each earlier day, and a busy "today" that ends just now,
 * so the dashboard's today numbers are alive whatever time the demo is recorded.
 * Returns (index, count) → timestamp; the last TODAY_SHARE of entries fall on today.
 */
const TODAY_SHARE = 0.05;
function timeline(days, now) {
  const today = new Date(now);
  const spans = [];
  for (let d = days - 1; d >= 1; d--) {
    const base = new Date(today.getFullYear(), today.getMonth(), today.getDate() - d);
    spans.push([new Date(base).setHours(9, 0, 0, 0), new Date(base).setHours(19, 0, 0, 0)]);
  }
  const total = spans.reduce((n, [a, b]) => n + (b - a), 0);
  const end = now - 3 * 60000;
  let start = Math.max(new Date(today).setHours(9, 0, 0, 0), end - 8 * 3600000);
  if (end - start < 2 * 3600000) start = Math.max(end - 3 * 3600000, spans.at(-1)[1] + 60000);
  return (i, count) => {
    const cut = Math.floor(count * (1 - TODAY_SHARE));
    if (i >= cut) return Math.round(start + ((i - cut + 0.5) / (count - cut)) * (end - start));
    let left = ((i + 0.5) / cut) * total;
    for (const [a, b] of spans) {
      if (left <= b - a) return Math.round(a + left);
      left -= b - a;
    }
    return spans.at(-1)[1];
  };
}

// ---------- the ledger ----------
function buildLedger(products, workers, rand, days, now) {
  const ledger = [];
  const events = [];
  let seq = 0;
  let disputesLeft = 3;
  let reversalsLeft = 2;
  const pick = (list) => list[Math.floor(rand() * list.length)];
  // Each design-stage has a small crew of 3 regular workers.
  const crew = new Map();
  products.forEach((p, pi) =>
    p.stages.forEach((s, si) => crew.set(s.id, [0, 1, 2].map((k) => workers[(pi * 7 + si * 3 + k * 13) % workers.length]))),
  );
  const push = (e) => {
    const ev = { ...e, id: `demo-e${seq}`, seq: seq++, raw: '[demo]' };
    events.push(ev);
    ledger.push(ev);
    return ev;
  };
  const finished = (p) => {
    const rows = stageBalances(ledger, p);
    return rows.at(-1).good;
  };
  const goal = new Map(DESIGNS.map((d) => [d[1], d[9]]));

  // Round-robin over designs so every day has work on every design.
  for (let round = 0; round < 400; round++) {
    let moved = false;
    for (const p of products) {
      const want = Math.round((goal.get(p.id) ?? 0.5) * p.targetQty);
      if (finished(p) >= want) continue;
      const rows = stageBalances(ledger, p);
      const moves = [
        ...rows.filter((r) => r.awaiting > 0).map((r) => ({ kind: 'receive', r })),
        ...rows.filter((r) => r.available > 0).map((r) => ({ kind: 'work', r })),
      ];
      if (!moves.length) continue;
      // Prefer moving pieces downstream so designs actually finish.
      moves.sort((a, b) => b.r.index - a.r.index);
      const { kind, r } = rand() < 0.65 ? moves[0] : pick(moves);
      const worker = pick(crew.get(r.stage.id));
      const base = { productId: p.id, stageId: r.stage.id, workerId: worker.id };
      moved = true;
      if (kind === 'receive') {
        const oldest = settleReceipt(ledger, p, r.index, r.awaiting).settles[0];
        let received = oldest.sent;
        if (disputesLeft > 0 && received > 12 && r.index >= 2 && rand() < 0.04) {
          received -= 2 + Math.floor(rand() * 3);
          disputesLeft -= 1;
        }
        push({ type: 'receive', ...base, received, ...settleReceipt(ledger, p, r.index, received) });
      } else {
        const size = r.index === 0 ? 10 + Math.floor(rand() * 30) : 8 + Math.floor(rand() * 35);
        const total = Math.min(r.available, size);
        const rejected = total > 10 && rand() < 0.22 ? 1 + Math.floor(rand() * 3) : 0;
        const reason = rejected ? pick(REJECT_REASONS).hi : '';
        const ev = push({ type: 'work', ...base, good: total - rejected, rejected, reason });
        // Occasionally a worker cancels a wrong entry right away and says it again.
        if (reversalsLeft > 0 && r.index === 0 && rand() < 0.02 && total > 15) {
          reversalsLeft -= 1;
          push({ type: 'reversal', workerId: worker.id, reverses: ev.id, reason: 'गलत गिनती', productId: p.id, stageId: r.stage.id });
          push({ type: 'work', ...base, good: total - rejected - 5, rejected, reason });
        }
      }
    }
    if (!moved) break;
  }

  // Top-up: every stage of every design ends with pieces ready to work on, so any entry a worker says in
  // the demo ("बुनाई के 50 पीस", "पैकिंग 20 पीस") is accepted instead of "सिर्फ 0 पीस बचे हैं".
  // Pieces really flow: the stage before works them and hands them over, and this stage receives them;
  // the first stage gets room by a bigger target. Finished stock (last stage's good) is unchanged.
  const READY = 80;
  const handOver = (p, i, n) => {
    for (let left = n; left > 0; ) {
      const chunk = Math.min(left, 25 + Math.floor(rand() * 16));
      const prev = p.stages[i - 1];
      push({ type: 'work', productId: p.id, stageId: prev.id, workerId: pick(crew.get(prev.id)).id, good: chunk, rejected: 0, reason: '' });
      push({ type: 'receive', productId: p.id, stageId: p.stages[i].id, workerId: pick(crew.get(p.stages[i].id)).id, received: chunk, ...settleReceipt(ledger, p, i, chunk) });
      left -= chunk;
    }
  };
  const ensure = (p, i, amount) => {
    const row = stageBalances(ledger, p)[i];
    const missing = amount - row.available;
    if (missing <= 0) return;
    if (i === 0) {
      p.targetQty += missing;
      return;
    }
    ensure(p, i - 1, missing); // the stage before must have them to hand over
    handOver(p, i, missing);
  };
  for (const p of products) for (let i = p.stages.length - 1; i >= 0; i--) ensure(p, i, READY);

  // Spread over working hours; the order (and so FIFO handover) is kept.
  const at = timeline(days, now);
  events.forEach((e, i) => {
    e.ts = at(i, events.length);
    delete e.seq;
  });
  return events;
}

// ---------- purchases, orders, sales ----------
const PARTIES = ['मेहता साड़ी भंडार', 'गुप्ता जी (दिल्ली)', 'शर्मा गारमेंट्स', 'अग्रवाल क्लॉथ हाउस', 'जैन ट्रेडर्स (सूरत)', 'Fabindia (Bengaluru)', 'कपूर बुटीक', 'Rana Ethnic (Jaipur)'];

// Who sold us what, when (days ago), at what rate. Quantities are worked out from what production
// used plus what is still to be made, so the stock page looks healthy — except zari, which is
// deliberately running low (so the owner sees one "running low" alert).
const SUPPLY = [
  [-20, 'वाराणसी सिल्क हाउस', 'silk', 4200], [-10, 'वाराणसी सिल्क हाउस', 'silk', 4300],
  [-20, 'सूरत ज़री सेंटर', 'zari', 9000], [-9, 'सूरत ज़री सेंटर', 'zari', 9200],
  [-19, 'कानपुर केमिकल्स', 'dye', 850], [-6, 'कानपुर केमिकल्स', 'dye', 870],
  [-18, 'अहमदाबाद कॉटन मिल', 'cotton', 120], [-5, 'अहमदाबाद कॉटन मिल', 'cotton', 118],
  [-18, 'अहमदाबाद कॉटन मिल', 'thread', 35], [-1, 'अहमदाबाद कॉटन मिल', 'thread', 36],
  [-16, 'भागलपुर टसर सप्लाई', 'tussar', 3600],
  [-15, 'चंदेरी हैंडलूम संघ', 'chanderi', 2100],
  [-14, 'सूरत सिंथेटिक्स', 'georgette', 95], [-4, 'सूरत सिंथेटिक्स', 'georgette', 98],
  [-13, 'कानपुर केमिकल्स', 'ink', 420],
  [-12, 'शर्मा पैकेजिंग', 'box', 18], [0, 'शर्मा पैकेजिंग', 'box', 18],
  [-11, 'लखनऊ चिकन हाउस', 'mulmul', 140],
  [-8, 'बेंगलुरु ऑर्गेंज़ा मिल', 'organza', 260],
  [-7, 'जयपुर बंधेज केंद्र', 'base', 70],
  [-4, 'मुंबई लेस वाले', 'lace', 260],
  [-3, 'शर्मा पैकेजिंग', 'poly', 2],
  [-2, 'पाटन पटोला समिति', 'patola', 7800],
];

function demoPurchases(products, ledger, now) {
  // need[item] = material used so far + material for every piece not yet through that stage.
  const need = {};
  for (const p of products) {
    const rows = stageBalances(ledger, p);
    for (const [key, perPiece, st] of RECIPES[p.id] ?? []) {
      const row = rows.find((r) => r.stage.id === stageIdOf(p.id, st));
      const done = row ? row.good + row.rejected : 0;
      const toDo = Math.max(0, p.targetQty - done);
      need[key] ??= { used: 0, toDo: 0 };
      need[key].used += done * perPiece;
      need[key].toDo += toDo * perPiece;
    }
  }
  const rows = [];
  for (const key of Object.keys(ITEMS)) {
    const n = need[key];
    if (!n) continue;
    const total = n.used * 1.06 + n.toDo * (key === 'zari' ? 0.3 : 1.25);
    const lines = SUPPLY.filter((x) => x[2] === key);
    lines.forEach(([d, party, , rate], i) => {
      const share = lines.length === 1 ? 1 : i === 0 ? 0.6 : 0.4;
      const raw = total * share;
      const qty = ITEMS[key][1] === 'kg' || ITEMS[key][1] === 'litre' ? Math.ceil(raw) : Math.ceil(raw / 10) * 10;
      rows.push({ date: dayOffset(d, now), party, item: ITEMS[key][0], unit: ITEMS[key][1], qty, rate });
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date)).map((r, i) => ({ id: `demo-pur-${i + 1}`, ...r }));
}

/**
 * Orders per design, built so the owner sees every state:
 * delivered, complete (ready, not yet sent), in production, and overdue.
 * Sales rows deliver the delivered orders (and some walk-in sales).
 */
function demoOrdersAndSales(products, ledger, now, rand) {
  const orders = [];
  const sales = [];
  let n = 1;
  let saleN = 1;
  const nextNumber = () => {
    if (n === 12) n += 1; // order 12 is reserved for the scripted demo (design 7)
    return String(n++);
  };
  for (const [pi, p] of products.entries()) {
    const supply = p.openingStock + stageBalances(ledger, p).at(-1).good;
    const sold = Math.floor(supply * (0.35 + rand() * 0.2));
    // 1. A delivered order, delivered by two sales rows.
    const deliveredQty = Math.max(5, Math.floor(sold * 0.8));
    const o1 = { id: `demo-o${pi}a`, number: nextNumber(), productId: p.id, customer: PARTIES[pi % PARTIES.length], qty: deliveredQty, due: dayOffset(-12 + (pi % 5), now) };
    orders.push(o1);
    const first = Math.floor(deliveredQty / 2);
    sales.push({ id: `demo-sale-${saleN++}`, date: dayOffset(-14 + (pi % 4), now), party: o1.customer, productId: p.id, qty: first, rate: p.price, orderId: o1.id });
    sales.push({ id: `demo-sale-${saleN++}`, date: dayOffset(-6 + (pi % 3), now), party: o1.customer, productId: p.id, qty: deliveredQty - first, rate: p.price, orderId: o1.id });
    // 2. Walk-in sales.
    const walk = sold - deliveredQty;
    if (walk > 0) sales.push({ id: `demo-sale-${saleN++}`, date: dayOffset(pi % 4 === 1 ? 0 : -(pi % 7) - 1, now), party: pick2(rand), productId: p.id, qty: walk, rate: p.price, orderId: null });
    // 3. An open order: some are already fully made (complete), most still in production; some overdue.
    const ready = supply - sold;
    const kind = pi % 4; // 0 complete, 1 in production, 2 overdue, 3 in production (big)
    if (p.id === 'p-saree') continue; // design 7 gets the scripted order 12 below
    const qty = kind === 0 ? Math.max(5, Math.floor(ready * 0.7)) : kind === 3 ? Math.round(p.targetQty * 0.5) : ready + Math.max(10, Math.round(p.targetQty * 0.15));
    orders.push({ id: `demo-o${pi}b`, number: nextNumber(), productId: p.id, customer: PARTIES[(pi + 3) % PARTIES.length], qty, due: dayOffset(kind === 2 ? -2 : 3 + (pi % 9), now) });
  }
  // The order the owner asks about in the scripted demo.
  const saree = products.find((p) => p.id === 'p-saree');
  orders.push({ id: 'demo-o12', number: '12', productId: saree.id, customer: 'मेहता साड़ी भंडार', qty: 300, due: dayOffset(4, now) });
  orders.sort((a, b) => Number(a.number) - Number(b.number));
  return { orders, sales };
}
const WALK_IN = ['काउंटर सेल', 'Walk-in customer', 'रिटेल काउंटर'];
const pick2 = (rand) => WALK_IN[Math.floor(rand() * WALK_IN.length)];

/** The whole demo factory, stamped exactly like real entries. */
export function buildDemoState(now = Date.now()) {
  const rand = rng();
  const products = demoProducts();
  const workers = demoWorkers();
  const business = { name: 'श्री गणेश टेक्सटाइल्स', owner: 'राजेश', description: 'वाराणसी · साड़ी और कपड़ा कारखाना · 40 कारीगर' };
  const raw = buildLedger(products, workers, rand, 21, now);
  const setup = { business, products, workers };
  const device = { id: 'demo', label: 'Demo · फ़ैक्टरी फ़्लोर' };
  const ledger = raw.map((e) => stampEvent(setup, e, device));
  const { orders, sales } = demoOrdersAndSales(products, ledger, now, rand);
  return { business, products, workers, orders, sales, purchases: demoPurchases(products, ledger, now), ledger };
}
