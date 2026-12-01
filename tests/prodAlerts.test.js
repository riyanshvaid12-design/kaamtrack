// Owner Telegram alerts for production problems, as they happen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { productionAlerts } = await import('../server/prodAlerts.js');
const { PRODUCTS } = await import('../src/data/products.js');
const { WORKERS } = await import('../src/data/workers.js');

const state = (ledger = []) => ({ products: PRODUCTS, workers: WORKERS, ledger });
const ts = Date.now();

test('alerts: many rejects, short handover, finished task; nothing for an ordinary entry', () => {
  const ok = { type: 'work', workerId: 42, productId: 'p-saree', stageId: 's-weave', good: 50, rejected: 1, ts };
  assert.deepEqual(productionAlerts(state([ok]), ok), []);
  const bad = { ...ok, good: 40, rejected: 10, reason: 'धागा टूटा' };
  const [line] = productionAlerts(state([bad]), bad);
  assert.match(line, /ज़्यादा ख़राब/);
  assert.match(line, /50 में से 10/);
  const short = { type: 'receive', workerId: 42, productId: 'p-saree', stageId: 's-grey', received: 90, sent: 100, shortfall: 10, ts };
  assert.match(productionAlerts(state([short]), short)[0], /कम माल मिला.*100 भेजे, 90 मिले/);
  const d = new Date(ts);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const task = { id: 't1', type: 'task', workerId: 0, assignee: 42, productId: 'p-saree', stageId: 's-weave', qty: 80, date, ts };
  const first = { ...ok, id: 'a', good: 50 };
  const second = { ...ok, id: 'b', good: 40 };
  assert.ok(!productionAlerts(state([task, first]), first).some((l) => /काम पूरा/.test(l)));
  assert.ok(productionAlerts(state([task, first, second]), second).some((l) => /काम पूरा/.test(l)));
  assert.deepEqual(productionAlerts(state([bad]), { ...bad, held: true }), []);
});
