// AI understanding of owner order sentences (server/understand.js) with a MOCKED Groq — no network.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.GROQ_API_KEY = '';
const U = await import('../server/understand.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');
const state = { ...seedSetup(), orders: [{ number: '1', customer: 'शर्मा गारमेंट्स', productId: 'p-kurta', qty: 10, due: '2026-12-04' }] };
const NOW = new Date(2026, 10, 30, 12);

test('model output is mapped onto real designs and customers; bad values are dropped', () => {
  const r = U.cleanOrder({ intent: 'new_order', customer: 'शर्मा', design_code: '7', qty: 500, due: '2026-12-20' }, state, 'x', NOW);
  assert.deepEqual(r, { intent: 'new_order', order: { customer: 'शर्मा गारमेंट्स', productId: 'p-saree', qty: 500, due: '2026-12-20' } });
  const bad = U.cleanOrder({ intent: 'hack', customer: '', design_code: '999', qty: -4, due: '2020-01-01' }, state, 'x', NOW);
  assert.deepEqual(bad, { intent: 'other', order: { customer: null, productId: null, qty: null, due: null } });
  // An unknown code but the sentence names one design clearly.
  assert.equal(U.cleanOrder({ intent: 'new_order', design_code: 'red' }, state, 'laal wali saree', NOW).order.productId, 'p-saree');
  assert.equal(U.matchCustomer(state, 'Naya Grahak'), 'Naya Grahak');
});

test('no key → not used; with a mocked Groq → fields come back; a broken answer → ok:false', async () => {
  assert.equal((await U.understandOrder('Sharma ji ko 500 saree', state)).ok, false);
  let reply = JSON.stringify({ intent: 'new_order', customer: 'शर्मा जी', design_code: '7', qty: 500, due: null });
  const srv = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.GROQ_API_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.GROQ_API_KEY = 'test-key';
  try {
    const r = await U.understandOrder('Sharma ji ko laal wali saree paanch sau chahiye', state, { now: NOW });
    assert.deepEqual(r, { ok: true, intent: 'new_order', order: { customer: 'शर्मा गारमेंट्स', productId: 'p-saree', qty: 500, due: null } });
    reply = 'not json';
    assert.equal((await U.understandOrder('kuch bhi', state, { now: NOW })).ok, false);
  } finally {
    process.env.GROQ_API_KEY = '';
    delete process.env.GROQ_API_URL;
    srv.close();
  }
});

test('worker entry: model fields map onto the real design and stage; unknown ones are dropped', () => {
  const r = U.cleanEntry({ intent: 'work', design_code: '7', stage: 'बुनाई', good: 50, rejected: 2, reason: 'dhaga toot gaya' }, state);
  assert.deepEqual(r, { intent: 'work', entry: { productId: 'p-saree', stageId: 's-weave', stageName: 'बुनाई', good: 50, rejected: 2, reason: 'dhaga toot gaya', received: null } });
  const odd = U.cleanEntry({ intent: 'delete-all', design_code: '42', stage: 'magic', good: -1 }, state);
  assert.equal(odd.intent, 'other');
  assert.equal(odd.entry.productId, null);
  assert.equal(odd.entry.stageId, null);
  assert.equal(odd.entry.good, null);
});

test('worker entry: mid-entry answers send the entry so far (DRAFT, EARLIER, ASKED) to the AI', async () => {
  let seen = null;
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen = JSON.parse(JSON.parse(body).messages[1].content);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ intent: 'work', design_code: '7', stage: 'बुनाई', good: 100 }) } }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.GROQ_API_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.GROQ_API_KEY = 'test-key';
  try {
    const ctx = { draft: { intent: 'work', stage: 'बुनाई', good: 100, rejected: 'x' }, earlier: ['सौ पीस बुनाई'], asked: 'कौन सा डिज़ाइन?' };
    const r = await U.understandEntry('डिज़ाइन 7', state, ctx);
    assert.equal(r.ok, true);
    assert.equal(r.entry.productId, 'p-saree');
    assert.equal(r.entry.good, 100);
    assert.deepEqual(seen.DRAFT, { intent: 'work', stage: 'बुनाई', good: 100 }); // bad values dropped
    assert.deepEqual(seen.EARLIER, ['सौ पीस बुनाई']);
    assert.equal(seen.ASKED, 'कौन सा डिज़ाइन?');
    assert.equal(seen.SENTENCE, 'डिज़ाइन 7');
    await U.understandEntry('डिज़ाइन 7 बुनाई 50', state);
    assert.equal(seen.DRAFT, undefined); // a fresh entry has no draft
  } finally {
    process.env.GROQ_API_KEY = '';
    delete process.env.GROQ_API_URL;
    srv.close();
  }
});
