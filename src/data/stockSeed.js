// Seed data for stock, sales, purchases and orders (the demo factory).
// Kept apart from products.js so the production setup stays untouched.
//   price:        ₹ per finished piece — a voice "sold" is recorded at this price.
//   openingStock: finished pieces already in the godown before the app started.

//   materials:    raw material used per piece, taken from stock when a stage reports work
//                 (good + rejected pieces — a rejected piece used material too).
//                 `item` + `unit` must match the purchase entries.
export const PRODUCT_STOCK_DEFAULTS = {
  'p-saree': {
    price: 4500,
    openingStock: 90,
    materials: [
      { id: 'm-silk', item: 'रेशम धागा / Silk yarn', unit: 'kg', perPiece: 0.5, stageId: 's-weave' },
      { id: 'm-zari', item: 'ज़री / Zari thread', unit: 'kg', perPiece: 0.05, stageId: 's-weave' },
      { id: 'm-dye', item: 'रंग / Dye', unit: 'kg', perPiece: 0.1, stageId: 's-dye' },
      { id: 'm-sbox', item: 'पैकिंग डिब्बे / Packing boxes', unit: 'piece', perPiece: 1, stageId: 's-pack' },
    ],
  },
  'p-kurta': {
    price: 650,
    openingStock: 60,
    materials: [
      { id: 'm-cotton', item: 'कॉटन कपड़ा / Cotton fabric', unit: 'meter', perPiece: 2.25, stageId: 'k-cut' },
      { id: 'm-thread', item: 'सिलाई धागा / Sewing thread', unit: 'roll', perPiece: 0.2, stageId: 'k-stitch' },
      { id: 'm-kbox', item: 'पैकिंग डिब्बे / Packing boxes', unit: 'piece', perPiece: 1, stageId: 'k-pack' },
    ],
  },
};

/** Units the purchase form offers. */
export const UNITS = ['kg', 'meter', 'piece', 'litre', 'roll', 'box'];

const day = (offset) => {
  const d = new Date(Date.now() + offset * 86400000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Raw material the owner has already bought (the "default" purchases). */
export function seedPurchases() {
  return [
    { id: 'pur-1', date: day(-6), party: 'वाराणसी सिल्क हाउस', item: 'रेशम धागा / Silk yarn', unit: 'kg', qty: 120, rate: 4200 },
    { id: 'pur-2', date: day(-6), party: 'सूरत ज़री सेंटर', item: 'ज़री / Zari thread', unit: 'kg', qty: 15, rate: 9000 },
    { id: 'pur-3', date: day(-5), party: 'कानपुर केमिकल्स', item: 'रंग / Dye', unit: 'kg', qty: 25, rate: 850 },
    { id: 'pur-4', date: day(-4), party: 'अहमदाबाद कॉटन मिल', item: 'कॉटन कपड़ा / Cotton fabric', unit: 'meter', qty: 750, rate: 120 },
    { id: 'pur-5', date: day(-4), party: 'अहमदाबाद कॉटन मिल', item: 'सिलाई धागा / Sewing thread', unit: 'roll', qty: 200, rate: 35 },
    { id: 'pur-6', date: day(-2), party: 'शर्मा पैकेजिंग', item: 'पैकिंग डिब्बे / Packing boxes', unit: 'piece', qty: 500, rate: 18 },
  ];
}

/**
 * Customer orders. `number` is what the owner says ("ऑर्डर 12").
 * Status is never stored — it is worked out from the ledger (see business.js).
 */
export function seedOrders() {
  return [
    { id: 'o-11', number: '11', productId: 'p-saree', customer: 'गुप्ता जी (दिल्ली)', qty: 50, due: day(-1) },
    { id: 'o-12', number: '12', productId: 'p-saree', customer: 'मेहता साड़ी भंडार', qty: 200, due: day(6) },
    { id: 'o-13', number: '13', productId: 'p-kurta', customer: 'शर्मा गारमेंट्स', qty: 300, due: day(4) },
  ];
}

/** One sale already entered by the owner (it delivered order 11). */
export function seedSales() {
  return [{ id: 'sale-seed-1', date: day(-1), party: 'गुप्ता जी (दिल्ली)', productId: 'p-saree', qty: 50, rate: 4500, orderId: 'o-11' }];
}
