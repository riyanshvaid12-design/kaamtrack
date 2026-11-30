// Sizes per design, purchase orders and lost-update-safe setup saves.
// Run: npm test   (or: node --test tests/*.test.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./stubs/hooks.mjs', import.meta.url);
const { useReportSession } = await import('../src/lib/reportSession.js');
const { testStore } = await import('./stubs/store.mjs');
const { spoken } = await import('./stubs/voice.mjs');
const { __reset } = await import('./stubs/react.mjs');
const { seedSetup } = await import('../src/lib/ledgerShape.js');
const { parseSize, needsSize, resolveSize } = await import('../src/lib/sizes.js');
const biz = await import('../src/lib/business.js');
const { applyRules, checkShape } = await import('../server/rules.js');
const { diffSetup, applySetupPatch, isEmptyPatch } = await import('../src/lib/setupPatch.js');

const plain = (s) => String(s ?? '').normalize('NFC').replace(/़/g, '');
const base = seedSetup();
// Kurta with sizes from stitching on; L costs more. Saree stays without sizes.
const SIZES = [
  { id: 'z-s', label: 'S', price: '', openingStock: 0 },
  { id: 'z-m', label: 'M', price: '', openingStock: 10 },
  { id: 'z-l', label: 'L', price: 700, openingStock: 5 },
  { id: 'z-xl', label: 'XL', price: 750, openingStock: 0 },
];
const setup = {
  ...base,
  products: base.products.map((p) => (p.id === 'p-kurta' ? { ...p, sizes: SIZES, sizeFrom: 'k-stitch' } : p)),
};
const kurta = setup.products.find((p) => p.id === 'p-kurta');
const now = Date.now();
// 100 cut, 100 handed to stitching and received (so stitching has 100 to work on).
const cutLedger = [
  { id: 'c1', ts: now, type: 'work', workerId: 7, productId: 'p-kurta', stageId: 'k-cut', good: 100, rejected: 0, reason: '' },
];

function chat(ledger = cutLedger, lang = 'hi') {
  __reset();
  testStore.state = { lang, ledger: [...ledger], ...setup };
  const s = useReportSession();
  s.pickWorker(7);
  return {
    say(text) {
      spoken.length = 0;
      s.handleTyped(text);
      return plain(spoken.at(-1));
    },
    yes: () => (spoken.length = 0, s.answer('yes'), plain(spoken.at(-1))),
    last: () => testStore.state.ledger.at(-1),
    state: () => testStore.state,
  };
}
/** Stitching has the cut pieces in hand (handover confirmed with "मिले"). */
function stitchReady() {
  const c = chat();
  c.say('कुर्ता सिलाई 100 मिले');
  c.yes();
  assert.equal(c.last().type, 'receive');
  return c;
}

test('parseSize: letters only next to the word size, full words anywhere', () => {
  assert.equal(parseSize('20 kurte L size', kurta).canon, 'L');
  assert.equal(parseSize('20 kurte L size', kurta).text, '20 kurte');
  assert.equal(parseSize('सिलाई 20 पीस मीडियम', kurta).canon, 'M');
  assert.equal(parseSize('XL के 10 बने', kurta).canon, 'XL');
  assert.equal(parseSize('एल साइज़ के 20 कुर्ते', kurta).canon, 'L');
  assert.equal(parseSize('M', kurta), null); // a lone letter needs the question first
  assert.equal(parseSize('M', kurta, { asked: true }).canon, 'M');
  assert.equal(parseSize('सिलाई 50 पीस', kurta), null);
  assert.equal(parseSize('2 ख़राब, साइज़ बड़ा था', kurta), null); // a reject reason, not a size
  const saree = { sizes: [{ id: 'a', label: '5.5 मीटर' }, { id: 'b', label: '6.3 मीटर' }] };
  assert.equal(resolveSize(saree, parseSize('10 साड़ी 6.3 मीटर वाली', saree).canon), 'b');
  assert.equal(resolveSize(saree, parseSize('6.3', saree, { asked: true }).canon), 'b');
});

test('stages before the size stage never ask; from it on the size is asked and saved', () => {
  assert.equal(needsSize(kurta, 'k-cut'), false);
  assert.equal(needsSize(kurta, 'k-stitch'), true);
  assert.equal(needsSize(kurta, 'k-pack'), true);
  const c = chat([]);
  const r = c.say('कुर्ता कटाई 30 पीस');
  assert.doesNotMatch(r, /साइज/);
  c.yes();
  assert.equal(c.last().stageId, 'k-cut');
  assert.equal(c.last().sizeId, undefined);
});

test('stitching without a size → "कौन सा साइज़?" → "L" → saved with the size', () => {
  const c = stitchReady();
  const r = c.say('कुर्ता सिलाई 20 पीस');
  assert.match(r, /कौन सा साइज/);
  assert.match(r, /S, M, L, XL/);
  const rb = c.say('L');
  assert.match(rb, /\(L\)/);
  c.yes();
  assert.equal(c.last().type, 'work');
  assert.equal(c.last().sizeId, 'z-l');
  assert.equal(c.last().good, 20);
});

test('"20 kurte L size silai" in one sentence needs no question', () => {
  const c = stitchReady();
  const r = c.say('सिलाई 20 कुर्ते L size');
  assert.doesNotMatch(r, /कौन सा साइज/);
  assert.match(r, /\(L\)/);
  c.yes();
  assert.equal(c.last().sizeId, 'z-l');
});

test('designs without sizes work exactly as before', () => {
  const c = chat([]);
  const r = c.say('साड़ी बुनाई 10 पीस');
  assert.doesNotMatch(r, /साइज/);
  c.yes();
  assert.equal(c.last().sizeId, undefined);
});

test('ready stock per size, size price, and size-aware sales', () => {
  const ledger = [
    ...['k-cut', 'k-stitch', 'k-press'].map((stageId, i) => ({ id: `w${i}`, ts: now, type: 'work', workerId: 7, productId: 'p-kurta', stageId, good: 30, rejected: 0, reason: '', ...(i ? { sizeId: 'z-l' } : {}) })),
    { id: 'w9', ts: now, type: 'work', workerId: 7, productId: 'p-kurta', stageId: 'k-pack', good: 30, rejected: 0, reason: '', sizeId: 'z-l' },
  ];
  const state = { ...setup, ledger };
  const row = biz.readyStock(state).find((r) => r.productId === 'p-kurta');
  const by = Object.fromEntries(row.bySize.map((b) => [b.sizeId ?? 'none', b]));
  assert.equal(by['z-l'].ready, 35); // 5 opening + 30 packed
  assert.equal(by['z-m'].ready, 10);
  assert.equal(by.none.ready, 60); // the design's old opening stock has no size
  assert.equal(row.ready, 105);
  const sale = { id: 's1', ts: now, type: 'sale', workerId: 7, productId: 'p-kurta', qty: 10, sizeId: 'z-l' };
  assert.equal(checkShape(sale), null);
  const ok = applyRules(sale, state);
  assert.equal(ok.ok, true);
  assert.equal(ok.event.price, 700);
  assert.equal(biz.validateSale({ ...sale, sizeId: 'z-m' }, state).price, 650); // empty size price → design price
  assert.equal(applyRules({ ...sale, qty: 11, sizeId: 'z-m' }, state).code, 'not-enough-stock');
  assert.equal(applyRules({ ...sale, sizeId: 'nope' }, state).code, 'unknown-size');
  assert.equal(biz.validateSale({ ...sale, sizeId: undefined, qty: 100 }, state).ok, true); // no size → design total, as before
});

test('voice sale of a design with sizes asks the size', () => {
  const c = chat([]);
  const r = c.say('10 कुर्ते बेचे');
  assert.match(r, /कौन सा साइज/);
  const rb = c.say('मीडियम');
  assert.match(rb, /10 पीस बिके/);
  assert.match(rb, /₹6,500/);
  c.yes();
  assert.equal(c.last().type, 'sale');
  assert.equal(c.last().sizeId, 'z-m');
  assert.equal(biz.sizeReadyOf(c.state(), 'p-kurta', 'z-m'), 0);
});

test('purchase orders: ordered → part → received adds stock only on arrival', () => {
  const item = 'रेशम धागा / Silk yarn';
  const po = { id: 'po1', number: '1', item, unit: 'kg', qty: 100, rate: 3000, party: 'Sharma Traders', date: '2026-11-29', due: '2026-12-01' };
  let state = { ...setup, ledger: [], purchaseOrders: [po] };
  const before = biz.rawMaterials(state).find((r) => r.item === item);
  assert.equal(biz.purchaseOrderStatuses(state)[0].status, 'ordered');
  assert.equal(before.onOrder, 100);
  state = { ...state, purchases: [...state.purchases, { id: 'r1', date: '2026-11-29', item, unit: 'kg', qty: 40, rate: 3000, party: 'Sharma Traders', poId: 'po1' }] };
  const st = biz.purchaseOrderStatuses(state)[0];
  assert.equal(st.status, 'part');
  assert.equal(st.pending, 60);
  const after = biz.rawMaterials(state).find((r) => r.item === item);
  assert.equal(after.qty, before.qty + 40);
  assert.equal(after.onOrder, 60);
  state = { ...state, purchases: [...state.purchases, { id: 'r2', date: '2026-11-30', item, unit: 'kg', qty: 60, rate: 3000, poId: 'po1' }] };
  assert.equal(biz.purchaseOrderStatuses(state)[0].status, 'received');
  assert.equal(biz.purchaseOrderStatuses({ ...state, purchaseOrders: [{ ...po, cancelled: true }] })[0].status, 'cancelled');
});

test('two phones editing setup at once keep each other\'s rows', () => {
  const server0 = { ...setup, ledger: undefined };
  // Phone A adds a sale; phone B (same starting point) adds a purchase and edits an order.
  const a = { ...server0, sales: [...server0.sales, { id: 'sa', productId: 'p-saree', qty: 2, date: '2026-11-29' }] };
  const b = {
    ...server0,
    purchases: [...server0.purchases, { id: 'pb', item: 'Dye', unit: 'kg', qty: 5, rate: 10, date: '2026-11-29' }],
    orders: server0.orders.map((o, i) => (i === 0 ? { ...o, qty: 999 } : o)),
  };
  const pa = diffSetup(server0, a);
  const pb = diffSetup(server0, b);
  assert.deepEqual(Object.keys(pa.lists), ['sales']);
  let server = applySetupPatch(server0, pa);
  server = applySetupPatch(server, pb);
  assert.ok(server.sales.some((r) => r.id === 'sa'));
  assert.ok(server.purchases.some((r) => r.id === 'pb'));
  assert.equal(server.orders[0].qty, 999);
  assert.equal(server.orders.length, server0.orders.length);
  // Removing a row removes only that row.
  const c = { ...server, sales: server.sales.filter((r) => r.id !== 'sa') };
  assert.deepEqual(applySetupPatch(server, diffSetup(server, c)).sales.map((r) => r.id), c.sales.map((r) => r.id));
  assert.ok(isEmptyPatch(diffSetup(server, server)));
});
