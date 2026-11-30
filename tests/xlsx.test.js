// One Excel workbook (server/xlsx.js + src/lib/exportBook.js): a valid zip with a tab per sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
const { workbook } = await import('../server/xlsx.js');
const { exportBook } = await import('../src/lib/exportBook.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');

/** Read a zip back: { name → text }. */
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out[name] = zlib.inflateRawSync(buf.subarray(start, start + size)).toString('utf8');
    p += 46 + nameLen;
  }
  return out;
}

test('xlsx: tabs, header row, numbers stay numbers, text is escaped', () => {
  const files = unzip(workbook([{ name: 'Sales', rows: [['Date', 'Customer', 'Qty'], ['2026-11-30', 'Shah & Sons <A>', 12]] }, { name: 'Sales', rows: [['x']] }]));
  assert.ok(files['[Content_Types].xml'].includes('sheet2.xml'));
  assert.match(files['xl/workbook.xml'], /name="Sales".*name="Sales 2"/);
  const s1 = files['xl/worksheets/sheet1.xml'];
  assert.match(s1, /Shah &amp; Sons &lt;A&gt;/);
  assert.match(s1, /<c r="C2"><v>12<\/v><\/c>/);
});

test('export book: every planned tab is there, in both languages', () => {
  const state = { ...seedSetup(), ledger: [] };
  for (const lang of ['hi', 'en']) {
    const book = exportBook(state, 'month', lang);
    assert.equal(book.length, 9);
    assert.ok(book.every((s) => Array.isArray(s.rows) && s.rows.length >= 1));
  }
  assert.deepEqual(exportBook(state, 'month', 'en').map((s) => s.name), ['Orders', 'Production', 'Stock', 'Sales', 'Purchases', 'Raw material', 'Wages', 'Quality', 'Audit']);
  assert.ok(workbook(exportBook(state, 'all', 'hi')).length > 1000);
});
