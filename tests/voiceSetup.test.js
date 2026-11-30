// A new design and its stages, set up by voice (src/lib/voiceSetup.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { setupTurn, parseStages } = await import('../src/lib/voiceSetup.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');
const talk = (lines, lang = 'hi') => {
  const st = { ...seedSetup(), ledger: [] };
  let flow = null;
  let last = null;
  for (const l of lines) {
    last = setupTurn(flow, l, st, { lang });
    flow = last?.flow ?? null;
  }
  return last;
};

test('voice setup: name, code, price, then stages with rates → one new design', () => {
  const r = talk(['Naya design: kurta pajama, code 12, daam 900', 'katai 10 rupaye, silai 25, press aur packing', 'haan']);
  const p = r.save.product;
  assert.deepEqual([p.code, p.name.en, p.price], ['12', 'Kurta Pajama', 900]);
  assert.deepEqual(p.stages.map((s) => [s.name.en, s.rate]), [['Katai', 10], ['Silai', 25], ['Press', ''], ['Packing', '']]);
  assert.equal(new Set(p.stages.map((s) => s.id)).size, 4);
});

test('voice setup: one sentence with stages; English; names that exist are refused', () => {
  const r = talk(['new design dupatta price 300 stages: weaving 15, dyeing 8, packing', 'yes'], 'en');
  assert.deepEqual(r.save.product.stages.map((s) => s.name.en), ['Weaving', 'Dyeing', 'Packing']);
  const st = seedSetup();
  const again = setupTurn(null, `naya design ${st.products[0].name.en}`, { ...st, ledger: [] });
  assert.equal(again.flow.asking, 'name');
  assert.equal(talk(['naya design lehenga, stage: katai, silai', 'nahi']).save, undefined);
  assert.equal(setupTurn(null, 'naya order sharma 500 saree', { ...st, ledger: [] }), null);
  assert.deepEqual(parseStages('कटाई, सिलाई 40, कढ़ाई 60 रुपये, पैकिंग').map((s) => s.rate), [null, 40, 60, null]);
});
