// Extra spoken phrases for the worker's voice dialog (kept apart from i18n.js so the
// dialog can grow without touching the shared UI copy).
export const VOICE = {
  hi: {
    // Said before a follow-up question, so the worker hears what was already understood.
    ack: (parts) => `ठीक है, ${parts.join(', ')}।`,
    pieces: (n) => `${n} पीस`,
    receivedPieces: (n) => `${n} पीस मिले`,
    rejectedPieces: (n) => `${n} ख़राब`,
    zeroCount: 'शून्य पीस की एंट्री नहीं हो सकती।',
    notYourStage: 'यह आपका काम नहीं है।',
    stageNotOnDesign: (design, stage) => `${design} में ${stage} का काम नहीं होता।`,
    // Doubtful (not wrong) entries: said before the read-back; the owner gets a flag if confirmed.
    doubtCount: (n, usual) => `ध्यान दीजिए, ${n} पीस आपके रोज़ (लगभग ${usual}) से बहुत ज़्यादा हैं।`,
    doubtRejects: (r) => `ध्यान दीजिए, ${r} ख़राब पीस काफ़ी ज़्यादा हैं।`,
    flaggedSaved: 'मालिक को जाँच के लिए दिखा दिया है।',
    todaySoFar: (n) => `आज कुल ${n} पीस।`,
    undoReason: 'ग़लत एंट्री',
    autoSave: 'लिख रहा हूँ।',
  },
  en: {
    ack: (parts) => `Got it, ${parts.join(', ')}.`,
    pieces: (n) => `${n} pieces`,
    receivedPieces: (n) => `${n} received`,
    rejectedPieces: (n) => `${n} rejected`,
    zeroCount: "Zero pieces can't be entered.",
    notYourStage: "That isn't your work.",
    stageNotOnDesign: (design, stage) => `${design} has no ${stage} step.`,
    doubtCount: (n, usual) => `Please check: ${n} pieces is much more than your usual (about ${usual}).`,
    doubtRejects: (r) => `Please check: ${r} rejected pieces is quite a lot.`,
    flaggedSaved: 'The owner will take a look.',
    todaySoFar: (n) => `${n} pieces today.`,
    undoReason: 'Wrong entry',
    autoSave: 'Saving it.',
  },
};
