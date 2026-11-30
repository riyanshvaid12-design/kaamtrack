// File persistence for the shared state. No database, no external service.
//   <dataDir>/ledger.jsonl      — the APPEND-ONLY ledger: one JSON event per line, only ever appended.
//   <dataDir>/setup.json        — business, products/stages, workers, orders, sales, purchases.
//   <dataDir>/setup.prev.json   — the setup as it was before the last save (used if setup.json breaks).
//   <dataDir>/archive/          — a demo reset moves the old files here instead of deleting them.
import fs from 'node:fs';
import path from 'node:path';

const stampNow = () => new Date().toISOString().replace(/[:.]/g, '-');

/** A readable setup is a plain JSON object. Returns it, or null for a missing / empty / broken file. */
function readSetupFile(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** Does the file end mid-line (no final newline)? A crash during an append leaves it like that. */
function endsMidLine(file) {
  if (!fs.existsSync(file)) return false;
  const { size } = fs.statSync(file);
  if (!size) return false;
  const fd = fs.openSync(file, 'r');
  try {
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally {
    fs.closeSync(fd);
  }
}

export function createStorage(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const ledgerFile = path.join(dataDir, 'ledger.jsonl');
  const setupFile = path.join(dataDir, 'setup.json');
  const prevFile = path.join(dataDir, 'setup.prev.json');
  const tmpFile = `${setupFile}.tmp`;
  const archiveDir = path.join(dataDir, 'archive');
  // Set when an append failed part-way (e.g. disk full): the next append starts on a fresh line.
  let torn = false;

  const append = (text) => {
    const lead = torn ? '\n' : '';
    try {
      fs.appendFileSync(ledgerFile, lead + text, 'utf8');
      torn = false;
    } catch (err) {
      torn = true;
      throw err;
    }
  };

  /** Keep a broken setup file for a human to look at, out of the way of the next start. */
  const setAside = (file, label) => {
    if (!fs.existsSync(file)) return;
    fs.mkdirSync(archiveDir, { recursive: true });
    fs.renameSync(file, path.join(archiveDir, `${label}-broken-${stampNow()}.json`));
  };

  return {
    dataDir,
    exists: () => [setupFile, prevFile, ledgerFile].some((f) => fs.existsSync(f)),

    /**
     * Returns { setup, ledger, recovered }. setup is null when no readable setup exists at all
     * (the caller then starts from the default setup and keeps the ledger).
     * recovered: null (all fine) | 'prev' | 'tmp' | 'none' — where the setup came from.
     */
    load() {
      let setup = readSetupFile(setupFile);
      let recovered = null;
      // Data from before setup.prev.json existed: take a good copy now, so recovery works from day one.
      if (setup && !fs.existsSync(prevFile)) fs.copyFileSync(setupFile, prevFile);
      if (!setup) {
        // An empty or broken setup.json must not stop the server: use the last good copy.
        setAside(setupFile, 'setup');
        setup = readSetupFile(prevFile);
        recovered = setup ? 'prev' : null;
        if (!setup) {
          setup = readSetupFile(tmpFile);
          recovered = setup ? 'tmp' : 'none';
        }
        if (setup) {
          fs.writeFileSync(tmpFile, JSON.stringify(setup, null, 2), 'utf8');
          fs.renameSync(tmpFile, setupFile);
        }
        console.warn(`[storage] setup.json was missing or unreadable — recovered from: ${recovered}`);
      }

      const ledger = [];
      if (fs.existsSync(ledgerFile)) {
        const lines = fs.readFileSync(ledgerFile, 'utf8').split('\n');
        lines.forEach((line, i) => {
          if (!line.trim()) return;
          try {
            ledger.push(JSON.parse(line));
          } catch {
            // A crash mid-write can leave a partial last line; skip it rather than refuse to start.
            console.warn(`[storage] skipping unreadable ledger line ${i + 1}`);
          }
        });
        // End that partial line (append-only: nothing is rewritten), so the next entry
        // gets a line of its own instead of being glued onto the broken one and lost.
        if (endsMidLine(ledgerFile)) fs.appendFileSync(ledgerFile, '\n', 'utf8');
      }
      return { setup, ledger, recovered };
    },

    /** Append one event. The file is only ever appended to — never rewritten. */
    appendEvent(event) {
      append(`${JSON.stringify(event)}\n`);
    },

    appendMany(events) {
      if (events.length) append(events.map((e) => `${JSON.stringify(e)}\n`).join(''));
    },

    /** Setup is small and replaced as a whole: write to a temp file, then rename (atomic). */
    saveSetup(setup) {
      fs.writeFileSync(tmpFile, JSON.stringify(setup, null, 2), 'utf8');
      // Keep the previous good setup, so a damaged setup.json can be recovered on the next start.
      if (readSetupFile(setupFile)) fs.copyFileSync(setupFile, prevFile);
      fs.renameSync(tmpFile, setupFile);
    },

    /** Demo reset: keep the old data in archive/ (nothing is destroyed). */
    archive() {
      fs.mkdirSync(archiveDir, { recursive: true });
      const stamp = stampNow();
      if (fs.existsSync(ledgerFile)) fs.renameSync(ledgerFile, path.join(archiveDir, `ledger-${stamp}.jsonl`));
      if (fs.existsSync(setupFile)) fs.renameSync(setupFile, path.join(archiveDir, `setup-${stamp}.json`));
      if (fs.existsSync(prevFile)) fs.renameSync(prevFile, path.join(archiveDir, `setup-prev-${stamp}.json`));
      torn = false;
    },
  };
}
