// Pure helpers shared by the browser AND the Node server (no React, no DOM),
// so both stamp ledger events and seed data in exactly the same way.
import { PRODUCTS, BUSINESS } from '../data/products.js';
import { WORKERS } from '../data/workers.js';
import { generateDemoEvents } from './demoData.js';
import { PRODUCT_STOCK_DEFAULTS, seedOrders, seedPurchases, seedSales } from '../data/stockSeed.js';

/** The setup part of the shared state (everything except the ledger). */
export const SETUP_KEYS = ['business', 'products', 'workers', 'orders', 'sales', 'purchases', 'purchaseOrders'];

export const uid = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Stamp an event with id, time, device and name snapshots before it is appended. */
export function stampEvent(setup, event, device = { id: 'unknown', label: 'unknown' }) {
  const product = setup.products?.find((p) => p.id === event.productId);
  const stage = product?.stages.find((s) => s.id === event.stageId);
  const worker = setup.workers?.find((w) => w.id === event.workerId);
  return {
    raw: '',
    ...event,
    id: event.id ?? uid('e'),
    ts: event.ts ?? Date.now(),
    device: event.device ?? device.label,
    deviceId: event.deviceId ?? device.id,
    productName: event.productName ?? { ...product?.name },
    productCode: event.productCode ?? product?.code ?? '',
    stageName: event.stageName ?? { ...stage?.name },
    workerName: event.workerName ?? { ...worker?.name },
    // A worker still waiting for the owner's approval: kept, but not counted until approved.
    ...(worker?.status === 'pending' && event.workerId > 0 ? { held: true } : {}),
  };
}

/** Seed configuration (the demo factory). */
export function seedSetup() {
  return withStockDefaults({ business: BUSINESS, products: PRODUCTS, workers: WORKERS, orders: [], sales: [], purchases: [], purchaseOrders: [] });
}

/**
 * Fill in stock defaults without overwriting anything the owner set:
 * catalogue price / opening stock for the demo designs, and — only when the factory has
 * no purchases AND no orders yet — the default raw material, orders and one past sale.
 */
export function withStockDefaults(setup) {
  const products = (setup.products ?? []).map((p) => {
    const d = PRODUCT_STOCK_DEFAULTS[p.id];
    if (!d) return p;
    return {
      ...p,
      price: p.price ?? d.price,
      openingStock: p.openingStock ?? d.openingStock,
      materials: p.materials ?? d.materials.map((m) => ({ ...m })),
    };
  });
  const fresh = !(setup.purchases?.length || setup.orders?.length);
  const ids = new Set(products.map((p) => p.id));
  return {
    ...setup,
    products,
    ...(fresh
      ? {
          purchases: seedPurchases(),
          orders: seedOrders().filter((o) => ids.has(o.productId)),
          sales: setup.sales?.length ? setup.sales : seedSales().filter((r) => ids.has(r.productId)),
        }
      : {}),
  };
}

/** A fresh dataset: seed setup + a realistic demo ledger, stamped like real entries. */
export function seedState(device = { id: 'seed', label: 'demo seed' }) {
  const setup = seedSetup();
  const ledger = generateDemoEvents({ products: setup.products, workers: setup.workers }).map((e) => stampEvent(setup, e, device));
  return { ...setup, ledger };
}
