// Gemini Live worker tools: every save goes through validate.js; wrong stages / counts are refused
// with a plain reason; undo works. No network: the tools are plain functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { makeWorkerTools, findProduct, findStage, workerSystem, WORKER_TOOLS } = await import('../src/lib/liveWorkerTools.js');
const { PRODUCTS } = await import('../src/data/products.js');
const { WORKERS } = await import('../src/data/workers.js');
const { buildLiveSetup } = await import('../server/liveSetup.js');

const woven = [{ id: 'w1', ts: Date.now() - 3600e3, type: 'work', workerId: 12, productId: 'p-saree', stageId: 's-weave', good: 100, rejected: 0, reason: '' }];
function setup(ledger = woven) {
  let state = { lang: 'hi', ledger: [...ledger], products: PRODUCTS, workers: WORKERS };
  let n = 0;
  const appendEvent = (e) => {
    const ev = { id: `e${++n}`, ts: Date.now(), ...e };
    state = { ...state, ledger: [...state.ledger, ev] };
    return ev;
  };
  const run = makeWorkerTools({ getState: () => state, workerId: 42, appendEvent, heard: () => 'डिज़ाइन 7 ग्रे चेकिंग 50' });
  return { run, ledger: () => state.ledger };
}

test('live tools: design / stage matching', () => {
  assert.equal(findProduct(PRODUCTS, '7')?.id, 'p-saree');
  assert.equal(findProduct(PRODUCTS, 'डिज़ाइन 7')?.id, 'p-saree');
  assert.equal(findStage(findProduct(PRODUCTS, '7'), 'बुनाई')?.id, 's-weave');
  assert.equal(findStage(findProduct(PRODUCTS, '7'), 'कटाई'), null);
});

test('live tools: a good entry is checked and saved; too many pieces and a wrong stage are refused', async () => {
  const s = setup();
  const wrong = await s.run('record_work', { design: '7', stage: 'कटाई', good: 50 });
  assert.equal(wrong.ok, false);
  assert.match(wrong.problem, /डिज़ाइन 7 में कटाई का काम नहीं होता/);
  const tooMany = await s.run('record_work', { design: '7', stage: 'ग्रे चेकिंग', good: 500 });
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.problem, /100/);
  assert.equal(s.ledger().length, 1);
  const got = await s.run('record_receive', { design: '7', stage: 'ग्रे चेकिंग', received: 100 });
  assert.equal(got.ok, true, JSON.stringify(got));
  const ok = await s.run('record_work', { design: '7', stage: 'ग्रे चेकिंग', good: 50, rejected: 0 });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const last = s.ledger().at(-1);
  assert.equal(last.type, 'work');
  assert.equal(last.good, 50);
  assert.match(last.raw, /ग्रे चेकिंग 50/);
  const noReason = await s.run('record_work', { design: '7', stage: 'ग्रे चेकिंग', good: 10, rejected: 2 });
  assert.equal(noReason.ok, false);
});

test('live tools: "नहीं, 40 थे" → undo_last, then the right count', async () => {
  const s = setup();
  assert.equal((await s.run('record_receive', { design: '7', stage: 'ग्रे चेकिंग', received: 100 })).ok, true);
  assert.equal((await s.run('record_work', { design: '7', stage: 'ग्रे चेकिंग', good: 50 })).ok, true);
  const u = await s.run('undo_last', { reason: 'गलत गिनती' });
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.equal(s.ledger().at(-1).type, 'reversal');
  assert.equal((await s.run('record_work', { design: '7', stage: 'ग्रे चेकिंग', good: 40 })).ok, true);
  assert.equal((await s.run('today_summary', {})).ok, true);
});

test('live setup: model, audio reply, tools and transcripts in the first message', () => {
  const sys = workerSystem({ worker: WORKERS.find((w) => w.id === 42), products: PRODUCTS });
  assert.match(sys, /design 7/);
  const m = buildLiveSetup({ model: 'gemini-x', system: sys, tools: WORKER_TOOLS });
  assert.equal(m.setup.model, 'models/gemini-x');
  assert.deepEqual(m.setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(m.setup.tools[0].functionDeclarations.length, 4);
  assert.ok(m.setup.inputAudioTranscription && m.setup.outputAudioTranscription);
});
