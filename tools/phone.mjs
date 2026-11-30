// npm.cmd run phone
// Starts KaamTrack (if it isn't already running) and opens a free https link
// via localhost.run using Windows' built-in ssh. No password page, no download.
// Keep this window open while using the phone. Ctrl+C to stop.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const local = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function up() {
  try { return (await fetch(local, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
}

async function ensureApp() {
  if (await up()) { console.log(`App already running on ${local}`); return; }
  console.log('Building and starting the app...');
  const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const b = spawnSync(process.execPath, [vite, 'build'], { cwd: root, stdio: 'inherit' });
  if (b.status !== 0) { console.error('Build failed.'); process.exit(1); }
  const app = spawn(process.execPath, ['server/index.js'], { cwd: root, stdio: 'inherit' });
  process.on('exit', () => app.kill());
  for (let i = 0; i < 30 && !(await up()); i++) await sleep(1000);
  if (!(await up())) { console.error('App did not start on port ' + PORT); process.exit(1); }
}

function findSsh() {
  const win = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return fs.existsSync(win) ? win : 'ssh';
}

let lastUrl = '';
function tunnel() {
  lastUrl = '';
  const kh = path.join(root, 'tools', '.known_hosts');
  const ssh = spawn(findSsh(), [
    '-T', '-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile=${kh}`,
    '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes',
    '-R', `80:127.0.0.1:${PORT}`, 'nokey@localhost.run', '--', '--output', 'json',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '';
  const onData = (d) => {
    buf += d.toString();
    const m = buf.match(/https:\/\/[a-z0-9.-]+\.lhr\.life/);
    if (m && m[0] !== lastUrl) {
      lastUrl = m[0];
      console.log('\n========================================================');
      console.log('  Open this on your iPhone (Safari):');
      console.log('\n    ' + lastUrl + '\n');
      console.log('  Keep this window open. Link changes if it reconnects.');
      console.log('========================================================\n');
    }
    if (buf.length > 20000) buf = buf.slice(-2000);
  };
  ssh.stdout.on('data', onData);
  ssh.stderr.on('data', onData);
  // Free tunnels sometimes go dead while ssh stays connected (502 / "no tunnel").
  // Check the public link every 20s; after 2 failures in a row, reconnect.
  let fails = 0;
  const check = setInterval(async () => {
    if (!lastUrl) return;
    let ok = false;
    try { ok = (await fetch(lastUrl + '/api/state', { signal: AbortSignal.timeout(15000) })).ok; } catch {}
    fails = ok ? 0 : fails + 1;
    if (fails >= 2) { console.log('Link stopped working, getting a new one...'); clearInterval(check); ssh.kill(); }
  }, 20000);
  ssh.on('exit', () => {
    clearInterval(check);
    console.log('Tunnel dropped, reconnecting in 3s...');
    setTimeout(tunnel, 3000);
  });
  process.on('exit', () => ssh.kill());
}

process.on('SIGINT', () => process.exit(0));
await ensureApp();
console.log('Opening https tunnel...');
tunnel();
