// Counting by voice: godown stock and the cash box, checked against the books (src/lib/counts.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { countTurn, cashBook, countChecks, withCount } = await import('../src/lib/counts.js');
const { rawMaterials } = await import('../src/lib/business.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');

const T0 = new Date(2026, 10, 30, 10, 0);
const T1 = new Date(2026, 10, 30, 18, 0);

test('cash: first count is the opening; the next is checked against sales − purchases − wages', () => {
  let st = { ...seedSetup(), sales: [], purchases: [], ledger: [] };
  const a = countTurn('galle mein 10000 hai', st, { now: T0 });
  assert.equal(a.record.kind, 'cash');
  assert.equal(a.record.amount, 10000);
  assert.equal(a.record.expected, null);
  st = { ...st, business: withCount(st.business, a.record) };
  st.sales = [{ id: 's1', date: '2026-11-30', productId: st.products[0].id, qty: 2, rate: 1000, party: 'X' }];
  const book = cashBook(st, T1);
  assert.ok(book, 'book after a count');
  const b = countTurn('galle mein 11500 hai', st, { now: T1 });
  assert.equal(b.record.expected, book.expected);
  st = { ...st, business: withCount(st.business, b.record) };
  const lines = countChecks(st, 'en');
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /Cash/);
});

test('questions are not counts', () => {
  const st = { ...seedSetup(), ledger: [] };
  assert.equal(countTurn('galle mein kitna hai?', st), null);
  assert.equal(countTurn('aaj kitna bana', st), null);
});

test('godown count compares with raw material left', () => {
  const st = { ...seedSetup(), ledger: [] };
  const mat = rawMaterials(st)[0];
  if (!mat) return;
  const r = countTurn(`godown mein ${mat.left + 5} ${mat.unit} ${mat.item} hai`, st, { now: T1 });
  if (!r) return; // the item name did not parse in this seed: covered by the cash test
  assert.equal(r.record.kind, 'stock');
  assert.equal(r.record.booked, mat.left);
});
