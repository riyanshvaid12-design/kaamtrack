// Setup saves without lost updates — pure helpers for the browser AND the server.
//
// A phone used to send its WHOLE setup, so if two phones edited at once (the owner adds a sale on
// one, a purchase on the other) the second save wiped the first. Now a phone sends only what IT
// changed since it last heard from the server — rows added, changed or removed, by id — and the
// server applies that on top of what it has. Edits to different rows never overwrite each other;
// two edits to the very same row: the later one wins, as before.
//
//   patch = { business?: {...}, lists: { [key]: { upsert: [row], remove: [id] } } }

const LIST_KEYS = ['products', 'workers', 'orders', 'sales', 'purchases', 'purchaseOrders'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What changed from `base` (the setup last received from the server) to `current`. */
export function diffSetup(base, current) {
  const patch = { lists: {} };
  if (!same(base?.business ?? {}, current?.business ?? {})) patch.business = current.business ?? {};
  for (const key of LIST_KEYS) {
    const before = new Map((base?.[key] ?? []).map((r) => [r.id, r]));
    const now = current?.[key] ?? [];
    const nowIds = new Set(now.map((r) => r.id));
    const upsert = now.filter((r) => !same(before.get(r.id), r));
    const remove = [...before.keys()].filter((id) => !nowIds.has(id));
    // Moving rows (e.g. reordering stages lives inside a product, so it is an upsert) — a list
    // whose order alone changed is sent whole as its order.
    const order = !upsert.length && !remove.length && !same([...before.keys()], now.map((r) => r.id)) ? now.map((r) => r.id) : null;
    if (upsert.length || remove.length || order) patch.lists[key] = { upsert, remove, ...(order ? { order } : {}) };
  }
  return patch;
}

export const isEmptyPatch = (patch) => !patch.business && !Object.keys(patch.lists ?? {}).length;

/** Apply a phone's changes on top of the server's current setup. Returns a new setup. */
export function applySetupPatch(setup, patch) {
  const next = { ...setup };
  if (patch?.business && typeof patch.business === 'object') next.business = { ...patch.business };
  for (const [key, change] of Object.entries(patch?.lists ?? {})) {
    if (!LIST_KEYS.includes(key)) continue;
    const remove = new Set(change.remove ?? []);
    let list = (setup[key] ?? []).filter((r) => !remove.has(r.id));
    for (const row of change.upsert ?? []) {
      if (!row || row.id == null) continue;
      const i = list.findIndex((r) => r.id === row.id);
      if (i >= 0) list = list.map((r, j) => (j === i ? row : r));
      else list = [...list, row];
    }
    if (Array.isArray(change.order)) {
      const pos = new Map(change.order.map((id, i) => [id, i]));
      list = [...list].sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity));
    }
    next[key] = list;
  }
  return next;
}

/** Light check of a patch's shape. Returns an error message or null. */
export function checkPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return 'patch must be an object';
  if (patch.business != null && typeof patch.business !== 'object') return 'business must be an object';
  for (const [key, change] of Object.entries(patch.lists ?? {})) {
    if (!LIST_KEYS.includes(key)) return `unknown list "${key}"`;
    if (!change || typeof change !== 'object') return `bad change for ${key}`;
    if (change.upsert != null && !Array.isArray(change.upsert)) return `${key}.upsert must be an array`;
    if (change.remove != null && !Array.isArray(change.remove)) return `${key}.remove must be an array`;
    if (change.order != null && !Array.isArray(change.order)) return `${key}.order must be an array`;
  }
  return null;
}
