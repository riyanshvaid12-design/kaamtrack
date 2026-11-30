// Worker sign-up (join code → pending worker → owner approval), held entries, roles,
// and raw-material purchases by voice. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { effectiveEvents, lastReversible, stageBalances } = await import('../src/lib/validate.js');
const { wageSheet, rawMaterials, readyStock } = await import('../src/lib/business.js');
const { todayTally } = await import('../src/lib/workerStats.js');
const { seedSetup, stampEvent } = await import('../src/lib/ledgerShape.js');
const J = await import('../src/lib/workerJoin.js');
const VP = await import('../src/lib/voicePurchase.js');
const { applyRules, checkShape, OWNER_TYPES } = await import('../server/rules.js');

const now = Date.now();
const work = (id, workerId, extra = {}) => ({ id, ts: now - 1000, type: 'work', workerId, productId: 'p-saree', stageId: 's-weave', good: 10, rejected: 0, reason: '', ...extra });

// ---------------------------------------------------------------- held entries
test('entries of a pending worker are held: kept, but not counted until approved', () => {
  const ledger = [work('a', 7), work('b', 50, { held: true })];
  assert.deepEqual(effectiveEvents(ledger).map((e) => e.id), ['a']);
  const approved = [...ledger, { id: 'ap', ts: now, type: 'worker-approve', workerId: 0, payee: 50 }];
  assert.deepEqual(effectiveEvents(approved).filter((e) => e.type === 'work').map((e) => e.id), ['a', 'b']);
  assert.equal(J.heldEvents(ledger).length, 1);
  assert.equal(J.heldEvents(approved).length, 0);
});

test('held work is left out of wages and stock, then counts after approval', () => {
  const setup = seedSetup();
  const workers = [...setup.workers, { id: 50, name: { hi: 'रमेश', en: '' }, status: 'pending' }];
  const ledger = [work('b', 50, { held: true })];
  const st = { ...setup, workers, ledger };
  const wage = (s) => wageSheet(s, 'week').rows.find((r) => r.workerId === 50);
  assert.equal(wage(st).pieces, 0);
  const approvedState = { ...st, ledger: [...ledger, { id: 'ap', ts: now, type: 'worker-approve', workerId: 0, payee: 50 }] };
  assert.equal(wage(approvedState).pieces, 10);
  // Raw material used follows the same rule (recipe: silk per woven piece).
  const silk = (s) => rawMaterials(s).find((r) => r.item.startsWith('रेशम')).used;
  assert.equal(silk(st), 0);
  assert.equal(silk(approvedState), 5);
  assert.ok(readyStock(st));
});

test('the worker sees held entries as "to check" and can still undo the latest', () => {
  const ledger = [work('b', 50, { held: true, ts: now - 500 })];
  const tally = todayTally(ledger, seedSetup().products, 50);
  assert.equal(tally.good, 0);
  assert.equal(tally.entries[0].held, true);
  assert.equal(lastReversible(ledger, 50)?.id, 'b');
});

test('stampEvent marks entries of a pending worker as held (browser side)', () => {
  const setup = { ...seedSetup(), workers: [{ id: 50, name: { hi: 'रमेश' }, status: 'pending' }, { id: 7, name: { hi: 'सुनीता' } }] };
  assert.equal(stampEvent(setup, { type: 'work', workerId: 50 }).held, true);
  assert.equal(stampEvent(setup, { type: 'work', workerId: 7 }).held, undefined);
});

test('worker-approve is an owner-only ledger event', () => {
  assert.ok(OWNER_TYPES.has('worker-approve'));
  const e = { id: 'x', ts: now, type: 'worker-approve', workerId: 0, payee: 50 };
  assert.equal(checkShape(e), null);
  assert.equal(checkShape({ ...e, payee: undefined }), 'payee missing');
  const state = { ...seedSetup(), workers: [{ id: 50, name: {} }], ledger: [] };
  assert.equal(applyRules(e, state).ok, true);
  assert.equal(applyRules({ ...e, payee: 99 }, state).code, 'unknown-worker');
});

// ---------------------------------------------------------------- sign-up helpers
test('sign-up makes a pending worker with the next id, chosen stages and a role request', () => {
  const setup = seedSetup();
  assert.equal(J.checkSignup({ name: 'रमेश', stages: ['p-saree/s-weave'] }, setup.products), null);
  assert.equal(J.checkSignup({ name: 'र', stages: ['p-saree/s-weave'] }, setup.products), 'bad-name');
  assert.equal(J.checkSignup({ name: 'रमेश', stages: [] }, setup.products), 'no-stage');
  assert.equal(J.checkSignup({ name: 'रमेश', stages: [], requestedRole: 'store' }, setup.products), null);
  assert.equal(J.checkSignup({ name: 'रमेश', stages: ['p-x/s-y'] }, setup.products), 'unknown-stage');
  const w = J.signupWorker({ name: ' रमेश  कुमार ', stages: ['p-saree/s-weave'], requestedRole: 'supervisor' }, setup.workers);
  assert.equal(w.id, 43);
  assert.equal(w.name.hi, 'रमेश कुमार');
  assert.equal(w.status, 'pending');
  assert.equal(w.role, 'worker'); // only the owner grants roles
  assert.equal(w.requestedRole, 'supervisor');
});

test('existing workers stay approved workers with every stage open', () => {
  const old = seedSetup().workers[0];
  assert.equal(J.isPending(old), false);
  assert.equal(J.roleOf(old), 'worker');
  assert.equal(J.ownStages(old, seedSetup().products), null);
  assert.equal(J.canPurchase(old), false);
  assert.equal(J.canPurchase({ ...old, role: 'store' }), true);
  assert.equal(J.canPurchase({ ...old, role: 'store', status: 'pending' }), false);
  assert.equal(J.canConfirmPurchases({ ...old, role: 'supervisor' }), true);
});

test('an old worker on a new phone is found by name, in either script', () => {
  const workers = seedSetup().workers;
  assert.equal(J.findWorkerByName(workers, 'रमेश')?.id, 12);
  assert.equal(J.findWorkerByName(workers, 'Ramesh')?.id, 12);
  assert.equal(J.findWorkerByName(workers, 'Deepak'), null);
});

test('owner approves by voice: "हाँ, मेरा worker है"', () => {
  const ws = [{ id: 50, name: { hi: 'रमेश' }, status: 'pending' }, { id: 7, name: { hi: 'सुनीता' } }];
  assert.deepEqual(J.approvalReply('हाँ, मेरा worker है', ws), { approve: 50 });
  assert.deepEqual(J.approvalReply('हाँ', ws, 50), { approve: 50 });
  assert.deepEqual(J.approvalReply('रमेश को approve करो', ws), { approve: 50 });
  assert.equal(J.approvalReply('आज का स्टेटस बताओ', ws), null);
  assert.equal(J.approvalReply('हाँ, मेरा worker है', [ws[1]]), null); // nobody waiting
  const two = [...ws, { id: 51, name: { hi: 'गोपाल' }, status: 'pending' }];
  assert.ok(J.approvalReply('हाँ मेरा worker है', two).ask);
  assert.deepEqual(J.approvalReply('गोपाल मेरा कारीगर है', two), { approve: 51 });
});

// ---------------------------------------------------------------- voice purchases
const fresh = () => ({ ...seedSetup(), ledger: [] });
function talk(state, lines, worker = null) {
  let flow = null;
  let last = null;
  for (const line of lines) {
    last = VP.purchaseTurn(flow, line, state, { lang: 'hi', worker });
    if (!last) return null;
    flow = last.flow;
  }
  return last;
}

test('purchase: the example sentence reads back qty, material, supplier, rate and total, then saves', () => {
  const st = fresh();
  const first = VP.purchaseTurn(null, '40 किलो रेशम आया, शाह यार्न से, 600 रुपये किलो', st, { lang: 'hi' });
  assert.match(first.say, /40 किलो रेशम धागा, शाह यार्न से, 600 रुपये किलो, कुल ₹24,000। सेव करूँ\?/);
  const done = VP.purchaseTurn(first.flow, 'हाँ', st, { lang: 'hi' });
  const { sheet, row } = VP.purchaseRow(done.save, st);
  assert.equal(sheet, 'purchases');
  assert.deepEqual([row.item, row.unit, row.qty, row.rate, row.party], ['रेशम धागा / Silk yarn', 'kg', 40, 600, 'शाह यार्न']);
  const after = { ...st, purchases: [...st.purchases, { id: 'n1', ...row }] };
  const silk = (s) => rawMaterials(s).find((r) => r.item === 'रेशम धागा / Silk yarn').qty;
  assert.equal(silk(after) - silk(st), 40); // raw material stock goes up
});

test('purchase: Hinglish works too', () => {
  const r = VP.purchaseTurn(null, '40 kg silk aaya shah yarn se 600 rupaye kilo', fresh(), { lang: 'hi' });
  assert.equal(r.flow.draft.qty, 40);
  assert.equal(r.flow.draft.rate, 600);
  assert.equal(r.flow.draft.party, 'Shah Yarn');
});

test('purchase: rate and supplier are optional ("बाद में")', () => {
  const st = fresh();
  const asked = VP.purchaseTurn(null, '40 किलो रेशम खरीदा', st, { lang: 'hi' });
  assert.match(asked.say, /बाद में/);
  const confirm = VP.purchaseTurn(asked.flow, 'बाद में', st, { lang: 'hi' });
  assert.match(confirm.say, /सप्लायर बाद में, रेट बाद में/);
  const saved = VP.purchaseTurn(confirm.flow, 'हाँ', st, { lang: 'hi' });
  assert.equal(VP.purchaseRow(saved.save, st).row.rate, '');
});

test('purchase: asks for what is missing', () => {
  const st = fresh();
  const r = VP.purchaseTurn(null, 'रेशम आया शाह यार्न से', st, { lang: 'hi' });
  assert.match(r.say, /कितना/);
  const r2 = VP.purchaseTurn(r.flow, '40 किलो', st, { lang: 'hi' });
  assert.match(r2.say, /रेट/);
});

test('purchase: warns on an unusually large quantity', () => {
  const r = talk(fresh(), ['5000 किलो रेशम खरीदा शाह यार्न से 600 रुपये किलो']);
  assert.match(r.say, /ध्यान दीजिए/);
});

test('purchase order → "ordered" → "शाह यार्न का माल आ गया" → received, stock goes up', () => {
  let st = fresh();
  const r = talk(st, ['शाह यार्न को 100 किलो रेशम का ऑर्डर दो', 'बाद में', 'हाँ']);
  const po = VP.purchaseRow(r.save, st);
  assert.equal(po.sheet, 'purchaseOrders');
  assert.deepEqual([po.row.qty, po.row.party, po.row.item], [100, 'शाह यार्न', 'रेशम धागा / Silk yarn']);
  st = { ...st, purchaseOrders: [{ id: 'po1', ...po.row }] };
  const before = rawMaterials(st).find((x) => x.item === po.row.item);
  assert.equal(before.onOrder, 100);
  const got = talk(st, ['शाह यार्न का माल आ गया']);
  assert.match(got.say, /ऑर्डर नंबर 1: 100 किलो रेशम धागा आया/);
  const saved = VP.purchaseTurn(got.flow, 'हाँ', st, { lang: 'hi' });
  const row = VP.purchaseRow(saved.save, st);
  assert.equal(row.row.poId, 'po1');
  st = { ...st, purchases: [...st.purchases, { id: 'r1', ...row.row }] };
  const after = rawMaterials(st).find((x) => x.item === po.row.item);
  assert.equal(after.qty - before.qty, 100);
  assert.equal(after.onOrder, 0);
});

test('customer orders and other questions are left to the existing assistant', () => {
  const st = fresh();
  assert.equal(VP.purchaseTurn(null, 'नया ऑर्डर शर्मा टेक्सटाइल्स, डिज़ाइन 7, 500 साड़ी', st, { lang: 'hi' }), null);
  assert.equal(VP.purchaseTurn(null, 'आज का स्टेटस बताओ', st, { lang: 'hi' }), null);
  assert.equal(VP.purchaseAnswer('इस हफ़्ते कितना खरीदा?', st, 'hi'), null);
});

test('questions: "रेशम कितना बचा है?" and "इस महीने Shah Yarn से कितना लिया?"', () => {
  let st = fresh();
  assert.match(VP.purchaseAnswer('रेशम कितना बचा है?', st, 'hi'), /रेशम धागा 120 किलो बचा है/);
  const today = new Date().toISOString().slice(0, 10);
  st = { ...st, purchases: [...st.purchases, { id: 'n1', date: today, item: 'रेशम धागा / Silk yarn', unit: 'kg', qty: 40, rate: 600, party: 'शाह यार्न' }] };
  const a = VP.purchaseAnswer('इस महीने Shah Yarn से कितना लिया?', st, 'hi');
  assert.match(a, /शाह यार्न से 1 बार लिया: 40 किलो रेशम धागा। कुल ₹24,000/);
  assert.match(VP.purchaseAnswer('how much silk is left', st, 'en'), /160 kg of Silk yarn is left/);
});

test('a Store person\'s purchase is saved "to check"; a supervisor confirms it with the rate', () => {
  const st = fresh();
  const store = { id: 60, name: { hi: 'मनोज' }, role: 'store' };
  const r = talk(st, ['40 किलो रेशम आया शाह यार्न से', 'बाद में'], store);
  assert.match(r.say, /जाँचेंगे/);
  const built = VP.buildPurchase('purchase', { item: 'रेशम धागा / Silk yarn', unit: 'kg', qty: 40, rate: '', party: 'शाह यार्न' }, st, store);
  assert.equal(built.row.toCheck, true);
  assert.equal(built.row.by, 60);
  const sup = VP.buildPurchase('purchase', { item: 'x', unit: 'kg', qty: 1 }, st, { id: 61, role: 'supervisor', name: {} });
  assert.equal(sup.row.toCheck, undefined);
  assert.deepEqual(VP.confirmPatch('600', { id: 61 }).patch.rate, 600);
  assert.equal(VP.confirmPatch('-1', { id: 61 }).error, 'bad-rate');
  assert.equal(VP.buildPurchase('purchase', { item: '', qty: 1 }, st, store).error, 'bad-item');
  assert.equal(VP.buildPurchase('receive', { poId: 'nope', qty: 1 }, st, store).error, 'no-open-order');
});

// ---------------------------------------------------------------- the server, end to end
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-join-'));
  const port = 39000 + Math.floor(Math.random() * 900);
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

test('server: join code → sign-up → held entry → owner approves → it counts', async () => {
  const srv = await startServer();
  try {
    assert.equal((await srv.call('/api/join/check', { code: '0000' })).status, 403);
    assert.equal((await srv.call('/api/join/check', { code: '4321' })).ok, true); // default join code
    assert.equal((await srv.call('/api/owner/join-code')).code, '4321');
    // A stage that still has pieces to work on in the seeded demo factory.
    const st0 = await srv.call('/api/state');
    const spot = st0.products.flatMap((p) => stageBalances(st0.ledger, p).map((r) => ({ p, r }))).find(({ r }) => r.available >= 5);
    const [pid, sid] = [spot.p.id, spot.r.stage.id];
    const j = await srv.call('/api/join', { code: '4321', name: 'रमेश कुमार', stages: [`${pid}/${sid}`], requestedRole: 'store' });
    assert.equal(j.status, 201);
    assert.equal(j.worker.status, 'pending');
    assert.ok(j.token);
    const id = j.worker.id;
    const ev = await srv.call('/api/event', { id: 'held-1', ts: Date.now(), type: 'work', workerId: id, productId: pid, stageId: sid, good: 5, rejected: 0, reason: '' });
    assert.equal(ev.event?.held, true, JSON.stringify(ev));
    const wages = async () => (await srv.call('/api/wages?range=week')).rows.find((r) => r.workerId === id)?.pieces ?? 0;
    assert.equal(await wages(), 0);
    // A pending Store request can't buy yet.
    assert.equal((await srv.call('/api/worker/purchase', { workerId: id, token: j.token, kind: 'purchase', row: { item: 'रेशम धागा / Silk yarn', unit: 'kg', qty: 1 } })).status, 403);
    // The owner says yes (owner PIN is still the default) and gives the Store role.
    const ap = await srv.call('/api/event', { id: 'ap-1', ts: Date.now(), type: 'worker-approve', workerId: 0, payee: id }, { 'X-Owner-Pin': '1234' });
    assert.equal(ap.ok, true);
    const st = await srv.call('/api/state');
    const workers = st.workers.map((w) => (w.id === id ? { ...w, status: 'approved', role: 'store' } : w));
    assert.equal((await srv.call('/api/setup', { workers }, { 'X-Owner-Pin': '1234' })).ok, true);
    assert.equal(await wages(), 5);
    // Store purchase: needs this phone's token, saved "to check".
    assert.equal((await srv.call('/api/worker/purchase', { workerId: id, token: 'wrong', kind: 'purchase', row: { item: 'x', unit: 'kg', qty: 1 } })).code, 'bad-token');
    const p = await srv.call('/api/worker/purchase', { workerId: id, token: j.token, kind: 'purchase', row: { item: 'रेशम धागा / Silk yarn', unit: 'kg', qty: 40, rate: '', party: 'शाह यार्न' } });
    assert.equal(p.status, 201);
    assert.equal(p.row.toCheck, true);
    // A store person can't confirm their own purchase; the owner changes the join code.
    assert.equal((await srv.call('/api/worker/purchase-confirm', { workerId: id, token: j.token, id: p.row.id, rate: 600 })).status, 403);
    assert.equal((await srv.call('/api/owner/join-code', { code: '98' })).status, 400);
    assert.equal((await srv.call('/api/owner/join-code', { code: '9876' })).ok, true);
    assert.equal((await srv.call('/api/join/check', { code: '4321' })).status, 403);
    // An old worker on a new phone, as picking a name used to do.
    const claim = await srv.call('/api/join', { code: '9876', claimId: 12 });
    assert.equal(claim.claimed, true);
    assert.equal(claim.worker.id, 12);
  } finally {
    srv.stop();
  }
});
