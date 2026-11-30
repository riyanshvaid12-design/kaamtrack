// The owner sets up a NEW design and its stages by voice (plan D1.1):
//   "Naya design: kurta pajama, code 12, daam 900"  → "Iske stage boliye"
//   "katai 10 rupaye, silai 25, press, packing"      → read back → "haan" → the design is added
// Stage rates are optional ("silai 25" = ₹25 a piece); missing ones stay blank to fill in Setup.
// Existing designs are never changed by voice: their entries depend on the stages they had.
//   setupTurn(flow, text, state, { lang }) → null | { flow, say, save? }  (save.product → addProduct)
import { normalizeText, parseYesNo } from './parse.js';

const TRIGGER = /(?:^|\s)(?:naya|nayi|नया|नई|new|add)\s+(?:design|dizain|डिज़ाइन|डिजाइन|डिज़ाईन|product|प्रोडक्ट|item|आइटम)/i;
const CODE = /(?:code|कोड|number|नंबर|नम्बर|design no|no\.?)\s*[:#]?\s*(\d{1,4})/i;
const PRICE = /(?:daam|dam|दाम|price|keemat|kimat|कीमत|क़ीमत|bhav|भाव|₹|rs\.?)\s*[:]?\s*(\d[\d,]*)/i;
const STAGES = /(?:stages|stage|स्टेज|steps|kaam|काम)\s*(?:hain|hai|हैं|है|honge|होंगे|are|:|-)?\s*[:-]?\s*(.+)$/i;
const SPLIT = /\s*(?:,|،|।|\band\b|\baur\b|\bफिर\b|\bphir\b|\bthen\b|\bऔर\b|\bके बाद\b|\bke baad\b)\s*/i;
const ADD_WORDS = /^(?:naya|nayi|नया|नई|new|add|design|dizain|डिज़ाइन|डिजाइन|product|प्रोडक्ट|item|आइटम|ka|ki|ke|का|की|के|naam|नाम|name|hai|है|:|-)$/i;

const T = {
  hi: {
    name: 'नए डिज़ाइन का नाम बोलिए।',
    stages: (name) => `${name} के स्टेज बोलिए, क्रम से। जैसे: कटाई 10 रुपये, सिलाई 25, प्रेस, पैकिंग।`,
    exists: (name) => `${name} नाम का डिज़ाइन पहले से है। कोई और नाम बोलिए।`,
    confirm: ({ name, code, price, stages }) =>
      `नया डिज़ाइन: ${name} (डिज़ाइन ${code})${price ? `, दाम ₹${price}` : ''}। स्टेज: ${stages.map((s) => (s.rate ? `${s.name} ₹${s.rate}` : s.name)).join(', ')}। जोड़ दूँ?`,
    saved: (name, missing) => `ठीक है, ${name} जुड़ गया।${missing ? ' बाकी स्टेज के रेट सेटअप में भर दीजिए।' : ''} अब कारीगर इस पर काम बोल सकते हैं।`,
    cancelled: 'ठीक है, डिज़ाइन नहीं जोड़ा।',
    yesno: 'हाँ या नहीं बोलिए।',
  },
  en: {
    name: 'Say the new design’s name.',
    stages: (name) => `Say the stages of ${name}, in order. For example: cutting 10 rupees, stitching 25, press, packing.`,
    exists: (name) => `A design called ${name} already exists. Say another name.`,
    confirm: ({ name, code, price, stages }) =>
      `New design: ${name} (design ${code})${price ? `, price ₹${price}` : ''}. Stages: ${stages.map((s) => (s.rate ? `${s.name} ₹${s.rate}` : s.name)).join(', ')}. Shall I add it?`,
    saved: (name, missing) => `Done, ${name} is added.${missing ? ' Fill in the missing stage rates in Setup.' : ''} Workers can now report work on it.`,
    cancelled: 'Okay, no design added.',
    yesno: 'Please say yes or no.',
  },
};

export const isNewDesign = (text) => TRIGGER.test(String(text ?? ''));

const clean = (s) => String(s ?? '').replace(/[.।!?]+$/g, '').replace(/\s+/g, ' ').trim();
const cap = (s) => (/^[a-z]/.test(s) ? s.replace(/(^|\s)([a-z])/g, (m, a, b) => a + b.toUpperCase()) : s);

/** "katai 10 rupaye, silai 25, press" → [{ name, rate }] */
export function parseStages(text) {
  return String(text ?? '')
    .split(SPLIT)
    .map((part) => {
      const p = clean(part).replace(/(?:रुपये|रुपए|rupaye|rupay|rupees?|rs\.?|₹|प्रति पीस|per piece|ka|का)\s*$/gi, '').trim();
      const m = /^(.*?)\s*(?:₹\s*)?(\d+(?:\.\d+)?)\s*(?:रुपये|रुपए|rupaye|rupees?|rs)?\s*$/i.exec(p);
      const name = clean(m ? m[1] : p).replace(/^(?:stage|स्टेज)\s*/i, '');
      return name ? { name: cap(name), rate: m ? Number(m[2]) : null } : null;
    })
    .filter((s) => s && s.name.length <= 40 && !/^\d+$/.test(s.name))
    .slice(0, 15);
}

/** The design's name, code, price and (if said) stages from one sentence. */
export function parseDesign(text, state) {
  let s = clean(text);
  const out = { name: null, code: null, price: null, stages: [] };
  const st = STAGES.exec(s);
  if (st) {
    out.stages = parseStages(st[1]);
    s = s.slice(0, st.index);
  }
  const c = CODE.exec(s);
  if (c) {
    out.code = c[1];
    s = s.replace(c[0], ' ');
  }
  const p = PRICE.exec(s);
  if (p) {
    out.price = Number(p[1].replace(/,/g, ''));
    s = s.replace(p[0], ' ');
  }
  const words = clean(s.replace(TRIGGER, ' ').replace(/[,:;-]/g, ' ')).split(' ').filter((w) => w && !ADD_WORDS.test(w));
  if (words.length) out.name = cap(words.join(' ').slice(0, 60));
  return out;
}

const nextCode = (state) => String(Math.max(0, ...(state.products ?? []).map((p) => Number(p.code) || 0)) + 1);
const taken = (state, name) => (state.products ?? []).some((p) => [p.name?.hi, p.name?.en].some((n) => n && normalizeText(n) === normalizeText(name)));
const uid = (p) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function decide(flow, state) {
  const L = T[flow.lang] ?? T.hi;
  const d = flow.draft;
  if (!d.name) return { flow: { ...flow, asking: 'name' }, say: L.name };
  if (taken(state, d.name)) return { flow: { ...flow, draft: { ...d, name: null }, asking: 'name' }, say: L.exists(d.name) };
  if (!d.stages.length) return { flow: { ...flow, asking: 'stages' }, say: L.stages(d.name) };
  const code = d.code && !(state.products ?? []).some((p) => String(p.code) === String(d.code)) ? d.code : nextCode(state);
  return { flow: { ...flow, draft: { ...d, code }, asking: null, confirming: true }, say: L.confirm({ ...d, code }) };
}

export function setupTurn(flow, text, state, { lang = 'hi' } = {}) {
  if (!flow) {
    if (!isNewDesign(text) || /\?/.test(text)) return null;
    return decide({ lang, draft: parseDesign(text, state), tries: 0 }, state);
  }
  const L = T[flow.lang] ?? T.hi;
  if (flow.confirming) {
    const yn = parseYesNo(text);
    if (yn === 'yes') {
      const d = flow.draft;
      const product = {
        id: uid('p'),
        code: String(d.code),
        name: { hi: d.name, en: d.name },
        keywords: [],
        targetQty: 0,
        price: d.price ?? '',
        openingStock: 0,
        stages: d.stages.map((s) => ({ id: uid('s'), name: { hi: s.name, en: s.name }, keywords: [], rate: s.rate ?? '' })),
      };
      return { flow: null, say: L.saved(d.name, d.stages.some((s) => s.rate == null)), save: { product } };
    }
    if (yn === 'no' || flow.ynTries) return { flow: null, say: L.cancelled };
    return { flow: { ...flow, ynTries: 1 }, say: L.yesno };
  }
  if (parseYesNo(text) === 'no' && clean(text).split(' ').length <= 2) return { flow: null, say: L.cancelled };
  const tries = flow.tries + 1;
  if (tries > 4) return { flow: null, say: L.cancelled };
  const draft = { ...flow.draft };
  if (flow.asking === 'name') {
    const got = parseDesign(text, state);
    draft.name = got.name ?? cap(clean(text).slice(0, 60));
    if (got.stages.length) draft.stages = got.stages;
    if (got.code) draft.code = got.code;
    if (got.price) draft.price = got.price;
  } else if (flow.asking === 'stages') {
    const got = STAGES.exec(clean(text));
    draft.stages = parseStages(got ? got[1] : text);
  }
  return decide({ ...flow, draft, tries }, state);
}
