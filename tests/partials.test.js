// Order-behind warning, voice orders, audit checks/filters and the owner's briefing.
// Run: npm test   (or: node --test tests/*.test.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { seedSetup } = await import('../src/lib/ledgerShape.js');
const biz = await import('../src/lib/business.js');
const { behindOf, finishPace, orderStatuses } = biz;
const { isNewOrder, parseOrderFields, mergeOrder, missingOf, orderRow, orderSpeech } = await import('../src/lib/ownerOrder.js');
const { auditChecks, auditFilter } = await import('../src/lib/auditChecks.js');
const { answerOwner } = await import('../src/lib/ownerAssistant.js');

const plain = (s) => String(s ?? '').normalize('NFC').replace(/़/g, '');
const setup = seedSetup();
const products = setup.products;
const saree = products.find((p) => p.id === 'p-saree');
const lastStage = saree.stages.at(-1).id;
const DAY = 86400000;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n) => iso(new Date(Date.now() + n * DAY));

// ---------- order behind ----------
test('behindOf: enough pace → on time; too slow → days behind; no pace near due → behind', () => {
  const now = new Date(2026, 10, 30);
  assert.deepEqual(behindOf({ due: '2026-12-09', pending: 100, queue: 100, pace: 20, late: false }, now), { behind: false, behindDays: 0, daysLeft: 10 });
  assert.deepEqual(behindOf({ due: '2026-12-04', pending: 100, queue: 100, pace: 10, late: false }, now), { behind: true, behindDays: 5, daysLeft: 5 });
  assert.equal(behindOf({ due: '2026-12-03', pending: 50, queue: 50, pace: 0, late: false }, now).behind, true);
  assert.equal(behindOf({ due: '2027-01-30', pending: 50, queue: 50, pace: 0, late: false }, now).behind, false);
  assert.equal(behindOf({ due: '2026-11-01', pending: 50, queue: 50, pace: 1, late: true }, now).behind, false); // overdue says it instead
  assert.equal(behindOf({ due: '2026-12-03', pending: 0, queue: 0, pace: 0, late: false }, now).behind, false);
});

test('finishPace counts only the last stage over the last 7 days', () => {
  const ledger = [
    { id: 'a', ts: Date.now() - DAY, type: 'work', productId: 'p-saree', stageId: lastStage, good: 70, rejected: 0 },
    { id: 'b', ts: Date.now() - 20 * DAY, type: 'work', productId: 'p-saree', stageId: lastStage, good: 700, rejected: 0 },
    { id: 'c', ts: Date.now(), type: 'work', productId: 'p-saree', stageId: saree.stages[0].id, good: 500, rejected: 0 },
  ];
  assert.equal(finishPace(ledger, saree), 10);
});

test('orderStatuses flags an order that will miss its date at the current pace', () => {
  const state = { ...setup, ledger: [], sales: [], orders: [{ id: 'o1', number: '1', customer: 'Sharma', productId: 'p-saree', qty: 500, due: inDays(3) }] };
  const o = orderStatuses(state).find((x) => x.id === 'o1');
  assert.equal(o.overdue, false);
  assert.equal(o.behind, true);
  assert.equal(o.behindDays, null); // nothing finished lately
  const b = biz.briefing(state);
  assert.equal(b.ordersBehind, 1);
});

// ---------- voice orders ----------
const NOW = new Date(2026, 10, 30);
test('isNewOrder only for "new order" sentences, not order questions', () => {
  assert.equal(isNewOrder('नया ऑर्डर शर्मा 500 साड़ी'), true);
  assert.equal(isNewOrder('naya order likho'), true);
  assert.equal(isNewOrder('new order for Gupta'), true);
  assert.equal(isNewOrder('ऑर्डर 12 कहाँ है'), false);
  assert.equal(isNewOrder('order 7 complete hua?'), false);
});

test('parseOrderFields: customer, design, quantity and due date in Hindi, Hinglish and English', () => {
  assert.deepEqual(parseOrderFields('नया ऑर्डर शर्मा टेक्सटाइल्स, डिज़ाइन 7, 500 साड़ी, 20 तारीख़ तक', { products, now: NOW }), {
    customer: 'शर्मा टेक्सटाइल्स', productId: 'p-saree', qty: 500, due: '2026-12-20',
  });
  assert.deepEqual(parseOrderFields('naya order Sharma Textiles design 7 paanch sau saree 20 tareekh tak', { products, now: NOW }), {
    customer: 'Sharma Textiles', productId: 'p-saree', qty: 500, due: '2026-12-20',
  });
  assert.deepEqual(parseOrderFields('new order for Gupta Traders, 300 kurta, in 10 days', { products, now: NOW }), {
    customer: 'Gupta Traders', productId: 'p-kurta', qty: 300, due: '2026-12-10',
  });
  assert.equal(parseOrderFields('नया ऑर्डर गुप्ता 200 कुर्ते 15 दिसंबर', { products, now: NOW }).due, '2026-12-15');
  assert.equal(parseOrderFields('order likho mehta 150 saree kal tak', { products, now: NOW }).due, '2026-12-01');
});

test('missing pieces are asked, answers are merged, the row gets the next number', () => {
  const d = parseOrderFields('naya order dedh sau saree', { products, now: NOW });
  assert.deepEqual(missingOf(d), ['customer']);
  assert.match(plain(orderSpeech('hi', 'ask', { draft: d })), /किस ग्राहक का/);
  const full = mergeOrder(d, 'राजेश ट्रेडर्स', { products, asking: 'customer', now: NOW });
  assert.equal(full.customer, 'राजेश ट्रेडर्स');
  assert.equal(full.qty, 150);
  const row = orderRow(full, [{ number: '11' }, { number: '12' }], NOW);
  assert.equal(row.number, '13');
  assert.equal(row.due, '2026-12-07'); // default: a week from today
  assert.match(orderSpeech('en', 'confirm', { draft: full, products }), /New order: राजेश ट्रेडर्स, Banarasi Silk Saree \(design 7\), 150 pieces/);
});

// ---------- audit ----------
test('auditChecks: pieces, stock and wages add up; a negative stock is flagged', () => {
  const ledger = [{ id: 'w1', ts: Date.now(), type: 'work', workerId: 7, productId: 'p-saree', stageId: saree.stages[0].id, good: 10, rejected: 0 }];
  const ok = auditChecks({ ...setup, ledger }, 'en');
  assert.ok(ok.some((c) => c.group === 'pieces' && c.tone === 'ok'));
  assert.ok(ok.filter((c) => c.group === 'stock').every((c) => c.tone === 'ok'));
  const oversold = { ...setup, ledger, sales: [{ id: 's1', date: iso(new Date()), productId: 'p-kurta', qty: 9999, rate: 1 }] };
  assert.ok(auditChecks(oversold, 'en').some((c) => c.group === 'stock' && c.tone === 'dispute'));
});

test('auditFilter keeps a correction together with the entry it corrects', () => {
  const ledger = [
    { id: 'a', ts: 1, type: 'work', workerId: 7, productId: 'p-saree', stageId: 's-weave', good: 5 },
    { id: 'b', ts: 2, type: 'work', workerId: 8, productId: 'p-kurta', stageId: 'k-cut', good: 5 },
    { id: 'c', ts: 3, type: 'reversal', workerId: 7, reverses: 'a', reason: 'x' },
  ];
  assert.deepEqual([...auditFilter(ledger, { productId: 'p-saree' })].sort(), ['a', 'c']);
  assert.deepEqual([...auditFilter(ledger, { workerId: '8' })], ['b']);
  assert.deepEqual([...auditFilter(ledger, { from: 2 })].sort(), ['b', 'c']);
});

// ---------- owner briefing ----------
test('the spoken briefing mentions orders that are behind', () => {
  const state = { ...setup, ledger: [], sales: [], orders: [{ id: 'o1', number: '1', customer: 'Sharma', productId: 'p-saree', qty: 500, due: inDays(3) }] };
  const hi = answerOwner('आज का स्टेटस', state, { lang: 'hi', biz });
  assert.equal(hi.intent, 'briefing');
  assert.match(plain(hi.text), /समय पर नहीं बनेंगे/);
  const en = answerOwner("today's briefing", state, { lang: 'en', biz });
  assert.match(en.text, /behind/);
});
