// The owner assistant's brain on the server, for channels without the app (Telegram).
// The SAME rules the owner's voice assistant uses work out the exact facts; the AI (when a key is
// set) only says them in a warm, natural way. Read-only: nothing here writes data.
import * as biz from '../src/lib/business.js';
import { answerOwner, detectLang } from '../src/lib/ownerAssistant.js';
import { taskAnswer } from '../src/lib/voiceTask.js';
import { purchaseAnswer } from '../src/lib/voicePurchase.js';
import { aiEnabled, askAi } from './ai.js';

/** Resolves the answer text for one owner question. Never throws. */
export async function answerOwnerText(question, state, { lang: appLang = 'hi', ip = 'telegram' } = {}) {
  const q = String(question ?? '').trim().slice(0, 400);
  if (!q) return '';
  const lang = detectLang(q, appLang);
  let facts = null;
  let intent = null;
  try {
    facts = taskAnswer(q, state, lang) ?? purchaseAnswer(q, state, lang);
    if (!facts) {
      const r = answerOwner(q, state, { lang: appLang, biz });
      intent = r.intent;
      facts = r.intent === 'unknown' ? null : r.text;
      if (['bye', 'hello', 'empty', 'help'].includes(r.intent)) return r.text;
      if (!facts && !aiEnabled()) return r.text;
    }
  } catch (e) {
    console.warn('[owner-brain] rules failed:', e.message);
  }
  if (aiEnabled()) {
    const ai = await askAi(q, state, lang, ip, facts);
    if (ai.ok) return ai.text;
  }
  return facts ?? (intent ? answerOwner(q, state, { lang: appLang, biz }).text : '');
}
