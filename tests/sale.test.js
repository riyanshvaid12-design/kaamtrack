// Voice sales and the stock/order maths behind them.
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
const { parseSale } = await import('../src/lib/parseSale.js');
const { findOrder, readyOf, validateSale, briefing } = await import('../src/lib/business.js');
const { applyRules, checkShape } = await import('../server/rules.js');

const plain = (s) => String(s ?? '').normalize('NFC').replace(/़/g, '');
const setup = seedSetup(); // saree ₹4500 (90 opening, 50 already sold → 40 ready), kurta ₹650 (60 ready)

function chat({ lang = 'hi', ledger = [] } = {}) {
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
    state: () => testStore.state,
    sales: () => testStore.state.ledger.filter((e) => e.type === 'sale'),
  };
}

test('parseSale: Hindi, Hinglish and English phrasings', () => {
  const ctx = { products: setup.products, orders: setup.orders, parties: setup.sales.map((r) => r.party) };
  const cases = [
    ['50 साड़ी बेच दी गुप्ता जी को', 50, 'गुप्ता जी (दिल्ली)'], // a known customer is named in full
    ['गुप्ता जी को पचास साड़ी बेची', 50, 'गुप्ता जी (दिल्ली)'],
    ['sold 50 sarees to Gupta ji', 50, 'Gupta Ji'],
    ['10 kurte beche sharma ko', 10, 'sharma'],
    ['बीस साड़ी मेहता साड़ी भंडार को बेची', 20, 'मेहता साड़ी भंडार'],
    ['sell 5 kurta', 5, null],
  ];
  assert.equal(parseSale('रमेश जी को 5 साड़ी बेची', ctx).party, 'रमेश जी');
  for (const [text, sold, party] of cases) {
    const r = parseSale(text, ctx);
    assert.equal(r?.intent, 'sale', text);
    assert.equal(r.sold, sold, text);
    assert.equal(r.party, party, text);
  }
  const o = parseSale('ऑर्डर 12 के 40 पीस डिलीवर कर दिए', ctx);
  assert.equal(o.orderId, 'o-12');
  assert.equal(o.productId, 'p-saree');
  assert.equal(o.sold, 40);
  assert.equal(parseSale('10 kurte beche', ctx).namedProductId, 'p-kurta');
  assert.equal(parseSale('बुनाई के 100 पीस निकल गए', ctx), null);
});

test('voice sale: sentence → read-back with catalogue price → हाँ saves a sale event', () => {
  const c = chat();
  const r = c.say('20 साड़ी बेच दी गुप्ता जी को');
  assert.match(r, /20 पीस बिके, गुप्ता जी \(दिल्ली\) को/);
  assert.match(r, /₹4,500/);
  assert.match(r, /₹90,000/);
  assert.match(c.yes(), /दर्ज हो गया/);
  const [e] = c.sales();
  assert.equal(e.qty, 20);
  assert.equal(e.price, 4500);
  assert.equal(e.amount, 90000);
  assert.equal(readyOf(c.state(), 'p-saree'), 20);
});

test('selling more than ready stock: says how many are ready and asks again', () => {
  const c = chat();
  const r = c.say('100 साड़ी बेची');
  assert.match(r, /सिर्फ 40 पीस तैयार स्टॉक में/);
  assert.match(c.say('30'), /30 पीस बिके/);
});

test('design missing → asks which design, then how many', () => {
  const c = chat();
  assert.match(c.say('माल बेचा'), /कौन सा डिजाइन/);
  assert.match(c.say('कुर्ता'), /कितने पीस बिके/);
  assert.match(c.say('पांच'), /5 पीस बिके — 5 × ₹650 = ₹3,250/);
});

test('English sale with order number links the order', () => {
  const c = chat({ lang: 'en' });
  const r = c.say('order 12 ke 10 saree deliver kiye');
  assert.match(r, /10 pieces sold \(order 12\)/);
  c.yes();
  assert.equal(c.sales()[0].orderId, 'o-12');
  assert.equal(findOrder(c.state(), '12').delivered, 10);
});

test('"नहीं, 15" during a sale read-back corrects the count', () => {
  const c = chat();
  c.say('20 साड़ी बेची');
  assert.match(c.say('नहीं, 15'), /15 पीस बिके/);
});

test('a sale can be cancelled with "रद्द करो"', () => {
  const c = chat();
  c.say('20 साड़ी बेची');
  c.yes();
  assert.match(c.say('पिछली एंट्री रद्द करो'), /वजह/);
  assert.match(c.say('गलत गिनती'), /20 पीस बिक्री/);
  c.yes();
  assert.equal(readyOf(c.state(), 'p-saree'), 40);
});

test('server rules: price is set by the server, over-selling refused', () => {
  const state = { ...setup, ledger: [] };
  const sale = { id: 's1', ts: Date.now(), type: 'sale', workerId: 7, productId: 'p-saree', qty: 10, price: 1 };
  assert.equal(checkShape(sale), null);
  const ok = applyRules(sale, state);
  assert.equal(ok.ok, true);
  assert.equal(ok.event.price, 4500);
  assert.equal(ok.event.amount, 45000);
  assert.equal(applyRules({ ...sale, qty: 41 }, state).code, 'not-enough-stock');
  assert.equal(validateSale({ ...sale, qty: 0 }, state).code, 'bad-count');
});

test('orders and briefing', () => {
  const state = { ...setup, ledger: [] };
  assert.equal(findOrder(state, '11').status, 'delivered');
  const o12 = findOrder(state, '12');
  assert.equal(o12.status, 'in-production');
  assert.equal(o12.made, 40); // the 40 ready sarees can go to order 12
  const b = briefing(state, 'all');
  assert.equal(b.salesQty, 50);
  assert.equal(b.revenue, 225000);
  assert.equal(b.ordersOpen, 2);
});

// ---------- raw material use, wages, export ----------
const biz = await import('../src/lib/business.js');

test('raw material goes down as stages report work (good + rejected)', () => {
  const ledger = [
    { id: 'w1', ts: Date.now(), type: 'work', workerId: 12, productId: 'p-saree', stageId: 's-weave', good: 18, rejected: 2, reason: 'x' },
    { id: 'w2', ts: Date.now(), type: 'work', workerId: 7, productId: 'p-kurta', stageId: 'k-cut', good: 40, rejected: 0, reason: '' },
  ];
  const state = { ...setup, ledger };
  const raw = Object.fromEntries(biz.rawMaterials(state).map((r) => [r.item, r]));
  assert.equal(raw['रेशम धागा / Silk yarn'].used, 10); // 20 × 0.5 kg
  assert.equal(raw['रेशम धागा / Silk yarn'].left, 110);
  assert.equal(raw['कॉटन कपड़ा / Cotton fabric'].used, 90); // 40 × 2.25 m
  assert.equal(raw['रंग / Dye'].used, 0); // dyeing has not reported yet
  const reversed = { ...state, ledger: [...ledger, { id: 'r1', type: 'reversal', reverses: 'w1', workerId: 12, ts: Date.now() }] };
  assert.equal(biz.rawMaterials(reversed).find((r) => r.item.startsWith('रेशम')).used, 0);
  const cover = biz.materialCover(state).find((c) => c.productId === 'p-saree');
  assert.equal(cover.canMake, 220); // silk: 110 kg left ÷ 0.5 — the tightest material
  assert.match(cover.limitedBy, /Silk/);
});

test('draft wage sheet and owner approval', () => {
  const ts = Date.now();
  const ledger = [{ id: 'w1', ts, type: 'work', workerId: 12, productId: 'p-saree', stageId: 's-weave', good: 10, rejected: 0, reason: '' }];
  let state = { ...setup, ledger };
  let row = biz.wageSheet(state, 'week').rows.find((r) => r.workerId === 12);
  assert.equal(row.amount, 1200); // 10 × ₹120
  assert.equal(row.status, 'draft');
  const { from, to } = biz.wageSheet(state, 'week');
  const approval = { id: 'a1', ts, type: 'wage-approval', workerId: 0, payee: 12, from, to, pieces: 10, amount: 1200 };
  assert.equal(checkShape(approval), null);
  assert.equal(applyRules(approval, state).ok, true);
  assert.equal(applyRules({ ...approval, payee: 999 }, state).code, 'unknown-worker');
  state = { ...state, ledger: [...ledger, approval] };
  assert.equal(biz.wageSheet(state, 'week').rows.find((r) => r.workerId === 12).status, 'approved');
  state = { ...state, ledger: [...state.ledger, { ...ledger[0], id: 'w2', good: 5 }] };
  assert.equal(biz.wageSheet(state, 'week').rows.find((r) => r.workerId === 12).status, 'changed');
});

test('export CSV has every section', () => {
  const csv = biz.exportCsv({ ...setup, ledger: [] }, 'week', 'en');
  for (const h of ['Ready stock', 'Sales', 'Wages', 'Raw material', 'Orders']) assert.match(csv, new RegExp(h));
  assert.match(csv, /Gupta|गुप्ता/);
});

test('raw-material alerts: running low for open orders, and used more than bought', () => {
  const low = { ...setup, ledger: [], purchases: setup.purchases.map((r) => (r.item.startsWith('रेशम') ? { ...r, qty: 20 } : r)) };
  const alerts = biz.materialAlerts(low, 'en');
  assert.ok(alerts.some((a) => a.tone === 'warn' && /Silk yarn is running low: enough for 40 more/.test(a.text)));
  const over = { ...low, ledger: [{ id: 'w1', ts: Date.now(), type: 'work', workerId: 12, productId: 'p-saree', stageId: 's-weave', good: 50, rejected: 0, reason: '' }] };
  assert.ok(biz.materialAlerts(over, 'en').some((a) => a.tone === 'dispute' && /enter the purchase/.test(a.text)));
});

test('wages: approve → paid, no double payment, new work re-opens', () => {
  const ts = Date.now();
  const work = { id: 'w1', ts, type: 'work', workerId: 12, productId: 'p-saree', stageId: 's-weave', good: 10, rejected: 0, reason: '' };
  let state = { ...setup, ledger: [work] };
  const { from, to } = biz.wageSheet(state, 'week');
  const approval = { id: 'a1', ts, type: 'wage-approval', workerId: 0, payee: 12, from, to, pieces: 10, amount: 1200 };
  const paid = { id: 'p1', ts, type: 'wage-paid', workerId: 0, payee: 12, from, to, pieces: 10, amount: 1200 };
  assert.equal(checkShape(paid), null);
  assert.equal(applyRules(paid, state).code, 'not-approved'); // can't pay before approving
  state = { ...state, ledger: [...state.ledger, approval] };
  assert.equal(applyRules(paid, state).ok, true);
  state = { ...state, ledger: [...state.ledger, paid] };
  assert.equal(biz.wageSheet(state, 'week').rows.find((r) => r.workerId === 12).status, 'paid');
  assert.equal(applyRules({ ...paid, id: 'p2' }, state).code, 'not-approved'); // no double pay
  // 5 more pieces after payment → changed; approve 1800 → only 600 is due
  state = { ...state, ledger: [...state.ledger, { ...work, id: 'w2', good: 5 }] };
  assert.equal(biz.wageSheet(state, 'week').rows.find((r) => r.workerId === 12).status, 'changed');
  state = { ...state, ledger: [...state.ledger, { ...approval, id: 'a2', pieces: 15, amount: 1800 }] };
  assert.equal(applyRules({ ...paid, id: 'p3', pieces: 15, amount: 1800 }, state).code, 'not-approved');
  assert.equal(applyRules({ ...paid, id: 'p3', pieces: 15, amount: 600 }, state).ok, true);
});
