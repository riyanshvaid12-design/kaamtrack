// The owner PIN: a simple lock on the owner pages and on data-changing endpoints.
// Stored hashed in <dataDir>/owner.json (never in setup, which every device can read).
// The default PIN is 1234 until the owner changes it in Owner → Data & PIN.
// Not bank-grade security — it stops a worker's phone from editing setup, approving wages,
// resetting or restoring the data.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_PIN = '1234';
const PIN_RE = /^\d{4,8}$/;

const hash = (pin, salt) => crypto.createHash('sha256').update(`${salt}:${pin}`).digest('hex');

export function createOwnerPin(dataDir) {
  const file = path.join(dataDir, 'owner.json');
  const load = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null; // never set → default PIN
    }
  };
  const fails = new Map(); // ip → { n, until }

  const check = (pin) => {
    const saved = load();
    const p = String(pin ?? '');
    if (!saved) return p === DEFAULT_PIN;
    const a = Buffer.from(hash(p, saved.salt));
    const b = Buffer.from(saved.hash);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  return {
    isDefault: () => !load(),
    check,
    /** Too many wrong PINs from one address → wait a minute. */
    attempt(ip, pin) {
      const f = fails.get(ip);
      if (f && f.n >= 5 && Date.now() < f.until) return { ok: false, code: 'too-many' };
      if (check(pin)) {
        fails.delete(ip);
        return { ok: true };
      }
      const n = (f && Date.now() < f.until ? f.n : 0) + 1;
      fails.set(ip, { n, until: Date.now() + 60000 });
      return { ok: false, code: 'wrong-pin' };
    },
    change(newPin) {
      if (!PIN_RE.test(String(newPin ?? ''))) return { ok: false, code: 'bad-pin' };
      const salt = crypto.randomBytes(8).toString('hex');
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ salt, hash: hash(String(newPin), salt), changedAt: Date.now() }));
      fs.renameSync(tmp, file);
      return { ok: true };
    },
  };
}
