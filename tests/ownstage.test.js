// A worker who picked their line of work at sign-up: the voice dialog offers and expects only
// their own stages. Workers without picked stages (everyone added before) work exactly as before.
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
const RAMESH = { id: 50, name: { hi: 'रमेश', en: '' }, status: 'approved', stages: ['p-saree/s-weave'] };
const TWO = { id: 51, name: { hi: 'गोपाल', en: '' }, stages: ['p-saree/s-weave', 'p-saree/s-dye'] };

function chat(workerId) {
  __reset();
  globalThis.localStorage = { getItem: () => String(workerId), setItem() {}, removeItem() {} };
  testStore.state = { lang: 'hi', ledger: [], products: PRODUCTS, workers: [...WORKERS, RAMESH, TWO] };
  const s = useReportSession();
  return (text) => {
    spoken.length = 0;
    s.handleTyped(text);
    return plain(spoken.at(-1));
  };
}

test('one own stage: "100 पीस" is enough — the stage fills itself in', () => {
  const say = chat(50);
  assert.match(say('100 पीस बने'), /बुनाई/);
});

test('two own stages: asks only between them', () => {
  const say = chat(51);
  const r = say('100 पीस बने');
  assert.match(r, /बुनाई/);
  assert.match(r, /रंगाई/);
  assert.doesNotMatch(r, /ग्रे चेकिंग/);
});

test('another stage than their own is asked again', () => {
  const say = chat(50);
  assert.match(say('ग्रे चेकिंग 10 पीस'), /यह आपका काम नहीं है/);
});

test('old workers (no stages picked) still get every stage', () => {
  const say = chat(42);
  assert.match(say('100 पीस बने'), /कौन सा काम/);
});
