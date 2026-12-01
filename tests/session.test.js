// The worker's spoken conversation, turn by turn: question → answer → read-back → हाँ.
// Run: npm test   (or: node --test tests/*.test.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./stubs/hooks.mjs', import.meta.url);
const { useReportSession } = await import('../src/lib/reportSession.js');
const { testStore } = await import('./stubs/store.mjs');
const { spoken } = await import('./stubs/voice.mjs');
const { __reset } = await import('./stubs/react.mjs');
const { PRODUCTS } = await import('../src/data/products.js');
const { WORKERS } = await import('../src/data/workers.js');

const plain = (s) => String(s ?? '').normalize('NFC').replace(/़/g, '');

/** A fresh conversation. say(text) returns what the app speaks back. */
function chat({ lang = 'hi', ledger = [], products = PRODUCTS } = {}) {
  __reset();
  testStore.state = { lang, ledger: [...ledger], products, workers: WORKERS };
  const s = useReportSession();
  return {
    say(text) {
      spoken.length = 0;
      s.handleTyped(text); // runs the step synchronously, then speaks
      return plain(spoken.at(-1));
    },
    yes: () => (spoken.length = 0, s.answer('yes'), plain(spoken.at(-1))),
    ledger: () => testStore.state.ledger,
  };
}

// A batch of 100 woven saris already handed to grey checking.
const woven = [{ id: 'w1', ts: Date.now() - 3600e3, type: 'work', workerId: 12, productId: 'p-saree', stageId: 's-weave', good: 100, rejected: 0, reason: '' }];

test('one full sentence → read-back → हाँ saves', () => {
  const c = chat();
  const r = c.say('0042, बुनाई, डिज़ाइन 7, 100 पीस, 3 ख़राब टूटी तार');
  assert.match(r, /गीता, बुनाई, डिजाइन 7, 100 सही, 3 खराब \(टूटी तार\)/);
  assert.match(c.say('हाँ जी'), /दर्ज हो गया/);
  assert.equal(c.ledger().length, 1);
  assert.equal(c.ledger()[0].good, 100);
  assert.equal(c.ledger()[0].rejected, 3);
});

test('no ID → asks who, then accepts a spoken number', () => {
  const c = chat();
  assert.match(c.say('बुनाई के सौ पीस बन गए'), /आईडी नंबर या नाम/);
  const r = c.say('बयालीस');
  assert.match(r, /नमस्ते गीता/);
  assert.match(r, /बुनाई, डिजाइन 7, 100 सही/);
});

test('ID read digit by digit', () => {
  const c = chat();
  c.say('बुनाई 100 पीस');
  assert.match(c.say('चार दो'), /नमस्ते गीता/);
});

test('unknown ID → says so and asks again', () => {
  const c = chat();
  const r = c.say('आईडी 99 बुनाई 100 पीस');
  assert.match(r, /आईडी 99 नहीं मिला/);
  assert.match(r, /आईडी नंबर या नाम/);
});

test('no stage → asks which work, accepts "बुनाई"', () => {
  const c = chat();
  assert.match(c.say('मैं गीता, 100 पीस बने'), /कौन सा काम/);
  assert.match(c.say('बुनाई'), /बुनाई, डिजाइन 7, 100 सही/);
});

test('no count → asks how many, accepts "डेढ़ सौ"', () => {
  const c = chat();
  assert.match(c.say('42 बुनाई'), /कितने पीस/);
  assert.match(c.say('डेढ़ सौ'), /150 सही/);
});

test('the question says back what was already understood', () => {
  const c = chat();
  const r = c.say('मैं गीता, 100 पीस बने');
  assert.match(r, /100 पीस/); // acknowledged before asking the stage
  assert.match(r, /कौन सा काम/);
});

test('design asked → a bare number is the design, not the count', () => {
  // A third design whose first stage is also "packing", so the stage alone can't tell the design.
  const shawl = { id: 'p-shawl', code: '5', name: { hi: 'शॉल', en: 'Shawl' }, targetQty: 50, stages: [{ id: 'x-pack', name: { hi: 'पैकिंग', en: 'Packing' }, keywords: ['packing'] }] };
  const c = chat({ products: [...PRODUCTS, shawl] });
  assert.match(c.say('42 पैकिंग 30 पीस'), /कौन सा डिजाइन/);
  assert.match(c.say('5'), /पैकिंग, डिजाइन 5, 30 सही/);
});

test('more pieces than available → explains and asks the count again', () => {
  const c = chat();
  const r = c.say('42 बुनाई 500 पीस');
  assert.match(r, /सिर्फ 200 पीस बचे/);
  assert.match(r, /कितने पीस/);
  assert.match(c.say('150'), /150 सही/);
});

test('zero pieces → asks again instead of giving up', () => {
  const c = chat();
  assert.match(c.say('42 बुनाई 0 पीस'), /कितने पीस/);
  assert.match(c.say('20'), /20 सही/);
});

test('rejects without a reason → asks why, accepts free words', () => {
  const c = chat();
  assert.match(c.say('42 बुनाई 100 पीस 3 ख़राब'), /वजह/);
  assert.match(c.say('टूटी तार'), /3 खराब \(टूटी तार\)/);
});

test('"नहीं, 80 पीस" at the read-back corrects the count', () => {
  const c = chat();
  c.say('42 बुनाई 100 पीस');
  const r = c.say('नहीं, 80 पीस');
  assert.match(r, /80 सही/);
  assert.match(c.say('हाँ'), /दर्ज/);
  assert.equal(c.ledger()[0].good, 80);
});

test('a plain "नहीं" at the read-back starts over', () => {
  const c = chat();
  c.say('42 बुनाई 100 पीस');
  assert.match(c.say('नहीं'), /दोबारा बोलिए/);
  assert.equal(c.ledger().length, 0);
});

test('mumbling at the read-back asks for yes or no', () => {
  const c = chat();
  c.say('42 बुनाई 100 पीस');
  assert.match(c.say('हम्म'), /हाँ या नहीं/);
});

test('same entry twice in 10 minutes → duplicate question', () => {
  const c = chat();
  c.say('42 बुनाई 100 पीस');
  c.say('हाँ');
  c.say('42 बुनाई 100 पीस');
  assert.match(c.say('हाँ'), /पहले हो चुकी/);
  assert.match(c.say('नहीं'), /सेव नहीं किया/);
  assert.equal(c.ledger().length, 1);
});

test('handover received, and receiving more than was sent asks again', () => {
  const c = chat({ ledger: woven });
  assert.match(c.say('42 ग्रे चेकिंग 150 मिले'), /सिर्फ 100 पीस भेजे/);
  assert.match(c.say('100'), /100 पीस मिले/);
});

test('cancel with the reason in the same sentence goes straight to read-back', () => {
  const c = chat();
  c.say('42 बुनाई 100 पीस');
  c.say('हाँ');
  const r = c.say('42 पिछली एंट्री रद्द करो, गिनती ग़लत थी');
  assert.match(r, /रद्द होगी/);
  assert.match(r, /गिनती गलत/);
});

test('not understood → says so and gives an example', () => {
  const c = chat();
  c.say('42');
  const r = c.say('हम्म');
  assert.match(r, /समझ नहीं आया/);
});

test('English conversation end to end', () => {
  const c = chat({ lang: 'en' });
  assert.match(c.say('weaving 100 pieces'), /worker ID or name/);
  assert.match(c.say('my id is zero zero four two'), /Geeta, Weaving, Design 7, 100 good/);
  assert.match(c.say('no, 90 pieces'), /90 good/);
  assert.match(c.say('yes'), /Saved/);
});

test('Hinglish conversation end to end', () => {
  const c = chat({ lang: 'en' });
  const r = c.say('main geetha, bunai ke dedh sau piece ho gaye, 2 kharab dhaga toota');
  assert.match(r, /150 good, 2 rejected \(dhaga toota\)/);
  assert.match(c.say('haan theek hai'), /Saved/);
});

// ---------- doubtful entries, undo, remembered worker ----------
const past = (n, good, stageId = 's-weave') =>
  Array.from({ length: n }, (_, i) => ({ id: `h${i}`, ts: Date.now() - 86400e3 * 2 - i * 1000, type: 'work', workerId: 42, productId: 'p-saree', stageId, good, rejected: 0, reason: '' }));

test('far more than the usual count → warns, still saves on हाँ, flagged for the owner', () => {
  const c = chat({ ledger: past(4, 10) });
  const r = c.say('42 बुनाई 150 पीस');
  assert.match(r, /ध्यान दीजिए, 150 पीस/);
  assert.match(r, /लगभग 10/);
  assert.match(r, /150 सही/);
  assert.match(c.yes(), /मालिक को जाँच/);
  assert.deepEqual(c.ledger().at(-1).flag, { code: 'unusual-count', usual: 10 });
});

test('a normal count after history → no warning, no flag', () => {
  const c = chat({ ledger: past(4, 10) });
  assert.doesNotMatch(c.say('42 बुनाई 12 पीस'), /ध्यान दीजिए/);
  c.yes();
  assert.equal(c.ledger().at(-1).flag, undefined);
});

test('many rejects → warns and flags', () => {
  const c = chat({ lang: 'en' });
  const r = c.say('id 42 weaving 10 pieces 8 rejected broken thread');
  assert.match(r, /8 rejected pieces is quite a lot/);
  c.yes();
  assert.equal(c.ledger().at(-1).flag.code, 'many-rejects');
});

test('confirmed duplicate is flagged', () => {
  const c = chat();
  c.say('42 बुनाई 100 पीस');
  c.say('हाँ');
  c.say('42 बुनाई 100 पीस');
  c.say('हाँ');
  c.say('हाँ');
  assert.equal(c.ledger().length, 2);
  assert.equal(c.ledger().at(-1).flag.code, 'duplicate');
});

test('saved reply tells today\'s total once there is more than one entry', () => {
  const c = chat();
  c.say('42 बुनाई 20 पीस');
  c.yes();
  c.say('42 बुनाई 30 पीस');
  assert.match(c.yes(), /आज कुल 50 पीस/);
});

test('undo button reads back the cancel and हाँ saves a reversal', () => {
  __reset();
  testStore.state = { lang: 'hi', ledger: [], products: PRODUCTS, workers: WORKERS };
  const s = useReportSession();
  s.handleTyped('42 बुनाई 100 पीस');
  s.answer('yes');
  spoken.length = 0;
  s.undoLast();
  assert.match(plain(spoken.at(-1)), /रद्द होगी/);
  s.answer('yes');
  assert.equal(testStore.state.ledger.at(-1).type, 'reversal');
});

test('the phone remembers its worker', () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  try {
    const first = chat();
    first.say('मैं गीता, बुनाई 10 पीस');
    const again = chat(); // a new visit on the same phone
    assert.match(again.say('बुनाई 20 पीस'), /गीता, बुनाई, डिजाइन 7, 20 सही/);
  } finally {
    delete globalThis.localStorage;
  }
});

// ---------- hands-free (voice) read-back ----------
test('by voice, a clear entry says it is saving (no हाँ needed); by keypad/typing it still asks', () => {
  __reset();
  testStore.state = { lang: 'hi', ledger: [], products: PRODUCTS, workers: WORKERS };
  const s = useReportSession();
  spoken.length = 0;
  s.handleTyped('42 बुनाई 20 पीस', { voice: true });
  assert.match(plain(spoken.at(-1)), /लिख रहा हूं|लिख रहा हूँ/);
  assert.equal(s.pending?.auto ?? true, true);
  const c = chat();
  assert.match(c.say('42 बुनाई 20 पीस'), /हाँ बोलिए/);
});

test('by voice, a doubtful entry still asks for हाँ', () => {
  __reset();
  testStore.state = { lang: 'hi', ledger: past(4, 10), products: PRODUCTS, workers: WORKERS };
  const s = useReportSession();
  spoken.length = 0;
  s.handleTyped('42 बुनाई 150 पीस', { voice: true });
  assert.match(plain(spoken.at(-1)), /ध्यान दीजिए/);
  assert.match(plain(spoken.at(-1)), /हाँ बोलिए/);
});

test('a phone locked to one worker ignores another ID heard later', () => {
  const c = chat();
  c.say('42 बुनाई 20 पीस');
  c.yes();
  const r = c.say('12 बुनाई 10 पीस');
  assert.match(r, /गीता/);
  assert.doesNotMatch(r, /रमेश/);
});

test('a stage the design does not have ("डिज़ाइन 7, काम कटाई") is said plainly, then that design’s stages are asked', () => {
  const c = chat({ ledger: woven });
  c.say('0042');
  const r = c.say('डिज़ाइन 7 कटाई 50 पीस');
  assert.match(r, /डिजाइन 7 में कटाई का काम नहीं होता/);
  assert.match(r, /कौन सा काम\?.*बुनाई/);
  assert.match(c.say('बुनाई'), /गीता, बुनाई, डिजाइन 7, 50 सही/);
});
