// Sizes of a design (kurta S/M/L/XL, saree lengths …) — pure helpers for the browser AND the server.
//
//   product.sizes    = [{ id, label, price?, openingStock? }]   (empty or missing → the design has no sizes)
//   product.sizeFrom = stageId: the stage where size is decided. Stages before it never ask for a size;
//                      from it on, a work entry carries sizeId. Missing → the last stage.
//
// Entries without a size (older entries, or a design with no sizes) stay valid: they count in the
// design's totals and in a "no size" bucket for ready stock.

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export const sizeList = (product) => (Array.isArray(product?.sizes) ? product.sizes.filter((s) => s?.id && String(s.label ?? '').trim()) : []);
export const hasSizes = (product) => sizeList(product).length > 0;
export const sizeById = (product, sizeId) => sizeList(product).find((s) => s.id === sizeId) ?? null;
export const sizeLabel = (product, sizeId) => sizeById(product, sizeId)?.label ?? '';

/** Index of the first stage that records size (the last stage when not set). */
export function sizeFromIndex(product) {
  const stages = product?.stages ?? [];
  const i = stages.findIndex((s) => s.id === product?.sizeFrom);
  return i >= 0 ? i : Math.max(0, stages.length - 1);
}

/** Does a work entry at this stage need a size? */
export function needsSize(product, stageId) {
  if (!hasSizes(product)) return false;
  const i = (product.stages ?? []).findIndex((s) => s.id === stageId);
  return i >= 0 && i >= sizeFromIndex(product);
}

/** Price of one piece: the size's own price, else the design's catalogue price. */
export function sizePrice(product, sizeId) {
  const s = sizeById(product, sizeId);
  return s && num(s.price) > 0 ? num(s.price) : num(product?.price);
}

// ---------- understanding a spoken size ----------
const plain = (s) =>
  String(s ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/़/g, '')
    .replace(/[^\p{L}\p{M}\p{N}.\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Ways people say the usual sizes. "strong" words are safe anywhere in a sentence;
// "weak" ones (single letters, बड़ा/छोटा) count only next to the word size/साइज़ or as the answer to "कौन सा साइज़?".
const CANON = [
  { canon: 'XXL', strong: ['xxl', '2xl', 'double xl', 'डबल एक्सएल', 'डबल एक्स एल', 'डबल xl', 'एक्स एक्स एल', 'एक्सएक्सएल'], weak: [] },
  { canon: 'XL', strong: ['xl', 'extra large', 'एक्सएल', 'एक्स एल', 'एक्स्ट्रा लार्ज', 'एक्सट्रा लार्ज'], weak: [] },
  { canon: 'L', strong: ['large', 'लार्ज'], weak: ['l', 'एल', 'बड़ा', 'बड़ी', 'बड़े', 'bada', 'badi'] },
  { canon: 'M', strong: ['medium', 'मीडियम', 'मिडियम', 'मीडीयम'], weak: ['m', 'एम', 'मध्यम', 'beech', 'बीच'] },
  { canon: 'S', strong: ['small', 'स्मॉल', 'स्माल'], weak: ['s', 'एस', 'छोटा', 'छोटी', 'छोटे', 'chhota', 'chota'] },
  { canon: 'FREE', strong: ['free size', 'फ्री साइज', 'फ्री साइज़'], weak: ['free', 'फ्री'] },
];
const SIZE_WORDS = ['size', 'साइज', 'साईज', 'साइज़'];
// "2 ख़राब, साइज़ बड़ा था" is a reject reason, not a size.
const REJECT_TALK = /(ख़राब|खराब|kharab|reject|रिजेक्ट|defect|गलत|ग़लत|galat)/;
const phraseIn = (text, phrase) => ` ${text} `.includes(` ${plain(phrase)} `);

/** The canonical form of a size label: "Large"/"L"/"लार्ज" → "L"; anything else → its plain text. */
export function sizeCanon(label) {
  const p = plain(label);
  for (const c of CANON) if ([c.canon.toLowerCase(), ...c.strong, ...c.weak].some((w) => plain(w) === p)) return c.canon;
  return p;
}

/**
 * Find a size in a sentence. products: the design(s) it may belong to.
 * asked: true when the app just asked "कौन सा साइज़?" (then a bare "L" or "32" is a size).
 * Returns { canon, text } — text is the sentence with the size words taken out, so a size
 * like "32" is never read as a piece count — or null.
 */
export function parseSize(text, products, { asked = false } = {}) {
  const list = (Array.isArray(products) ? products : [products]).filter(Boolean);
  const labels = list.flatMap(sizeList).map((s) => ({ canon: sizeCanon(s.label), label: plain(s.label) }));
  if (!labels.length) return null;
  const said = plain(text);
  if (!said) return null;
  const sizeWord = SIZE_WORDS.some((w) => phraseIn(said, w));
  const weakOk = asked || (sizeWord && !REJECT_TALK.test(said));
  const known = new Set(labels.map((l) => l.canon));

  const hits = [];
  // 1) the design's own labels, said in full ("5.5 मीटर", "free size"); a bare number only when allowed.
  for (const l of labels) {
    if (!l.label || !phraseIn(said, l.label)) continue;
    const numeric = /^[\d.]+$/.test(l.label) || l.label.length < 2;
    if (!numeric || weakOk) hits.push({ canon: l.canon, phrase: l.label });
  }
  // 2) the usual ways to say S / M / L / XL / XXL.
  for (const c of CANON) {
    if (!known.has(c.canon)) continue;
    for (const w of c.strong) if (phraseIn(said, w)) hits.push({ canon: c.canon, phrase: plain(w) });
    if (weakOk) for (const w of c.weak) if (phraseIn(said, w)) hits.push({ canon: c.canon, phrase: plain(w) });
  }
  // 3) a number right next to the size word ("साइज़ 32", "32 size") for numeric labels.
  // A bare number as the answer to "कौन सा साइज़?" ("6.3" for "6.3 मीटर").
  if (asked && !hits.length) {
    const hit = labels.find((l) => /^\d/.test(l.label) && said.split(' ').includes(l.label.split(' ')[0]));
    if (hit) hits.push({ canon: hit.canon, phrase: hit.label.split(' ')[0] });
  }
  if (weakOk && sizeWord && !hits.length) {
    const m = said.match(/(?:size|साइज|साईज)\s+(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s+(?:नंबर\s+)?(?:size|साइज|साईज)/);
    const n = m?.[1] ?? m?.[2];
    const hit = n && labels.find((l) => l.label === n || l.label.split(' ')[0] === n);
    if (hit) hits.push({ canon: hit.canon, phrase: n });
  }
  if (!hits.length) return null;
  const best = hits.sort((a, b) => b.phrase.length - a.phrase.length)[0];

  // Take the size (and the word "size") out of the sentence.
  let rest = ` ${said} `.replace(` ${best.phrase} `, ' ');
  for (const w of SIZE_WORDS) rest = rest.replace(` ${plain(w)} `, ' ');
  return { canon: best.canon, text: rest.replace(/\s+/g, ' ').trim() };
}

/** The sizeId on this design for a canonical size, or null. */
export function resolveSize(product, canon) {
  if (!canon) return null;
  return sizeList(product).find((s) => sizeCanon(s.label) === canon)?.id ?? null;
}
