// Tasks for workers by voice + the evening summary. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const T = await import('../src/lib/voiceTask.js');
const E = await import('../src/lib/eveningSummary.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');
const { applyRules, checkShape, OWNER_TYPES } = await import('../server/rules.js');
const { lastReversible } = await import('../src/lib/validate.js');
const { todayTally } = await import('../src/lib/workerStats.js');

const setup = seedSetup();
// The demo factory: Ramesh #12 etc., saree (design 7: weaving, dyeing, packing…) and kurta (design 3: cutting, stitching, packing…).
const orders = [
  { id: 'o-12', number: '12', productId: 'p-saree', customer: 'मेहता साड़ी भंडार', qty: 200, due: '2099-12-05' },
  { id: 'o-13', number: '13', productId: 'p-kurta', customer: 'शर्मा गारमेंट्स', qty: 300, due: '2099-12-03' },
];
const base = { ...setup, orders, ledger: [] };
const at = (h, m = 0) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d;
};
const today = T.isoDay(new Date());

// ---------------------------------------------------------------- understanding the sentence
test('task sentence: worker, order (by customer), stage, count, day', () => {
  assert.equal(T.isTaskCommand('रमेश, शर्मा ऑर्डर की 200 साड़ी की कटाई आज करो', base), true);
  const d = T.parseTask('रमेश, शर्मा ऑर्डर की 200 साड़ी की कटाई आज करो', base);
  // Cutting is a kurta stage and the Sharma order is kurtas: the order's design wins over "साड़ी".
  assert.deepEqual([d.assignee, d.productId, d.stageId, d.qty, d.orderId], [12, 'p-kurta', 'k-cut', 200, 'o-13']);
  const e = T.parseTask('Ramesh, cut 200 kurtas for Sharma order today', base);
  assert.deepEqual([e.assignee, e.productId, e.stageId, e.qty], [12, 'p-kurta', 'k-cut', 200]);
  const k = T.parseTask('मोहन से ऑर्डर 12 की 50 साड़ी की रंगाई कल करवाओ', base);
  assert.deepEqual([k.assignee, k.productId, k.stageId, k.qty, k.orderId], [21, 'p-saree', 's-dye', 50, 'o-12']);
  assert.equal(k.date, T.isoDay(new Date(Date.now() + 86400000)));
});

test('questions and reports about a worker are not tasks', () => {
  for (const s of ['रमेश ने आज कितना काम किया', 'रमेश ने 200 कटाई की', 'how much did Ramesh do today?', 'रमेश का हाल', 'नया ऑर्डर शर्मा 500 साड़ी']) {
    assert.equal(T.isTaskCommand(s, base), false, s);
  }
});

test('"काम दो" is not the number 2; missing fields are asked, then read back, then saved on "हाँ"', () => {
  let r = T.taskTurn(null, 'सलमा को पैकिंग का काम दो', base, { lang: 'hi' });
  assert.equal(r.flow.draft.qty, null);
  assert.match(r.say, /कौन सा डिज़ाइन/); // packing is a stage of both designs
  assert.match(r.say, /कितने पीस/);
  r = T.taskTurn(r.flow, 'कुर्ता', base, { lang: 'hi' });
  assert.match(r.say, /कितने पीस/);
  r = T.taskTurn(r.flow, '100', base, { lang: 'hi' });
  assert.match(r.say, /सलमा को काम: .*100 पीस पैकिंग, आज। सही है\?/);
  const yes = T.taskTurn(r.flow, 'हाँ', base, { lang: 'hi' });
  assert.equal(yes.save.type, 'task');
  assert.equal(yes.save.workerId, 0); // never the worker's own entry
  assert.deepEqual([yes.save.assignee, yes.save.productId, yes.save.stageId, yes.save.qty, yes.save.date], [15, 'p-kurta', 'k-pack', 100, today]);
});

test('"नहीं, 300" changes the count at the read-back; a plain "नहीं" drops it', () => {
  let r = T.taskTurn(null, 'रमेश, 200 कुर्ते की कटाई आज करो', base, { lang: 'hi' });
  assert.ok(r.flow.confirming);
  r = T.taskTurn(r.flow, 'नहीं, 300', base, { lang: 'hi' });
  assert.match(r.say, /300 पीस कटाई/);
  const no = T.taskTurn(r.flow, 'नहीं', base, { lang: 'hi' });
  assert.equal(no.flow, null);
  assert.equal(no.save, undefined);
});

test('a pending or rejected worker cannot be given a task', () => {
  const st = { ...base, workers: [...base.workers, { id: 60, name: { hi: 'दिनेश', en: 'Dinesh' }, status: 'pending' }] };
  assert.equal(T.parseTask('दिनेश, 100 कुर्ते की कटाई करो', st).assignee, null);
  assert.equal(T.checkTask({ assignee: 60, productId: 'p-kurta', stageId: 'k-cut', qty: 5, date: today }, st), null); // pending may still get one by id…
  const rej = { ...st, workers: st.workers.map((w) => (w.id === 60 ? { ...w, status: 'rejected' } : w)) };
  assert.equal(T.checkTask({ assignee: 60, productId: 'p-kurta', stageId: 'k-cut', qty: 5, date: today }, rej), 'unknown-worker'); // …a rejected one never
});

// ---------------------------------------------------------------- progress
const task = (extra = {}) => ({ id: 't1', ts: at(9).getTime(), type: 'task', workerId: 0, assignee: 12, by: 0, productId: 'p-kurta', stageId: 'k-cut', qty: 200, date: today, ...extra });
const work = (id, good, extra = {}) => ({ id, ts: at(10).getTime(), type: 'work', workerId: 12, productId: 'p-kurta', stageId: 'k-cut', good, rejected: 0, reason: '', ...extra });

test('the worker’s own entries for that design + stage count toward the task', () => {
  const ledger = [task(), work('w1', 100), work('w2', 50), work('other', 30, { workerId: 21 }), work('stitch', 40, { stageId: 'k-stitch' })];
  const st = { ...base, ledger };
  const [row] = T.taskBoard(st, { now: at(14) });
  assert.deepEqual([row.done, row.left, row.pct], [150, 50, 75]);
  assert.match(T.boardLine(row, st, 'hi'), /200 में से 150 हुआ/);
  assert.match(T.taskProgressSpeech(work('w3', 1), st, 'hi', at(14)), /200 में से 150 हो गया, 50 बाकी/);
  // A corrected (reversed) entry no longer counts.
  const fixed = { ...st, ledger: [...ledger, { id: 'r1', ts: at(11).getTime(), type: 'reversal', workerId: 12, reverses: 'w2', reason: 'गलत' }] };
  assert.equal(T.taskBoard(fixed, { now: at(14) })[0].done, 100);
});

test('task status: on track, slow after noon, behind after the evening time, done', () => {
  const st = (good) => ({ ...base, ledger: [task(), ...(good ? [work('w1', good)] : [])] });
  assert.equal(T.taskBoard(st(10), { now: at(11) })[0].status, 'ok');
  assert.equal(T.taskBoard(st(10), { now: at(16) })[0].status, 'slow');
  assert.equal(T.taskBoard(st(150), { now: at(16) })[0].status, 'ok');
  assert.equal(T.taskBoard(st(150), { now: at(19, 5) })[0].status, 'behind');
  assert.equal(T.taskBoard(st(200), { now: at(19, 5) })[0].status, 'done');
  // The owner moved the summary to 9 PM: not behind yet at 7:05.
  assert.equal(T.taskBoard({ ...st(150), business: { ...base.business, summaryTime: '21:00' } }, { now: at(19, 5) })[0].status, 'ok');
});

test('a newer task for the same worker + stage + day replaces the older one', () => {
  const st = { ...base, ledger: [task(), task({ id: 't2', qty: 250 })] };
  const rows = T.taskBoard(st, { now: at(12) });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].qty, 250);
});

test('a task never shows up as the worker’s own entry (undo, tally)', () => {
  const ledger = [work('w1', 5), task({ ts: Date.now() })];
  assert.equal(lastReversible(ledger, 12)?.id, 'w1');
  assert.equal(todayTally(ledger, base.products, 12).good, 5);
});

test('the worker screen reads the task aloud', () => {
  const st = { ...base, ledger: [task({ orderId: 'o-13' }), work('w1', 150)] };
  const say = T.workerTaskSpeech(base.workers.find((w) => w.id === 12), st, 'hi', at(14));
  assert.match(say, /^रमेश जी, आज आपका काम: शर्मा .*ऑर्डर, कॉटन कुर्ता .*200 पीस कटाई। अभी तक 150 हुआ, 50 बाकी।$/);
  assert.equal(T.workerTaskSpeech(base.workers.find((w) => w.id === 21), st, 'hi', at(14)), '');
});

test('the owner can ask how the tasks are going', () => {
  const st = { ...base, ledger: [task(), work('w1', 150)] };
  assert.match(T.taskAnswer('आज के टास्क कहाँ तक पहुँचे?', st, 'hi', at(14)), /रमेश: .*200 में से 150 हुआ/);
  assert.equal(T.taskAnswer('आज का स्टेटस', st, 'hi'), null);
});

// ---------------------------------------------------------------- server rules
test('server: task events are owner-only, checked, and supervisors may give them', () => {
  assert.ok(OWNER_TYPES.has('task'));
  const ev = { ...task(), id: 'tx' };
  assert.equal(checkShape(ev), null);
  assert.equal(checkShape({ ...ev, qty: 0 }), 'bad task count');
  assert.equal(applyRules(ev, base).ok, true);
  assert.equal(applyRules({ ...ev, stageId: 's-weave' }, base).code, 'unknown-stage');
  assert.equal(T.canAssignTasks({ id: 5, role: 'supervisor' }), true);
  assert.equal(T.canAssignTasks({ id: 5, role: 'store' }), false);
  assert.equal(T.canAssignTasks({ id: 5, role: 'supervisor', status: 'pending' }), false);
});

// ---------------------------------------------------------------- evening summary
test('evening summary: pieces, wages, stock, late orders, checks, purchases, new workers, tasks behind', () => {
  const st = {
    ...base,
    orders: [...orders, { id: 'o-old', number: '9', productId: 'p-saree', customer: 'गुप्ता', qty: 500, due: '2020-01-01' }],
    purchases: [{ id: 'pu1', date: today, item: 'रेशम', unit: 'kg', qty: 5, rate: '', toCheck: true }],
    purchaseOrders: [{ id: 'po1', date: today, item: 'रेशम', unit: 'kg', qty: 50, rate: 600, due: '2099-01-01' }],
    workers: [...base.workers, { id: 60, name: { hi: 'दिनेश', en: 'Dinesh' }, status: 'pending' }],
    ledger: [task(), work('w1', 150)],
  };
  const s = E.eveningSummary(st, 'hi', at(19, 5));
  const keys = s.lines.map((l) => l.key);
  for (const k of ['made', 'wages', 'stock', 'late', 'tasks', 'tasksBehind', 'check', 'po', 'workers']) assert.ok(keys.includes(k), k);
  assert.match(s.text, /आज 150 पीस बने/);
  assert.match(s.text, /मज़दूरी ₹450/); // 150 × ₹3 cutting
  assert.match(s.text, /ऑर्डर 9 \(गुप्ता\)/);
  assert.match(s.text, /दिनेश/);
  assert.match(s.text, /पीछे: रमेश/);
  assert.ok(s.alerts >= 4);
  const en = E.eveningSummary(st, 'en', at(19, 5));
  assert.match(en.text, /150 pieces made today/);
  assert.match(E.whatsappLink(s.text), /^https:\/\/wa\.me\/\?text=/);
});

test('summary time: default 7 PM, changeable', () => {
  assert.equal(T.summaryTime({}), '19:00');
  assert.equal(T.summaryTime({ summaryTime: '20:30' }), '20:30');
  assert.equal(T.summaryTime({ summaryTime: '25:00' }), '19:00');
  assert.equal(E.summaryDue({}, at(18, 59)), false);
  assert.equal(E.summaryDue({}, at(19, 0)), true);
  assert.equal(E.timeLabel('19:00', 'en'), '7:00 PM');
  assert.equal(E.timeLabel('19:00', 'hi'), 'शाम 7:00');
});

// ---------------------------------------------------------------- the server, end to end
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-task-'));
  const port = 39900 + Math.floor(Math.random() * 90);
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    env: { ...process.env, PORT: String(port), HTTPS: '0', DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 15000);
    child.stdout.on('data', (d) => String(d).includes('KaamTrack is running') && (clearTimeout(t), resolve()));
    child.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  });
  const call = async (p, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...(await res.json()) };
  };
  return { call, stop: () => (child.kill(), fs.rmSync(dataDir, { recursive: true, force: true })) };
}

test('server: owner gives a task (PIN), a supervisor gives one (token), a plain worker cannot', async () => {
  const srv = await startServer();
  try {
    const ev = { id: 'task-1', ts: Date.now(), type: 'task', workerId: 0, assignee: 12, by: 0, productId: 'p-kurta', stageId: 'k-cut', qty: 200, date: today };
    assert.equal((await srv.call('/api/event', ev, { 'X-Owner-Pin': '0000' })).status, 403);
    const ok = await srv.call('/api/event', ev, { 'X-Owner-Pin': '1234' });
    assert.equal(ok.status, 201, JSON.stringify(ok));
    // A worker signs up, the owner approves them as a supervisor.
    const st0 = await srv.call('/api/state');
    const j = await srv.call('/api/join', { code: '4321', name: 'विनोद', stages: ['p-kurta/k-cut'], requestedRole: 'supervisor' });
    const id = j.worker.id;
    const body = { workerId: id, token: j.token, task: { assignee: 21, productId: 'p-kurta', stageId: 'k-stitch', qty: 80, date: today } };
    assert.equal((await srv.call('/api/worker/task', body)).status, 403); // still pending
    const workers = (await srv.call('/api/state')).workers.map((w) => (w.id === id ? { ...w, status: 'approved', role: 'supervisor' } : w));
    assert.equal((await srv.call('/api/setup', { workers }, { 'X-Owner-Pin': '1234' })).ok, true);
    assert.equal((await srv.call('/api/worker/task', { ...body, token: 'wrong' })).code, 'bad-token');
    const sup = await srv.call('/api/worker/task', body);
    assert.equal(sup.status, 201, JSON.stringify(sup));
    assert.equal(sup.event.by, id);
    assert.equal(sup.event.workerId, 0);
    assert.equal((await srv.call('/api/worker/task', { ...body, task: { ...body.task, stageId: 's-weave' } })).code, 'unknown-stage');
    const st = await srv.call('/api/state');
    assert.equal(st.ledger.filter((e) => e.type === 'task').length, 2);
    assert.equal(st.ledger.length, st0.ledger.length + 1); // st0 was read after the owner's task
  } finally {
    srv.stop();
  }
});
