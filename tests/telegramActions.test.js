// The owner places an order, a purchase or a sale from Telegram (server/ownerActions.js +
// server/telegram.js), against the app's real readers and a MOCKED Telegram API — no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const { createOwnerActions } = await import('../server/ownerActions.js');
const { createTelegram } = await import('../server/telegram.js');
const { checkSetup, checkShape, applyRules } = await import('../server/rules.js');
const { seedState, stampEvent } = await import('../src/lib/ledgerShape.js');
const { readyOf } = await import('../src/lib/business.js');

/** A small server stand-in: the same setup check index.js runs before saving. */
function world() {
  const state = seedState({ id: 'test', label: 'test' });
  const saves = [];
  const actions = createOwnerActions({
    getState: () => state,
    appendEvent(fields) {
      const incoming = { id: `e-t-${state.ledger.length}-${Math.random().toString(36).slice(2, 6)}`, ts: Date.now(), ...fields };
      if (checkShape(incoming)) return { ok: false, code: 'malformed' };
      const v = applyRules(incoming, state);
      if (!v.ok) return { ok: false, code: v.code };
      const event = stampEvent(state, v.event);
      state.ledger.push(event);
      return { ok: true, event };
    },
    saveSetup(next) {
      const error = checkSetup(next);
      if (error) return error;
      saves.push(next);
      Object.assign(state, next);
      return null;
    },
  });
  return { state, actions, saves };
}

test('order: a full draft becomes the Orders-form row; bad drafts save nothing', () => {
  const { state, actions } = world();
  const n = state.orders.length;
  const r = actions.addOrder({ customer: ' Sharma Textiles ', productId: 'p-saree', qty: 500, due: '2026-12-20' });
  assert.equal(r.ok, true);
  const row = state.orders.at(-1);
  assert.deepEqual([row.customer, row.productId, row.qty, row.due], ['Sharma Textiles', 'p-saree', 500, '2026-12-20']);
  assert.ok(Number(row.number) > Math.max(...state.orders.slice(0, -1).map((o) => Number(o.number) || 0)));
  for (const bad of [
    { customer: 'X', productId: 'p-nope', qty: 5 },
    { customer: 'X', productId: 'p-saree', qty: -5 },
    { customer: 'X', productId: 'p-saree', qty: 2.5 },
    { customer: '', productId: 'p-saree', qty: 5 },
    { customer: 'X', productId: 'p-saree', qty: 5, due: 'kal' },
    {},
  ]) assert.equal(actions.addOrder(bad).code, 'bad-order');
  assert.equal(state.orders.length, n + 1);
});

test('purchase: the Purchases-form row (stock goes up); a purchase order; bad ones save nothing', () => {
  const { state, actions } = world();
  const p = state.purchases.length;
  const r = actions.addPurchase({ kind: 'purchase', draft: { item: 'रेशम धागा / Silk yarn', unit: 'kg', qty: 40, rate: 600, party: 'Shah Yarn' } });
  assert.equal(r.ok, true);
  assert.equal(r.sheet, 'purchases');
  assert.deepEqual([state.purchases.at(-1).qty, state.purchases.at(-1).rate, state.purchases.at(-1).party], [40, 600, 'Shah Yarn']);
  const o = actions.addPurchase({ kind: 'order', draft: { item: 'ज़री', unit: 'kg', qty: 5, rate: null, party: null } });
  assert.equal(o.sheet, 'purchaseOrders');
  for (const bad of [
    { kind: 'purchase', draft: { item: '', unit: 'kg', qty: 4 } },
    { kind: 'purchase', draft: { item: 'x', unit: 'kg', qty: 0 } },
    { kind: 'purchase', draft: { item: 'x', unit: 'kg', qty: 4, rate: -1 } },
    { kind: 'weird', draft: { item: 'x', qty: 4 } },
  ]) assert.equal(actions.addPurchase(bad).code, 'bad-purchase');
  assert.equal(actions.addPurchase({ kind: 'receive', draft: { poId: 'no-such-po', qty: 3 } }).code, 'order-closed');
  assert.equal(state.purchases.length, p + 1);
});

test('sale: the Sales-sheet row; never more than the ready stock; bad ones save nothing', () => {
  const { state, actions } = world();
  const ready = readyOf(state, 'p-saree');
  assert.ok(ready > 0);
  const s = state.sales.length;
  const r = actions.addSale({ productId: 'p-saree', qty: 2, party: 'Gupta Ji', rate: 4500, orderId: null });
  assert.equal(r.ok, true);
  assert.deepEqual([state.sales.at(-1).qty, state.sales.at(-1).party, state.sales.at(-1).by], [2, 'Gupta Ji', 'owner-telegram']);
  assert.equal(readyOf(state, 'p-saree'), ready - 2, 'the sale counts against stock');
  assert.equal(actions.addSale({ productId: 'p-saree', qty: ready + 1, rate: 1 }).code, 'not-enough-stock');
  assert.equal(actions.addSale({ productId: 'p-nope', qty: 1 }).code, 'bad-sale');
  assert.equal(actions.addSale({ productId: 'p-saree', qty: 1.5 }).code, 'bad-sale');
  assert.equal(state.sales.length, s + 1);
});

// ---------- the bot itself ----------
function mockApi() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.url.includes('/file/')) return res.end(Buffer.from('OggS-fake-voice'));
      const method = req.url.split('/').pop();
      const json = body ? JSON.parse(body) : {};
      calls.push({ method, json });
      let result = true;
      if (method === 'getUpdates') result = [];
      else if (method === 'getFile') result = { file_path: 'voice/a.oga', file_size: 15 };
      else if (method === 'sendMessage') result = { message_id: calls.length };
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Connection', 'close');
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  return { server, calls, sent: () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.json) };
}
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));

async function bot({ heard = 'नया ऑर्डर Gupta, डिज़ाइन 3, 40 पीस' } = {}) {
  const mock = mockApi();
  const port = await listen(mock.server);
  process.env.TELEGRAM_API_URL = `http://127.0.0.1:${port}`;
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_test';
  process.env.TELEGRAM_CHAT_ID = '4242';
  const w = world();
  const answered = [];
  const brain = { answer: async (q) => (answered.push(q), 'उत्तर'), transcribe: async () => ({ ok: true, text: heard }) };
  const tg = createTelegram({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'kt-tga-')), getState: () => w.state, brain, actions: w.actions });
  const close = () => {
    tg.stop();
    mock.server.close();
    process.env.TELEGRAM_BOT_TOKEN = '';
    delete process.env.TELEGRAM_CHAT_ID;
  };
  const press = (msg, i, chat = 4242) =>
    tg.handle({ update_id: 1, callback_query: { id: 'cq', data: msg.reply_markup.inline_keyboard[0][i].callback_data, message: { chat: { id: chat }, message_id: 77, text: msg.text } } }).then(() => pause());
  const say = (text, chat = 4242) => tg.handle({ update_id: 1, message: { chat: { id: chat }, text } });
  const lastEdit = () => mock.calls.filter((c) => c.method === 'editMessageText').at(-1)?.json;
  return { ...w, tg, mock, close, press, say, answered, lastEdit };
}

test('order by text: asks what is missing, reads back with ✅ / ❌, saves once and only on ✅', async () => {
  const b = await bot();
  try {
    const n = b.state.orders.length;
    await b.say('नया ऑर्डर Sharma Textiles, 500 पीस');
    assert.match(b.mock.sent().at(-1).text, /कौन सा डिज़ाइन/);
    await b.say('डिज़ाइन 7');
    const confirm = b.mock.sent().at(-1);
    assert.match(confirm.text, /Sharma Textiles के लिए बनारसी सिल्क साड़ी \(डिज़ाइन 7\), 500 पीस/);
    assert.equal(confirm.reply_markup.inline_keyboard[0].length, 2);
    assert.ok(confirm.reply_markup.inline_keyboard[0][0].callback_data.length <= 64, 'Telegram allows 64 bytes');
    assert.equal(b.state.orders.length, n, 'nothing saved before ✅');
    await b.say('हाँ'); // typing yes never saves: only the button does
    assert.match(b.mock.sent().at(-1).text, /✅ बटन दबाइए/);
    assert.equal(b.state.orders.length, n);
    assert.equal(b.answered.length, 0, 'order turns never go to the question brain');

    await b.press(confirm, 0);
    assert.equal(b.state.orders.length, n + 1);
    assert.deepEqual([b.state.orders.at(-1).customer, b.state.orders.at(-1).qty], ['Sharma Textiles', 500]);
    assert.match(b.lastEdit().text, /ऑर्डर नंबर \d+ दर्ज/);
    await b.press(confirm, 0); // double tap
    await b.press(confirm, 1); // and the ❌ of the same read-back
    assert.equal(b.state.orders.length, n + 1, 'a read-back saves at most once');
    assert.match(b.lastEdit().text, /पुराना/);

    await b.say('आज कितना बना?');
    assert.deepEqual(b.answered, ['आज कितना बना?'], 'questions still go to the brain');
  } finally {
    b.close();
  }
});

test('❌, "रद्द" and a stranger chat never save anything', async () => {
  const b = await bot();
  try {
    const n = b.state.orders.length;
    await b.say('नया ऑर्डर Verma, डिज़ाइन 7, 30 पीस', 9999);
    assert.equal(b.mock.sent().length, 0, 'a stranger gets nothing');
    await b.say('नया ऑर्डर Verma, डिज़ाइन 7, 30 पीस');
    const c1 = b.mock.sent().at(-1);
    await b.press(c1, 0, 9999); // a stranger presses the owner's button
    assert.equal(b.state.orders.length, n, 'strangers cannot press');
    assert.equal(b.lastEdit(), undefined);
    await b.press(c1, 1);
    assert.equal(b.state.orders.length, n, '❌ saves nothing');
    assert.match(b.lastEdit().text, /कुछ नहीं लिखा/);

    await b.say('नया ऑर्डर Mehta, डिज़ाइन 7, 10 पीस');
    const c2 = b.mock.sent().at(-1);
    await b.say('रद्द');
    assert.match(b.mock.sent().at(-1).text, /रद्द कर दिया/);
    await b.press(c2, 0); // the read-back's ✅ after "रद्द"
    assert.equal(b.state.orders.length, n, 'cancelled read-backs cannot be saved later');

    await b.say('/order Mehta');
    assert.match(b.mock.sent().at(-1).text, /कौन सा डिज़ाइन|कितने पीस/);
    await b.say('रद्द');
    assert.equal(b.state.orders.length, n);
  } finally {
    b.close();
  }
});

test('purchase by text: read back, ✅ adds the Purchases row', async () => {
  const b = await bot();
  try {
    const p = b.state.purchases.length;
    await b.say('40 किलो रेशम ख़रीदा Shah Yarn से 600 रुपये किलो');
    const c = b.mock.sent().at(-1);
    assert.match(c.text, /40 किलो रेशम .*Shah Yarn.*₹24,000/);
    assert.equal(b.state.purchases.length, p);
    await b.press(c, 0);
    assert.equal(b.state.purchases.length, p + 1);
    assert.deepEqual([b.state.purchases.at(-1).qty, b.state.purchases.at(-1).unit, b.state.purchases.at(-1).rate], [40, 'kg', 600]);
    assert.match(b.lastEdit().text, /✅/);
  } finally {
    b.close();
  }
});

test('sale by text: read back, ✅ adds the Sales row; stock sold meanwhile is refused', async () => {
  const b = await bot();
  try {
    const s = b.state.sales.length;
    await b.say('Gupta ji को 2 साड़ी बेची');
    const c = b.mock.sent().at(-1);
    assert.match(c.text, /Gupta Ji को 2 पीस बनारसी सिल्क साड़ी/);
    await b.press(c, 0);
    assert.equal(b.state.sales.length, s + 1);
    assert.equal(b.state.sales.at(-1).qty, 2);

    const ready = readyOf(b.state, 'p-saree');
    await b.say(`Mehta को ${ready} साड़ी बेची`);
    const c2 = b.mock.sent().at(-1);
    assert.ok(c2.reply_markup, c2.text);
    b.state.sales = [...b.state.sales, { id: 'other', date: '2026-12-01', productId: 'p-saree', qty: 1, rate: '' }]; // sold elsewhere meanwhile
    await b.press(c2, 0);
    assert.equal(b.state.sales.filter((r) => r.party === 'Mehta').length, 0);
    assert.match(b.lastEdit().text, /तैयार माल अब नहीं/);
  } finally {
    b.close();
  }
});

test('order by voice note goes through the same flow', async () => {
  const b = await bot();
  try {
    await b.tg.handle({ update_id: 2, message: { chat: { id: 4242 }, voice: { file_id: 'v1', duration: 4, mime_type: 'audio/ogg' } } });
    const c = b.mock.sent().at(-1);
    assert.match(c.text, /Gupta के लिए कॉटन कुर्ता \(डिज़ाइन 3\), 40 पीस/);
    await b.press(c, 0);
    assert.equal(b.state.orders.at(-1).productId, 'p-kurta');
  } finally {
    b.close();
  }
});

test('without actions the bot behaves exactly as before (no buttons, questions only)', async () => {
  const b = await bot();
  b.tg.stop();
  try {
    const tg = createTelegram({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'kt-tga-')), getState: () => b.state, brain: { answer: async () => 'उत्तर', transcribe: async () => ({ ok: false }) } });
    await tg.handle({ update_id: 3, message: { chat: { id: 4242 }, text: 'नया ऑर्डर Sharma, डिज़ाइन 7, 5 पीस' } });
    assert.equal(b.mock.sent().at(-1).text, 'उत्तर');
    assert.equal(b.mock.sent().at(-1).reply_markup, undefined);
    tg.stop();
  } finally {
    b.close();
  }
});

test('task: one owner task event through the ledger rules; a bad worker or stage saves nothing', () => {
  const { state, actions } = world();
  const n = state.ledger.length;
  const ok = actions.addTask({ type: 'task', workerId: 0, assignee: 12, productId: 'p-kurta', stageId: 'k-cut', qty: 200, date: '2026-12-01', raw: 'x' });
  assert.equal(ok.ok, true);
  const e = state.ledger.at(-1);
  assert.deepEqual([e.type, e.workerId, e.assignee, e.qty, e.by], ['task', 0, 12, 200, 0]);
  assert.equal(actions.addTask({ type: 'task', assignee: 999, productId: 'p-kurta', stageId: 'k-cut', qty: 5, date: '2026-12-01' }).code, 'bad-task');
  assert.equal(actions.addTask({ type: 'task', assignee: 12, productId: 'p-kurta', stageId: 'nope', qty: 5, date: '2026-12-01' }).code, 'bad-task');
  assert.equal(actions.addTask({ type: 'task', assignee: 12, productId: 'p-kurta', stageId: 'k-cut', qty: 0, date: '2026-12-01' }).code, 'bad-task');
  assert.equal(actions.addTask({ type: 'sale', productId: 'p-kurta', qty: 5 }).code, 'bad-task', 'only tasks');
  assert.equal(state.ledger.length, n + 1);
});

test('task by text: read back, ✅ adds the task once; a stranger cannot', async () => {
  const b = await bot();
  try {
    const n = b.state.ledger.filter((e) => e.type === 'task').length;
    await b.say('रमेश, 200 कुर्ते की कटाई आज करो', 9999);
    assert.equal(b.mock.sent().length, 0);
    await b.say('रमेश को टास्क दो');
    assert.match(b.mock.sent().at(-1).text, /कौन सा काम/);
    await b.say('200 कुर्ते की कटाई आज');
    const c = b.mock.sent().at(-1);
    assert.match(c.text, /रमेश को काम: कॉटन कुर्ता \(डिज़ाइन 3\) की 200 पीस कटाई/);
    assert.ok(c.reply_markup);
    assert.equal(b.state.ledger.filter((e) => e.type === 'task').length, n, 'nothing before ✅');
    await b.press(c, 0, 9999);
    assert.equal(b.state.ledger.filter((e) => e.type === 'task').length, n);
    await b.press(c, 0);
    await b.press(c, 0);
    const tasks = b.state.ledger.filter((e) => e.type === 'task');
    assert.equal(tasks.length, n + 1, 'saved exactly once');
    assert.deepEqual([tasks.at(-1).assignee, tasks.at(-1).stageId, tasks.at(-1).qty], [12, 'k-cut', 200]);
    assert.match(b.lastEdit().text, /पुराना/);
  } finally {
    b.close();
  }
});
