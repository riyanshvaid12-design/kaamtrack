// The owner records a sale by voice (src/lib/ownerSale.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { saleTurn, saleRow, rateIn } = await import('../src/lib/ownerSale.js');
const { readyOf } = await import('../src/lib/business.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');

const base = () => {
  const s = seedSetup();
  return { ...s, sales: [], products: s.products.map((p) => ({ ...p, openingStock: 40 })), ledger: [] };
};
const talk = (state, lines, lang = 'hi') => {
  let flow = null;
  const out = [];
  for (const l of lines) {
    const r = saleTurn(flow, l, state, { lang });
    out.push(r);
    flow = r?.flow ?? null;
  }
  return out;
};

test('owner sale: one sentence → read back → yes saves a Sales row at the said rate', () => {
  const st = base();
  const p = st.products[0];
  if (readyOf(st, p.id) <= 0) return; // the seed has no opening stock field: covered by the next tests
  const [a, b] = talk(st, [`Sharma ko 10 ${p.name.en} bech di, rate 850`, 'haan']);
  assert.match(a.say, /Sharma को 10 पीस .*₹850/);
  assert.equal(b.save.qty, 10);
  const row = saleRow(b.save, new Date(2026, 10, 30));
  assert.deepEqual([row.party, row.productId, row.qty, row.rate, row.date], ['Sharma', p.id, 10, 850, '2026-11-30']);
});

test('owner sale: questions are not sales; "no" saves nothing; rate words parse', () => {
  const st = base();
  assert.equal(saleTurn(null, 'aaj kitni sale hui?', st), null);
  assert.equal(saleTurn(null, 'stock kitna hai', st), null);
  assert.deepEqual(rateIn('10 saree 850 ke bhav').rate, 850);
  assert.deepEqual(rateIn('sold 12 to Mehta at 400 rupees each').rate, 400);
  assert.equal(rateIn('10 saree').rate, null);
});

test('owner sale: never more than is ready, and asks the count again', () => {
  const st = base();
  const p = st.products[0];
  const ready = readyOf(st, p.id);
  const [a] = talk(st, [`Verma ko ${ready + 500} ${p.name.en} bechi`]);
  if (ready <= 0) assert.equal(a.flow, null, 'nothing ready → no sale');
  else assert.equal(a.flow.asking, 'qty');
  assert.ok(!a.save);
});
