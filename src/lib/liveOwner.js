// The owner's Gemini Live assistant. Gemini hears the owner, decides what they want and passes ONE
// clear sentence to owner_do, which runs the app's own owner flows (questions, orders, sales,
// tasks, approvals, purchases, new designs, stock counts) with all their checks and yes/no
// confirmations. Gemini only words the answer: every number comes from the app's reply.
import { localName } from './i18n.js';

export const OWNER_TOOLS = [
  {
    name: 'owner_do',
    description:
      'Ask or do anything in the factory app. Questions: production today/this week, stock, pending orders, late orders, sales, cash, workers, wages, rejects, tasks, raw material, suppliers. Actions: new customer order, a sale, a task for a worker, approve a new worker, a raw-material purchase, a new design with stages, a stock/cash count. Pass ONE clear sentence in Hindi (or English) with every detail the owner said. The reply is what the app says: it may answer, ask for a missing detail, or ask for a yes/no confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sentence: { type: 'STRING', description: 'e.g. "शर्मा जी का नया ऑर्डर डिज़ाइन 7 के 500 पीस 20 तारीख तक", "आज कितना प्रोडक्शन हुआ", "हाँ"' },
      },
      required: ['sentence'],
    },
  },
];

export function ownerSystem({ state, lang = 'hi' }) {
  const designs = (state?.products ?? [])
    .filter((p) => !p.archived)
    .map((p) => `design ${p.code ?? p.id}: ${p.name?.hi ?? ''} / ${p.name?.en ?? ''}`)
    .join('; ');
  const workers = (state?.workers ?? [])
    .slice(0, 60)
    .map((w) => `${localName(w, 'hi')} (#${w.id})`)
    .join(', ');
  return [
    `You are the voice assistant of the owner${state?.business?.owner ? ` (${state.business.owner})` : ''} of a small Indian textile factory (KaamTrack).`,
    lang === 'en' ? 'Speak simple, warm English.' : 'Speak simple, warm, everyday Hindi (answer in English only if the owner speaks English).',
    'Keep answers short: one to three sentences, like a helpful manager.',
    'For EVERYTHING about the factory call owner_do with one clear sentence. Never make up a number, name or status: say only what owner_do replied. If the reply asks something (a detail, or yes/no), ask the owner that, then call owner_do again with their answer (e.g. "हाँ", "नहीं", "20 तारीख").',
    'Understand loose speech and speech mistakes across the whole conversation: put together customer, design, quantity and date said in different sentences before calling owner_do.',
    'When the owner says bye / बस / धन्यवाद, call owner_do with "बस" and say goodbye.',
    `DESIGNS: ${designs}`,
    `WORKERS: ${workers}`,
  ].join('\n');
}
