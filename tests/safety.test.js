// Data safety on the server: crash-torn ledger lines, a broken setup.json, who may undo an entry,
// and per-user lockouts behind a hosting proxy. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStorage } from '../server/storage.js';
import { reversalNeedsOwner } from '../server/rules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kt-safe-'));
const quiet = (fn) => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
  }
};

// ---------------------------------------------------------------- storage
test('ledger: an entry saved after a crash-torn last line survives the next restart', () => {
  const dir = tmpDir();
  try {
    const s = createStorage(dir);
    s.saveSetup({ business: {} });
    s.appendEvent({ id: 'a', type: 'work' });
    fs.appendFileSync(path.join(dir, 'ledger.jsonl'), '{"id":"torn","ty'); // the crash
    const first = quiet(() => createStorage(dir).load());
    assert.deepEqual(first.ledger.map((e) => e.id), ['a']);
    createStorage(dir).appendEvent({ id: 'b', type: 'work' });
    const again = quiet(() => createStorage(dir).load());
    assert.deepEqual(again.ledger.map((e) => e.id), ['a', 'b']);
    // Append-only: the torn text is still there, nothing was rewritten.
    assert.match(fs.readFileSync(path.join(dir, 'ledger.jsonl'), 'utf8'), /"torn","ty\n/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ledger: a failed append does not glue the next entry onto it', () => {
  const dir = tmpDir();
  try {
    const s = createStorage(dir);
    s.appendEvent({ id: 'a' });
    const real = fs.appendFileSync;
    fs.appendFileSync = (file, text, enc) => {
      real(file, String(text).slice(0, 5), enc); // half written, then the disk is full
      throw new Error('ENOSPC');
    };
    try {
      assert.throws(() => s.appendEvent({ id: 'lost' }));
    } finally {
      fs.appendFileSync = real;
    }
    s.appendEvent({ id: 'c' });
    assert.deepEqual(quiet(() => s.load()).ledger.map((e) => e.id), ['a', 'c']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('setup: an empty or broken setup.json falls back to the last good copy, and is kept aside', () => {
  const dir = tmpDir();
  try {
    const s = createStorage(dir);
    s.saveSetup({ business: { name: 'one' } });
    s.saveSetup({ business: { name: 'two' } });
    for (const broken of ['', '{"business": {"na']) {
      fs.writeFileSync(path.join(dir, 'setup.json'), broken);
      const { setup, recovered } = quiet(() => createStorage(dir).load());
      assert.equal(recovered, 'prev');
      assert.equal(setup.business.name, 'one');
      // setup.json is readable again, and the broken one is in archive/.
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'setup.json'), 'utf8')).business.name, 'one');
    }
    assert.equal(fs.readdirSync(path.join(dir, 'archive')).filter((f) => f.startsWith('setup-broken-')).length, 2);
    // Nothing readable at all → null (the server then starts from the default setup).
    fs.writeFileSync(path.join(dir, 'setup.json'), 'null');
    fs.rmSync(path.join(dir, 'setup.prev.json'));
    assert.equal(quiet(() => createStorage(dir).load()).setup, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('corrections: own entry or supervisor → no PIN; someone else\'s entry → owner PIN', () => {
  const state = {
    workers: [{ id: 7 }, { id: 12 }, { id: 50, role: 'supervisor', status: 'approved' }, { id: 51, role: 'supervisor', status: 'pending' }],
    ledger: [{ id: 'w12', type: 'work', workerId: 12 }],
  };
  const undo = (workerId, reverses = 'w12') => ({ type: 'reversal', workerId, reverses });
  assert.equal(reversalNeedsOwner(undo(12), state), false); // own
  assert.equal(reversalNeedsOwner(undo(7), state), true); // someone else's
  assert.equal(reversalNeedsOwner(undo(0), state), true); // the owner's own screen → PIN
  assert.equal(reversalNeedsOwner(undo(50), state), false); // approved supervisor
  assert.equal(reversalNeedsOwner(undo(51), state), true); // supervisor still pending
  assert.equal(reversalNeedsOwner(undo(7, 'missing'), state), false); // rules answer nothing-to-reverse
  assert.equal(reversalNeedsOwner({ type: 'work', workerId: 7 }, state), false);
});

// ---------------------------------------------------------------- the server, end to end
async function startServer({ env = {}, dataDir = tmpDir() } = {}) {
  const port = 40100 + Math.floor(Math.random() * 800);
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    env: { ...process.env, TRUST_PROXY: '', RAILWAY_ENVIRONMENT: '', RAILWAY_ENVIRONMENT_NAME: '', ...env, PORT: String(port), HTTPS: '0', DATA_DIR: dataDir },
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
  const stop = () =>
    new Promise((resolve) => {
      child.once('exit', resolve);
      child.kill();
    });
  return { call, stop, dataDir };
}

test('server: starts with an empty setup.json and keeps the ledger', async () => {
  let srv = await startServer();
  const before = (await srv.call('/api/state')).ledger.length;
  await srv.stop();
  fs.writeFileSync(path.join(srv.dataDir, 'setup.json'), '');
  fs.rmSync(path.join(srv.dataDir, 'setup.prev.json'), { force: true });
  srv = await startServer({ dataDir: srv.dataDir });
  try {
    const st = await srv.call('/api/state');
    assert.equal(st.ledger.length, before); // the demo seed was NOT appended a second time
    assert.ok(st.products.length > 0 && st.workers.length > 0);
  } finally {
    await srv.stop();
    fs.rmSync(srv.dataDir, { recursive: true, force: true });
  }
});

test('server: a worker undoes only their own entry; the owner PIN undoes anyone\'s', async () => {
  const srv = await startServer();
  try {
    await srv.call('/api/owner/pin', { newPin: '2468' }, { 'X-Owner-Pin': '1234' });
    const stock = await srv.call('/api/stock?lang=en');
    let spot;
    for (const p of stock.wip) for (const s of p.stages) if (!spot && s.waiting >= 2) spot = { productId: p.productId, stageId: s.stageId };
    assert.ok(spot, 'a stage with pieces waiting');
    const work = (id) => srv.call('/api/event', { id, ts: Date.now(), type: 'work', workerId: 12, ...spot, good: 1, rejected: 0 });
    assert.equal((await work('mine-1')).status, 201);
    assert.equal((await work('mine-2')).status, 201);
    const undo = (id, workerId, target, headers) =>
      srv.call('/api/event', { id, ts: Date.now(), type: 'reversal', workerId, reverses: target, reason: 'galat' }, headers);
    const other = await undo('u-1', 7, 'mine-2');
    assert.equal(other.status, 403);
    assert.equal(other.code, 'not-yours');
    assert.equal((await undo('u-2', 7, 'mine-2', { 'X-Owner-Pin': '1234' })).status, 403); // old default PIN
    assert.equal((await undo('u-3', 12, 'mine-2')).status, 201); // own entry, no PIN
    assert.equal((await undo('u-4', 0, 'mine-1', { 'X-Owner-Pin': '2468' })).status, 201); // owner
  } finally {
    await srv.stop();
    fs.rmSync(srv.dataDir, { recursive: true, force: true });
  }
});

test('server: behind a proxy (TRUST_PROXY=1) one person\'s wrong PINs do not lock out everyone', async () => {
  const srv = await startServer({ env: { TRUST_PROXY: '1' } });
  try {
    const from = (ip) => ({ 'X-Forwarded-For': ip });
    for (let i = 0; i < 5; i += 1) await srv.call('/api/owner/login', { pin: '0000' }, from('10.0.0.1'));
    assert.equal((await srv.call('/api/owner/login', { pin: '1234' }, from('10.0.0.1'))).status, 429);
    assert.equal((await srv.call('/api/owner/login', { pin: '1234' }, from('10.0.0.2'))).status, 200);
  } finally {
    await srv.stop();
    fs.rmSync(srv.dataDir, { recursive: true, force: true });
  }
});

test('server: without a proxy a faked X-Forwarded-For cannot dodge the lockout', async () => {
  const srv = await startServer();
  try {
    for (let i = 0; i < 5; i += 1) await srv.call('/api/owner/login', { pin: '0000' }, { 'X-Forwarded-For': `10.0.0.${i}` });
    assert.equal((await srv.call('/api/owner/login', { pin: '1234' }, { 'X-Forwarded-For': '10.9.9.9' })).status, 429);
  } finally {
    await srv.stop();
    fs.rmSync(srv.dataDir, { recursive: true, force: true });
  }
});
