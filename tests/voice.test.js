// Joining speech results (Chrome gives pieces, iOS Safari repeats the sentence so far).
// Run: npm test   (or: node --test tests/*.test.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { joinResults } = await import('../src/lib/voice.js');
const R = (...parts) => parts.map((t) => [{ transcript: t }]);

test('chrome-style pieces are joined as-is', () => {
  assert.equal(joinResults(R('Ramesh', ' 50 piece', ' stitching'), false), 'Ramesh 50 piece stitching');
  // Repeated words are kept off iOS ("paanch paanch").
  assert.equal(joinResults(R('paanch', 'paanch'), false), 'paanch paanch');
});

test('ios-style cumulative results are not doubled', () => {
  assert.equal(joinResults(R('Ramesh', 'Ramesh 50', 'Ramesh 50 piece'), true), 'Ramesh 50 piece');
  assert.equal(joinResults(R('Ramesh 50', '50'), true), 'Ramesh 50');
  assert.equal(joinResults(R('Ramesh', '50 piece'), true), 'Ramesh 50 piece');
  assert.equal(joinResults(R('', 'haan'), true), 'haan');
});
