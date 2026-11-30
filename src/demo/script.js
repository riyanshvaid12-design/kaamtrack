// The scripted voice demo (for the 3-minute video). Every scene runs the REAL engine:
// the worker's sentence goes through parseReport / parseSale, the entry is checked by the same
// rules the server uses and appended to the (demo) ledger, and the owner's questions are
// answered by the real owner assistant from the live numbers. Only the words are scripted.
import { parseReport, parseYesNo } from '../lib/parse.js';
import { parseSale } from '../lib/parseSale.js';
import { stageBalances, validateWork, workableProducts } from '../lib/validate.js';
import { STRINGS, localName } from '../lib/i18n.js';
import * as biz from '../lib/business.js';
import { answerOwner, greeting } from '../lib/ownerAssistant.js';

const n = new Intl.NumberFormat('en-IN');
const nameOf = (x, lang) => localName(x, lang) || x?.name?.en || '';

/** What the app understood from a worker's work sentence → a draft entry + readback in both languages. */
export function understandWork(text, st, workerId) {
  const products = workableProducts(st.products);
  const r = parseReport(text, { workers: st.workers, products, identityKnown: true });
  const product = products.find((p) => p.id === r.productId);
  const stage = product?.stages.find((s) => s.id === r.stageId);
  if (!product || !stage || !(r.good > 0)) return { ok: false, code: 'unclear', parsed: r };
  const entry = {
    type: 'work',
    productId: product.id,
    stageId: stage.id,
    workerId,
    good: r.good,
    rejected: r.rejected ?? 0,
    reason: (r.rejected ?? 0) > 0 ? r.reason || 'ख़राब' : '',
    raw: text,
  };
  const worker = st.workers.find((w) => w.id === workerId);
  const say = (lang) => {
    const t = STRINGS[lang];
    const line = t.readbackWork({
      worker: nameOf(worker, lang),
      stage: nameOf(stage, lang),
      design: t.designCode ? t.designCode(product.code) : `#${product.code}`,
      good: entry.good,
      rejected: entry.rejected,
      reason: entry.reason,
    });
    return `${line} ${lang === 'hi' ? 'सही है?' : 'Is that right?'}`;
  };
  const fields = [
    { k: { hi: 'डिज़ाइन', en: 'Design' }, v: `${product.code} · ${nameOf(product, 'hi')}` },
    { k: { hi: 'स्टेज', en: 'Stage' }, v: `${nameOf(stage, 'hi')} / ${nameOf(stage, 'en')}` },
    { k: { hi: 'सही पीस', en: 'Good' }, v: n.format(entry.good), tone: 'ok' },
    ...(entry.rejected ? [{ k: { hi: 'ख़राब', en: 'Rejected' }, v: `${entry.rejected} · ${entry.reason}`, tone: 'bad' }] : []),
  ];
  const check = validateWork(entry, st);
  if (!check.ok) {
    const available = stageBalances(st.ledger, product)[product.stages.indexOf(stage)]?.available ?? 0;
    const sum = entry.good + entry.rejected;
    return {
      ok: false,
      code: check.code,
      entry,
      fields,
      reply: {
        hi: `रुकिए — डिज़ाइन ${product.code} की ${nameOf(stage, 'hi')} पर अभी सिर्फ़ ${n.format(available)} पीस हैं, ${n.format(sum)} पीस नहीं हो सकते। यह एंट्री दर्ज नहीं हुई। सही गिनती बताइए।`,
        en: `Wait — design ${product.code} has only ${n.format(available)} pieces at ${nameOf(stage, 'en')}, so ${n.format(sum)} is not possible. Nothing was saved. Please tell me the right count.`,
      },
    };
  }
  return { ok: true, entry, fields, readback: { hi: say('hi'), en: say('en') } };
}

/** A spoken sale → draft sale entry + readback (price comes from the catalogue). */
export function understandSale(text, st, workerId) {
  const r = parseSale(text, { products: st.products, orders: st.orders ?? [], parties: [] });
  const product = st.products.find((p) => p.id === r?.productId);
  if (!r || !product || !(r.sold > 0)) return { ok: false, code: 'unclear', parsed: r };
  const order = (st.orders ?? []).find((o) => o.id === r.orderId);
  const party = order?.customer || r.party || '';
  const check = biz.validateSale({ productId: product.id, workerId, qty: r.sold }, st);
  if (!check.ok) return { ok: false, code: check.code };
  const amount = check.price * r.sold;
  const entry = { type: 'sale', productId: product.id, workerId, qty: r.sold, party, orderId: order?.id ?? null, raw: text };
  return {
    ok: true,
    entry,
    fields: [
      { k: { hi: 'डिज़ाइन', en: 'Design' }, v: `${product.code} · ${nameOf(product, 'hi')}` },
      { k: { hi: 'बिके', en: 'Sold' }, v: `${r.sold} × ₹${n.format(check.price)}`, tone: 'ok' },
      { k: { hi: 'रक़म', en: 'Amount' }, v: `₹${n.format(amount)}`, tone: 'ok' },
      { k: { hi: 'ग्राहक', en: 'Customer' }, v: party || '—' },
      ...(order ? [{ k: { hi: 'ऑर्डर', en: 'Order' }, v: `#${order.number}` }] : []),
    ],
    readback: {
      hi: `डिज़ाइन ${product.code}, ${r.sold} पीस बिके, ${n.format(check.price)} रुपये के भाव से — कुल ${n.format(amount)} रुपये${party ? `, ${party} को` : ''}${order ? `, ऑर्डर ${order.number} में` : ''}। सही है?`,
      en: `Design ${product.code}: ${r.sold} pieces sold at ₹${n.format(check.price)} — ₹${n.format(amount)} in total${party ? `, to ${party}` : ''}${order ? `, against order ${order.number}` : ''}. Is that right?`,
    },
  };
}

/** The owner's question, answered by the real assistant — in the spoken language and translated. */
export function ownerAnswer(question, translation, st) {
  const a = answerOwner(question, st, { lang: 'hi', biz });
  const other = translation ? answerOwner(translation, st, { lang: a.lang === 'hi' ? 'en' : 'hi', biz }) : null;
  return { lang: a.lang, text: a.text, speech: a.speech, translation: other?.text ?? '' };
}

export const ownerGreeting = (lang, owner) => {
  try {
    return greeting(lang, owner);
  } catch {
    return lang === 'hi' ? 'नमस्ते! मैं आपकी क्या मदद कर सकता हूँ?' : 'Namaste! How can I help you?';
  }
};
export const isYes = (text) => parseYesNo(text) === 'yes';

// ---------------------------------------------------------------------------------------------
// The scenes. `run(d)` uses the stage's helpers (see DemoStage.jsx):
//   d.card(title, sub)            full-screen title card
//   d.phone(role, workerId)       switch the phone: 'worker' (with who is signed in) or 'owner'
//   d.note(hi, en)                on-screen caption only (no voice) — explains what to notice
//   d.app(line)                   the app speaks: { hi, en, lang } (lang = which one is spoken)
//   d.user(text, en, lang)        the person speaks (typed live + voiced); en = subtitle
//   d.work(text) / d.sale(text)   understand → readback card; returns the result
//   d.save(entry)                 append to the ledger → owner dashboard updates live
//   d.ask(question, translation)  owner question → real answer spoken
//   d.wait(ms)
// ---------------------------------------------------------------------------------------------
const saved = { hi: 'दर्ज हो गया। धन्यवाद!', en: 'Saved. Thank you!', lang: 'hi' };

async function workTurn(d, text, en, yes = 'हाँ, सही है', yesEn = 'Yes, correct') {
  await d.user(text, en, 'hi');
  const r = await d.work(text);
  if (!r.ok) return r;
  await d.app({ ...r.readback, lang: 'hi' });
  await d.user(yes, yesEn, 'hi');
  await d.save(r.entry);
  await d.app(saved);
  return r;
}

export const SCENES = [
  {
    id: 'intro',
    title: { hi: 'कामट्रैक', en: 'KaamTrack' },
    run: async (d) => {
      await d.card('कामट्रैक · KaamTrack', 'बोलिए, और काम दर्ज। · Just speak. It’s logged.', [
        '12 डिज़ाइन · 40 कारीगर · 3 हफ़्ते का काम · 12 designs · 40 workers · 3 weeks of work',
        'आवाज़ से उत्पादन, सेल और ऑर्डर — हिंदी और English · Production, sales and orders by voice',
      ]);
    },
  },
  {
    id: 'log',
    title: { hi: 'कारीगर बोलकर काम दर्ज करती है', en: 'A worker logs work by voice' },
    run: async (d) => {
      await d.phone('worker', 7);
      await d.note('सुनीता का नाम उसके फ़ोन पर पहले से है — उसे नाम या ID नहीं बोलना पड़ता।', 'Sunita is already signed in on her own phone — no name or ID to say.');
      await d.app({ hi: 'नमस्ते सुनीता जी! आज क्या काम किया?', en: 'Namaste Sunita! What work did you do today?', lang: 'hi' });
      await workTurn(d, 'डिज़ाइन 7, बुनाई, 12 साड़ी बन गई', 'Design 7, weaving, 12 sarees done');
      await d.note('एंट्री तुरंत मालिक के डैशबोर्ड पर — दाईं तरफ़ देखिए।', 'The entry lands on the owner’s dashboard instantly — see the right side.');
    },
  },
  {
    id: 'correct',
    title: { hi: 'बोलते-बोलते सुधार', en: 'Correcting mid-sentence' },
    run: async (d) => {
      await d.phone('worker', 12);
      await d.app({ hi: 'नमस्ते रमेश जी! बताइए, क्या काम हुआ?', en: 'Namaste Ramesh! Tell me, what got done?', lang: 'hi' });
      await d.note('रमेश ग़लत गिनती बोलकर तुरंत सुधारता है — ऐप आख़िरी संख्या लेता है।', 'Ramesh says a wrong count and corrects himself — the app keeps the corrected number.');
      await workTurn(d, 'डिज़ाइन 3, सिलाई, 100 पीस… नहीं नहीं, 80 पीस', 'Design 3, stitching, 100 pieces… no no, 80 pieces');
    },
  },
  {
    id: 'reject',
    title: { hi: 'ख़राब माल और उसकी वजह', en: 'Rejects, with a reason' },
    run: async (d) => {
      await d.phone('worker', 15);
      await d.app({ hi: 'नमस्ते सलमा जी! आज क्या काम किया?', en: 'Namaste Salma! What did you do today?', lang: 'hi' });
      await workTurn(d, 'डिज़ाइन 7, रंगाई, 30 पीस हुए, 3 ख़राब, दाग लगा है', 'Design 7, dyeing, 30 pieces done, 3 rejected — stained');
      await d.note('ख़राब पीस अलग गिने जाते हैं, वजह के साथ — मालिक को अलर्ट मिलता है।', 'Rejected pieces are counted separately with the reason — the owner sees it.');
    },
  },
  {
    id: 'english',
    title: { hi: 'अंग्रेज़ी में भी', en: 'English works too' },
    run: async (d) => {
      await d.phone('worker', 30);
      await d.app({ hi: 'नमस्ते इमरान! आज क्या काम किया?', en: 'Hello Imran! What did you finish today?', lang: 'en' });
      const text = 'Design 3, cutting, 60 pieces done';
      await d.user(text, 'डिज़ाइन 3, कटाई, 60 पीस हो गए', 'en');
      const r = await d.work(text);
      if (r.ok) {
        await d.app({ ...r.readback, lang: 'en' });
        await d.user('Yes', 'हाँ', 'en');
        await d.save(r.entry);
        await d.app({ hi: 'दर्ज हो गया। धन्यवाद!', en: 'Saved. Thank you!', lang: 'en' });
      }
    },
  },
  {
    id: 'guard',
    title: { hi: 'ग़लत एंट्री पकड़ी गई', en: 'A false entry is caught' },
    run: async (d) => {
      await d.phone('worker', 21);
      await d.app({ hi: 'नमस्ते मोहन जी! आज क्या काम किया?', en: 'Namaste Mohan! What did you do today?', lang: 'hi' });
      const bad = 'डिज़ाइन 7, पैकिंग, 500 पीस';
      await d.user(bad, 'Design 7, packing, 500 pieces', 'hi');
      const r = await d.work(bad);
      if (!r.ok && r.reply) await d.app({ ...r.reply, lang: 'hi' }, 'warn');
      await d.note('हर एंट्री लेजर से जाँची जाती है — जितने पीस स्टेज पर हैं, उससे ज़्यादा दर्ज नहीं हो सकते।', 'Every entry is checked against the ledger — you can’t log more pieces than a stage actually has.');
      await workTurn(d, 'अच्छा, ग़लती हो गई। डिज़ाइन 7, रंगाई, 20 पीस', 'Oh, my mistake. Design 7, dyeing, 20 pieces');
    },
  },
  {
    id: 'sale',
    title: { hi: 'बिक्री भी बोलकर', en: 'Sales by voice' },
    run: async (d) => {
      await d.phone('worker', 23);
      await d.note('गोदाम में कविता बिक्री बोलती है — भाव डिज़ाइन की तय क़ीमत से अपने-आप लगता है।', 'At the godown Kavita speaks a sale — the price comes from the design’s fixed rate.');
      await d.app({ hi: 'नमस्ते कविता जी! बताइए।', en: 'Namaste Kavita! Go ahead.', lang: 'hi' });
      const text = 'डिज़ाइन 7 की 20 साड़ी मेहता जी को बेची, ऑर्डर 12';
      await d.user(text, 'Sold 20 sarees of design 7 to Mehta ji, order 12', 'hi');
      const r = await d.sale(text);
      if (r.ok) {
        await d.app({ ...r.readback, lang: 'hi' });
        await d.user('हाँ', 'Yes', 'hi');
        await d.save(r.entry);
        await d.app(saved);
      }
    },
  },
  {
    id: 'owner-status',
    title: { hi: 'मालिक पूछता है: आज का स्टेटस', en: 'The owner asks: today’s status' },
    run: async (d) => {
      await d.phone('owner');
      await d.note('मालिक बस माइक दबाकर पूछता है — जवाब लाइव लेजर से।', 'The owner just taps the mic and asks — answers come from the live ledger.');
      const owner = d.state().business?.owner || '';
      await d.app({ hi: ownerGreeting('hi', owner), en: ownerGreeting('en', owner), lang: 'hi' });
      await d.ask('आज का स्टेटस बताओ', "Today's status");
    },
  },
  {
    id: 'owner-order',
    title: { hi: 'ऑर्डर की जानकारी', en: 'Order status' },
    run: async (d) => {
      await d.phone('owner');
      await d.ask('ऑर्डर 12 डिलीवर हुआ?', 'Has order 12 been delivered?', 'order');
    },
  },
  {
    id: 'owner-english',
    title: { hi: 'मालिक अंग्रेज़ी में', en: 'The owner, in English' },
    run: async (d) => {
      await d.phone('owner');
      await d.ask('Who worked the most today?', 'आज सबसे ज़्यादा काम किसने किया?');
      await d.ask('How much did we sell today?', 'आज कितनी सेल हुई?');
    },
  },
  {
    id: 'outro',
    title: { hi: 'कामट्रैक', en: 'KaamTrack' },
    run: async (d) => {
      await d.card('कामट्रैक · KaamTrack', 'कारीगर बोलते हैं, मालिक को लाइव हिसाब · Workers speak, owners see it live', [
        'हर एंट्री जाँच के बाद · ग़लत एंट्री पकड़ी जाती है · Every entry checked, false entries caught',
        'मिटाया नहीं जा सकता लेजर · बिना इंटरनेट भी चलता है · Append-only ledger · works offline',
        'कोई API key नहीं · docker compose up · No API keys · one command to run',
      ]);
    },
  },
];
