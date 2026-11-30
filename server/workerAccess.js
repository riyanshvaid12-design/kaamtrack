// Worker phones: the factory JOIN CODE (separate from the owner PIN) and one token per signed-up phone.
//   <dataDir>/join.json          { code }            — the owner sees and changes it on Data & PIN.
//   <dataDir>/worker-tokens.json { [workerId]: hash } — a phone that signed up proves who it is
//                                                      when it buys raw material (Store / Supervisor).
// Like the owner PIN, these live outside setup.json, which every device can read.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_JOIN_CODE, JOIN_CODE_RE } from '../src/lib/workerJoin.js';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

export function createWorkerAccess(dataDir) {
  const joinFile = path.join(dataDir, 'join.json');
  const tokenFile = path.join(dataDir, 'worker-tokens.json');
  const fails = new Map(); // ip → { n, until }

  const code = () => {
    const saved = readJson(joinFile, null);
    return JOIN_CODE_RE.test(String(saved?.code ?? '')) ? String(saved.code) : DEFAULT_JOIN_CODE;
  };

  return {
    code,
    setCode(next) {
      if (!JOIN_CODE_RE.test(String(next ?? ''))) return { ok: false, code: 'bad-code' };
      writeJson(joinFile, { code: String(next), changedAt: Date.now() });
      return { ok: true, code: String(next) };
    },
    /** Too many wrong codes from one address → wait a minute. */
    attempt(ip, given) {
      const f = fails.get(ip);
      if (f && f.n >= 5 && Date.now() < f.until) return { ok: false, code: 'too-many' };
      if (String(given ?? '').trim() === code()) {
        fails.delete(ip);
        return { ok: true };
      }
      const n = (f && Date.now() < f.until ? f.n : 0) + 1;
      fails.set(ip, { n, until: Date.now() + 60000 });
      return { ok: false, code: 'wrong-code' };
    },
    /** A new token for this worker's phone (replaces an older phone's). */
    issueToken(workerId) {
      const token = crypto.randomBytes(18).toString('base64url');
      const all = readJson(tokenFile, {});
      all[workerId] = sha(token);
      writeJson(tokenFile, all);
      return token;
    },
    /**
     * Is this the worker's phone? Workers added by the owner before sign-up existed have no
     * token on file — they keep working as before (the worker id alone, like every entry).
     */
    checkToken(workerId, token) {
      const saved = readJson(tokenFile, {})[workerId];
      if (!saved) return true;
      const a = Buffer.from(sha(token ?? ''));
      const b = Buffer.from(saved);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
  };
}
