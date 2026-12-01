// Owner ✅ / ❌ buttons and orders on Telegram (server/ownerActions.js + server/telegram.js),
// against the app's REAL ledger rules and a MOCKED Telegram API — no token, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const { createOwnerActions } = await import('../server/ownerActions.js');
const { createTelegram } = await import('../server/telegram.js');
const { checkSetup, checkShape, applyRules } = await import('../server/rules.js');
const { seedSetup, stampEvent } = await import('../src/lib/ledgerShape.js');
const { wageSheet } = await import('../src/lib/business.js');

/** A small server stand-in: the same checks index.js runs before saving. */
function world() {
  const state = { ...seedSetup(), ledger: [] };
  state.workers = [...state.workers, { id: 90, name: { hi: 'नया', en: 'Naya' }, status: 'pending', requestedRole: 'worker' }];
  const saves = [];
  const appendEvent = (fields) => {
    const incoming = { id: `e-t-${state.ledger.length}-${Math.random().toString(36).slice(2, 6)}`, ts: Date.now(), ...fields };
    if (checkShape(incoming)) return { ok: false, code: 'malformed' };
    const v = applyRules(incoming, state);
    if (!v.ok) return { ok: false, code: v.code };
    const event = stampEvent(state, v.event);
    state.ledger.push(event);
    return { ok: true, event };
  };
  const actions = createOwnerActions({
    getState: () => state,
    appendEvent,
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

test('new worker: approve marks approved + one worker-approve event; a second tap does nothing', () => {
  const { state, actions } = world();
  assert.deepEqual(actions.worker(90, true), { ok: true, done: 'approved' });
  assert.equal(state.workers.find((w) => w.id === 90).status, 'approved');
  assert.equal(state.ledger.filter((e) => e.type === 'worker-approve' && e.payee === 90).length, 1);
  assert.equal(actions.worker(90, true).code, 'already');
  assert.equal(actions.worker(90, false).code, 'already', 'cannot reject after approving from a stale button');
  assert.equal(state.ledger.length, 1);
  assert.equal(actions.worker(12345, true).code, 'not-found');
});

test('new worker: reject marks rejected and adds no ledger event', () => {
  const { state, actions } = world();
  assert.equal(actions.worker(90, false).done, 'rejected');
  assert.equal(state.workers.find((w) => w.id === 90).status, 'rejected');
  assert.equal(state.ledger.length, 0);
  assert.equal(actions.worker(7, false).code, 'already', 'an approved worker is never rejected from Telegram');
});

test('Store purchase to check: approve confirms it, reject removes only that row, done rows are left alone', () => {
  const { state, actions } = world();
  state.purchases = [
    { id: 'p1', item: 'रेशम', qty: 10, unit: 'kg', toCheck: true, by: 5 },
    { id: 'p2', item: 'रेशम', qty: 4, unit: 'kg', toCheck: true, by: 5 },
    { id: 'p3', item: 'ज़री', qty: 2, unit: 'kg' },
  ];
  assert.equal(actions.purchase('p1', true).done, 'approved');
  const p1 = state.purchases.find((r) => r.id === 'p1');
  assert.equal(p1.toCheck, false);
  assert.equal(p1.checkedBy, 0);
  assert.equal(actions.purchase('p1', false).code, 'already', 'a confirmed purchase is never deleted');
  assert.equal(actions.purchase('p2', false).done, 'rejected');
  assert.deepEqual(state.purchases.map((r) => r.id), ['p1', 'p3']);
  assert.equal(actions.purchase('p3', false).code, 'already');
  assert.equal(actions.purchase('nope', true).code, 'not-found');
});

test('purchase order from a worker: approve marks it, reject removes it, but never once material came', () => {
  const { state, actions } = world();
  state.purchaseOrders = [
    { id: 'po1', item: 'रेशम', qty: 50, unit: 'kg', by: 5 },
    { id: 'po2', item: 'ज़री', qty: 5, unit: 'kg', by: 5 },
    { id: 'po3', item: 'धागा', qty: 5, unit: 'kg', by: 5 },
  ];
  state.purchases = [{ id: 'r1', item: 'ज़री', qty: 2, unit: 'kg', poId: 'po2' }];
  assert.equal(actions.purchaseOrder('po1', true).done, 'approved');
  assert.equal(state.purchaseOrders.find((r) => r.id === 'po1').ownerOk, true);
  assert.equal(actions.purchaseOrder('po1', false).code, 'already');
  assert.equal(actions.purchaseOrder('po2', false).code, 'has-receipts');
  assert.equal(actions.purchaseOrder('po3', false).done, 'rejected');
  assert.deepEqual(state.purchaseOrders.map((r) => r.id), ['po1', 'po2']);
});

test('worker sale: approve keeps it; reject adds one owner reversal through the ledger rules', () => {
  const { state, actions } = world();
  state.ledger.push({ id: 'e-sale-1', ts: Date.now(), type: 'sale', workerId: 7, productId: 'p-saree', qty: 5, price: 100, amount: 500 });
  assert.equal(actions.sale('e-sale-1', true).done, 'approved');
  assert.equal(state.ledger.length, 1);
  assert.equal(actions.sale('e-sale-1', false).done, 'rejected');
  const rev = state.ledger.at(-1);
  assert.deepEqual([rev.type, rev.reverses, rev.workerId], ['reversal', 'e-sale-1', 0]);
  assert.equal(actions.sale('e-sale-1', false).code, 'already');
  assert.equal(state.ledger.length, 2);
  assert.equal(actions.sale('e-work-x', false).code, 'not-found');
});

test('wages: approve exactly what was shown; changed work or a repeat tap is refused', () => {
  const { state, actions } = world();
  const ts = Date.now();
  state.ledger.push({ id: 'w1', ts, type: 'work', workerId: 7, productId: 'p-saree', stageId: 's-weave', good: 10, rejected: 0 });
  state.ledger.push({ id: 'w2', ts, type: 'work', workerId: 12, productId: 'p-kurta', stageId: 'k-cut', good: 20, rejected: 0 });
  const { from, to, rows } = actions.wagesToApprove();
  const sunita = rows.find((r) => r.workerId === 7);
  assert.equal(sunita.amount, 1200);
  const ref = { payee: 7, from, to, pieces: sunita.pieces, amount: sunita.amount };
  assert.equal(actions.wage(ref).done, 'approved');
  assert.equal(wageSheet(state, 'week').rows.find((r) => r.workerId === 7).status, 'approved');
  assert.equal(actions.wage(ref).code, 'already');
  // Ramesh did more work after the list was sent: the old button must not approve the new total.
  const ramesh = rows.find((r) => r.workerId === 12);
  state.ledger.push({ id: 'w3', ts, type: 'work', workerId: 12, productId: 'p-kurta', stageId: 'k-cut', good: 5, rejected: 0 });
  assert.equal(actions.wage({ payee: 12, from, to, pieces: ramesh.pieces, amount: ramesh.amount }).code, 'changed');
  assert.equal(actions.wage({ ...ref, payee: 12, from: '2020-01-01' }).code, 'period-changed');
  assert.equal(state.ledger.filter((e) => e.type === 'wage-approval').length, 1);
});

test('order: a full draft becomes the Orders-form row; a bad design or count is refused', () => {
  const { state, actions } = world();
  const r = actions.addOrder({ customer: ' Sharma Textiles ', productId: 'p-saree', qty: 500, due: '2026-12-20' });
  assert.equal(r.ok, true);
  const row = state.orders.at(-1);
  assert.deepEqual([row.customer, row.productId, row.qty, row.due, row.number], ['Sharma Textiles', 'p-saree', 500, '2026-12-20', String(r.row.number)]);
  assert.ok(Number(row.number) > Math.max(...seedSetup().orders.map((o) => Number(o.number))));
  assert.match(row.id, /^row-tg-/);
  const n = state.orders.length;
  assert.equal(actions.addOrder({ customer: 'X', productId: 'p-nope', qty: 5 }).code, 'bad-order');
  assert.equal(actions.addOrder({ customer: 'X', productId: 'p-saree', qty: -5 }).code, 'bad-order');
  assert.equal(actions.addOrder({ customer: 'X', productId: 'p-saree', qty: 2.5 }).code, 'bad-order');
  assert.equal(actions.addOrder({ customer: '', productId: 'p-saree', qty: 5 }).code, 'bad-order');
  assert.equal(actions.addOrder({ customer: 'X', productId: 'p-saree', qty: 5, due: 'kal' }).code, 'bad-order');
  assert.equal(state.orders.length, n);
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

async function bot() {
  const mock = mockApi();
  const port = await listen(mock.server);
  process.env.TELEGRAM_API_URL = `http://127.0.0.1:${port}`;
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_test';
  process.env.TELEGRAM_CHAT_ID = '4242';
  const w = world();
  const answered = [];
  const brain = {
    answer: async (q) => (answered.push(q), 'उत्तर'),
    transcribe: async () => ({ ok: true, text: 'नया ऑर्डर Gupta ji डिज़ाइन 3, 40 पीस' }),
  };
  const tg = createTelegram({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'kt-tga-')), getState: () => w.state, brain, actions: w.actions });
  const close = () => {
    tg.stop();
    mock.server.close();
    process.env.TELEGRAM_BOT_TOKEN = '';
    delete process.env.TELEGRAM_CHAT_ID;
  };
  const press = (msg, data, chat = 4242) =>
    tg.handle({ update_id: 1, callback_query: { id: 'cq', data, message: { chat: { id: chat }, message_id: 77, text: msg.text, reply_markup: msg.reply_markup } } });
  const say = (text, chat = 4242) => tg.handle({ update_id: 1, message: { chat: { id: chat }, text } });
  return { ...w, tg, mock, close, press, say, answered };
}
const btn = (msg, i = 0) => msg.reply_markup.inline_keyboard[0][i].callback_data;

test('sign-up alert has ✅ / ❌; only the owner chat can press; a key works once', async () => {
  const b = await bot();
  try {
    await b.tg.notifySignup(b.state.workers.find((w) => w.id === 90));
    const msg = b.mock.sent().at(-1);
    assert.match(msg.text, /नया कारीगर: नया \(#90\)/);
    assert.equal(msg.reply_markup.inline_keyboard[0].length, 2);
    assert.ok(btn(msg).length <= 64, 'Telegram allows 64 bytes of callback data');

    await b.press(msg, btn(msg), 9999); // a stranger's chat
    await pause();
    assert.equal(b.state.workers.find((w) => w.id === 90).status, 'pending', 'strangers cannot approve');
    assert.equal(b.mock.calls.filter((c) => c.method === 'editMessageText').length, 0);

    await b.press(msg, btn(msg));
    await pause();
    assert.equal(b.state.workers.find((w) => w.id === 90).status, 'approved');
    const edit = b.mock.calls.filter((c) => c.method === 'editMessageText').at(-1).json;
    assert.match(edit.text, /मंज़ूर कर दिया/);
    assert.equal(edit.reply_markup, undefined, 'buttons are removed');

    await b.press(msg, btn(msg, 1)); // the ❌ of the same message, after ✅
    await pause();
    assert.equal(b.state.workers.find((w) => w.id === 90).status, 'approved');
    assert.match(b.mock.calls.filter((c) => c.method === 'editMessageText').at(-1).json.text, /पहले ही हो चुका|पुराना/);
    await b.press(msg, btn(msg));
    await pause();
    assert.match(b.mock.calls.filter((c) => c.method === 'editMessageText').at(-1).json.text, /पुराना/, 'a used key is spent');
    assert.equal(b.state.ledger.filter((e) => e.type === 'worker-approve').length, 1);
  } finally {
    b.close();
  }
});

test('purchase to check, worker purchase order and worker sale alerts carry buttons that work', async () => {
  const b = await bot();
  try {
    const before = { sales: [], purchases: [], purchaseOrders: [] };
    const after = {
      sales: [],
      purchases: [{ id: 'p1', item: 'रेशम / Silk', qty: 10, unit: 'kg', toCheck: true, by: 5, byName: 'राजू' }, { id: 'p2', item: 'रेशम / Silk', qty: 3, unit: 'kg' }],
      purchaseOrders: [{ id: 'po1', item: 'ज़री', qty: 5, unit: 'kg', by: 5, byName: 'राजू' }],
    };
    b.state.purchases = after.purchases;
    b.state.purchaseOrders = after.purchaseOrders;
    b.tg.notifySetup(before, after);
    await pause();
    const sent = b.mock.sent();
    const plain = sent.find((m) => !m.reply_markup);
    assert.match(plain.text, /3 kg/, 'an owner purchase is a plain alert');
    const pMsg = sent.find((m) => m.reply_markup && /10 kg/.test(m.text));
    const poMsg = sent.find((m) => m.reply_markup && /ख़रीद ऑर्डर/.test(m.text));
    await b.press(pMsg, btn(pMsg, 1));
    await b.press(poMsg, btn(poMsg, 0));
    await pause();
    assert.deepEqual(b.state.purchases.map((r) => r.id), ['p2']);
    assert.equal(b.state.purchaseOrders[0].ownerOk, true);

    const sale = { id: 'e-s1', ts: Date.now(), type: 'sale', workerId: 7, productId: 'p-saree', qty: 2, price: 100, amount: 200 };
    b.state.ledger.push(sale);
    b.tg.notifyEvent(sale);
    b.tg.notifyEvent({ ...sale, id: 'e-s2', workerId: 0 }); // the owner's own sale: no buttons
    await pause();
    const sMsgs = b.mock.sent().filter((m) => /बिक्री/.test(m.text));
    assert.equal(sMsgs.filter((m) => m.reply_markup).length, 1);
    const sMsg = sMsgs.find((m) => m.reply_markup);
    await b.press(sMsg, btn(sMsg, 1));
    await pause();
    assert.equal(b.state.ledger.at(-1).type, 'reversal');
    assert.equal(b.state.ledger.at(-1).reverses, 'e-s1');
  } finally {
    b.close();
  }
});

test('/wages lists this week with a button per worker and one for all', async () => {
  const b = await bot();
  try {
    const ts = Date.now();
    b.state.ledger.push({ id: 'w1', ts, type: 'work', workerId: 7, productId: 'p-saree', stageId: 's-weave', good: 10, rejected: 0 });
    b.state.ledger.push({ id: 'w2', ts, type: 'work', workerId: 12, productId: 'p-kurta', stageId: 'k-cut', good: 20, rejected: 0 });
    await b.say('/wages', 9999);
    assert.equal(b.mock.sent().length, 0, 'strangers get nothing');
    await b.say('/wages');
    const msg = b.mock.sent().at(-1);
    assert.match(msg.text, /सुनीता: 10 पीस · ₹1,200/);
    const rows = msg.reply_markup.inline_keyboard;
    assert.equal(rows.length, 3);
    await b.press(msg, rows[0][0].callback_data);
    await pause();
    const edit = b.mock.calls.filter((c) => c.method === 'editMessageText').at(-1).json;
    assert.equal(edit.reply_markup.inline_keyboard.length, 2, 'the other buttons stay');
    await b.press(msg, rows[2][0].callback_data); // all: one left to approve
    await pause();
    assert.equal(b.state.ledger.filter((e) => e.type === 'wage-approval').length, 2);
    await b.say('/wages');
    assert.match(b.mock.sent().at(-1).text, /कोई मज़दूरी मंज़ूरी के लिए बाकी नहीं/);
  } finally {
    b.close();
  }
});

test('owner order by text: asks what is missing, confirms with buttons, saves only on ✅', async () => {
  const b = await bot();
  try {
    const n = b.state.orders.length;
    await b.say('नया ऑर्डर Sharma Textiles, 500 पीस', 9999);
    assert.equal(b.mock.sent().length, 0, 'a stranger cannot order');
    await b.say('नया ऑर्डर Sharma Textiles, 500 पीस');
    assert.match(b.mock.sent().at(-1).text, /कौन सा डिज़ाइन/);
    await b.say('डिज़ाइन 7');
    const confirm = b.mock.sent().at(-1);
    assert.match(confirm.text, /Sharma Textiles के लिए बनारसी सिल्क साड़ी \(डिज़ाइन 7\), 500 पीस/);
    assert.equal(b.state.orders.length, n, 'nothing saved before ✅');
    assert.equal(b.answered.length, 0, 'order turns never go to the question brain');
    await b.press(confirm, btn(confirm, 0));
    await pause();
    assert.equal(b.state.orders.length, n + 1);
    assert.deepEqual([b.state.orders.at(-1).customer, b.state.orders.at(-1).qty], ['Sharma Textiles', 500]);
    assert.match(b.mock.calls.filter((c) => c.method === 'editMessageText').at(-1).json.text, /ऑर्डर नंबर \d+ दर्ज/);
    await b.press(confirm, btn(confirm, 0)); // double tap
    await pause();
    assert.equal(b.state.orders.length, n + 1, 'a double tap never saves twice');

    await b.say('/order Mehta');
    await b.say('रद्द');
    assert.match(b.mock.sent().at(-1).text, /ऑर्डर नहीं जोड़ा/);
    await b.say('आज कितना बना?');
    assert.deepEqual(b.answered, ['आज कितना बना?'], 'after cancel, questions go to the brain again');

    await b.say('नया ऑर्डर Verma, डिज़ाइन 7, 30 पीस');
    const c2 = b.mock.sent().at(-1);
    await b.press(c2, btn(c2, 1));
    await pause();
    assert.equal(b.state.orders.length, n + 1, '❌ saves nothing');
  } finally {
    b.close();
  }
});

test('owner order by voice note goes through the same flow', async () => {
  const b = await bot();
  try {
    await b.tg.handle({ update_id: 2, message: { chat: { id: 4242 }, voice: { file_id: 'v1', duration: 4, mime_type: 'audio/ogg' } } });
    const confirm = b.mock.sent().at(-1);
    assert.match(confirm.text, /Gupta के लिए कॉटन कुर्ता \(डिज़ाइन 3\), 40 पीस/);
    await b.press(confirm, btn(confirm, 0));
    await pause();
    assert.equal(b.state.orders.at(-1).productId, 'p-kurta');
  } finally {
    b.close();
  }
});
