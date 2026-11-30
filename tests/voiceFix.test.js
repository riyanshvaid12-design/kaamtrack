// Hindi number forms Whisper writes ("साढ़े 300") read as people mean them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { findNumbers } = await import('../src/lib/numbers.js');
const { normalizeText } = await import('../src/lib/parse.js');
const read = (t) => findNumbers(normalizeText(t).split(' ')).map((x) => x.value);

test('numbers: Whisper digit forms with साढ़े / सवा / पौने', () => {
  assert.deepEqual(read('साढ़े 300 पीस'), [350]);
  assert.deepEqual(read('सवा 200'), [225]);
  assert.deepEqual(read('पौने 400'), [375]);
  assert.deepEqual(read('साढ़े 3 सौ'), [350]);
  assert.deepEqual(read('डेढ़ सौ'), [150]);
  assert.deepEqual(read('100 पीस 3 खराब'), [100, 3]);
});
