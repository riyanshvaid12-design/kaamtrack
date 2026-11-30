// Owner Telegram alerts (server/telegram.js) against a MOCKED Telegram API — no token, no network.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const { createTelegram, telegramEnabled } = await import('../server/telegram.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');

function mockTelegram() {
  const sent = [];
  let startCode = null; // the next getUpdates answers "/start <code>" once
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const json = body ? JSON.parse(body) : {};
      let result = true;
      if (method === 'getMe') result = { username: 'kaam_test_bot' };
      else if (method === 'getUpdates') {
        result = startCode ? [{ update_id: 7, message: { text: `/start ${startCode}`, chat: { id: 4242 } } }] : [];
        startCode = null;
      } else if (method === 'sendMessage') sent.push(json);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  return { server, sent, setStart: (c) => (startCode = c) };
}

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

test('off without a token: nothing is sent, routes say disabled', async () => {
  process.env.TELEGRAM_BOT_TOKEN = '';
  assert.equal(telegramEnabled(), false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-tg-'));
  const tg = createTelegram({ dataDir: dir, getState: () => seedSetup() });
  assert.equal(await tg.send('hi'), false);
  tg.stop();
});

test('connect with /start code, then alerts and the evening summary reach the owner chat once', async () => {
  const mock = mockTelegram();
  const port = await listen(mock.server);
  process.env.TELEGRAM_API_URL = `http://127.0.0.1:${port}`;
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_test';
  delete process.env.TELEGRAM_CHAT_ID;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-tg-'));
  let clock = new Date(2026, 10, 30, 19, 5);
  const state = { ...seedSetup(), ledger: [], business: { ...seedSetup().business, summaryTime: '19:00' } };
  const tg = createTelegram({ dataDir: dir, getState: () => state, now: () => clock });

  const app = express();
  app.use(express.json());
  tg.mount(app, (req, res, next) => next());
  const appSrv = app.listen(0, '127.0.0.1');
  await new Promise((r) => appSrv.once('listening', r));
  const base = `http://127.0.0.1:${appSrv.address().port}`;
  try {
    let info = await (await fetch(`${base}/api/owner/telegram`)).json();
    assert.deepEqual([info.enabled, info.connected, info.bot], [true, false, 'kaam_test_bot']);

    const c = await (await fetch(`${base}/api/owner/telegram/connect`, { method: 'POST' })).json();
    assert.match(c.link, /^https:\/\/t\.me\/kaam_test_bot\?start=\S+$/);
    mock.setStart(new URL(c.link).searchParams.get('start'));
    for (let i = 0; i < 50 && !(await (await fetch(`${base}/api/owner/telegram`)).json()).connected; i++) await new Promise((r) => setTimeout(r, 20));
    info = await (await fetch(`${base}/api/owner/telegram`)).json();
    assert.equal(info.connected, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'telegram.json'), 'utf8')).chatId, '4242');
    assert.equal(mock.sent.at(-1).chat_id, '4242'); // "connected" message

    assert.equal(await tg.send('🆕 नया कारीगर'), true);
    const before = mock.sent.length;
    tg.maybeSendSummary();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(mock.sent.length, before + 1, 'summary sent at 7:05 PM');
    assert.match(mock.sent.at(-1).text, /सारांश/);
    tg.maybeSendSummary();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(mock.sent.length, before + 1, 'only once a day');

    clock = new Date(2026, 11, 1, 23, 30); // next day, long after the time (server was down): skip
    tg.maybeSendSummary();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(mock.sent.length, before + 1);

    // Sales and purchases go out; production entries never do.
    const n = mock.sent.length;
    tg.notifyEvent({ type: 'work', productId: 'p-saree', stageId: 's-weave', good: 50, workerId: 1 });
    tg.notifyEvent({ type: 'sale', productId: 'p-saree', qty: 20, price: 2500, amount: 50000, party: 'गुप्ता जी' });
    const before2 = { sales: [], purchases: [{ id: 'old', item: 'रेशम / Silk', qty: 5, unit: 'kg' }], purchaseOrders: [] };
    const after2 = { ...before2, purchases: [...before2.purchases, { id: 'new', item: 'रेशम / Silk', qty: 40, unit: 'kg', rate: 600, party: 'Shah Yarn' }] };
    tg.notifySetup(before2, after2);
    await new Promise((r) => setTimeout(r, 50));
    const out = mock.sent.slice(n).map((m) => m.text);
    assert.equal(out.length, 2, out.join(' | '));
    assert.match(out[0], /बिक्री: 20 पीस .*गुप्ता जी · ₹50,000/);
    assert.match(out[1], /ख़रीद: 40 kg रेशम — Shah Yarn · ₹600\/kg = ₹24,000/);

    await fetch(`${base}/api/owner/telegram/disconnect`, { method: 'POST' });
    assert.equal(await tg.send('x'), false);
  } finally {
    tg.stop();
    appSrv.close();
    mock.server.close();
    process.env.TELEGRAM_BOT_TOKEN = '';
  }
});
