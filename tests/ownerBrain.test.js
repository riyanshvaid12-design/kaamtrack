// The owner's brain on the server (Telegram) and a classify fix ("kitna bana" ≠ "Banarasi").
import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const k of Object.keys(process.env)) if (/^(GROQ_|OPENAI_|GEMINI_|AI_FALLBACK_)/.test(k)) delete process.env[k];
process.env.GROQ_API_KEY = ''; // a real .env on this computer must not switch the AI on here
const { classify } = await import('../src/lib/ownerAssistant.js');
const { answerOwnerText } = await import('../server/ownerBrain.js');
const { seedSetup } = await import('../src/lib/ledgerShape.js');

const state = () => ({
  ...seedSetup(),
  products: [{ id: 'p1', code: '7', name: { hi: 'बनारसी सिल्क साड़ी', en: 'Banarasi Silk Saree' }, targetQty: 100, stages: [{ id: 's1', name: { hi: 'बुनाई', en: 'Weaving' }, rate: 10 }] }],
  ledger: [],
});

test('classify: "aaj kitna bana" is production, not the Banarasi design', () => {
  for (const q of ['aaj kitna bana?', 'aaj kitna bana hai', 'आज कितना बना?']) assert.equal(classify(q, state()).intent, 'production', q);
  assert.equal(classify('banarasi ka stock', state()).product?.id, 'p1');
});

test('owner brain without AI: the rules answer, read-only', async () => {
  const st = state();
  const before = JSON.stringify(st);
  const a = await answerOwnerText('aaj kitna bana?', st);
  assert.ok(a && typeof a === 'string');
  assert.equal(JSON.stringify(st), before, 'nothing written');
  assert.equal(await answerOwnerText('   ', st), '');
});
