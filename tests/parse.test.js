// Run: npm test   (or: node --test tests/*.test.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReport, parseYesNo } from '../src/lib/parse.js';
import { PRODUCTS } from '../src/data/products.js';
import { WORKERS } from '../src/data/workers.js';
import { CASES, YES_NO } from './parse.cases.js';

const ctxFor = (c) => ({ workers: WORKERS, products: PRODUCTS, identityKnown: Boolean(c.id), expect: c.expect ?? null, expectAll: c.expectAll ?? null });
const norm = (s) => (s == null ? s : String(s).normalize('NFC').replace(/़/g, ''));

for (const [label, text, c, want] of CASES) {
  test(`parse: ${label} — “${text}”`, () => {
    const got = parseReport(text, ctxFor(c));
    for (const [k, v] of Object.entries(want)) {
      const g = k === 'reason' ? norm(got[k]) : got[k];
      assert.equal(g, k === 'reason' ? norm(v) : v, `${k}: got ${JSON.stringify(got[k])}`);
    }
  });
}

for (const [text, want] of YES_NO) {
  test(`yes/no: “${text}” → ${want}`, () => assert.equal(parseYesNo(text), want));
}
