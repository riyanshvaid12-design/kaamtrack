// Owner dashboard: today's summary in plain words (the same briefing the voice assistant speaks),
// with "Listen" (read aloud) and "Share" (WhatsApp / the phone's share sheet) so the owner, or
// whoever is at the unit, can send it on. Read-only: nothing is written anywhere.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import * as biz from '../../lib/business.js';
import { answerOwner, toSpeech } from '../../lib/ownerAssistant.js';
import { eveningSummary, summaryDue } from '../../lib/eveningSummary.js';
import { NotifyButton, SummaryTimeField } from './EveningSummary.jsx';
import { LOCALES, speak, stopAll } from '../../lib/voice.js';
import { Button } from '../ui/parts.jsx';
import { ui } from '../ui/tokens.js';

const COPY = {
  hi: {
    day: 'आज का सारांश',
    evening: 'आज शाम का सारांश',
    desc: 'आवाज़ से आई एंट्री से अपने-आप बना।',
    listen: 'सुनिए',
    stop: 'रोकें',
    share: 'WhatsApp पर भेजें',
    head: (name, date) => `${name} — ${date} का सारांश`,
  },
  en: {
    day: "Today's summary",
    evening: "This evening's summary",
    desc: 'Built automatically from the voice entries.',
    listen: 'Listen',
    stop: 'Stop',
    share: 'Share on WhatsApp',
    head: (name, date) => `${name} — summary for ${date}`,
  },
};

export function summaryText(state, lang) {
  return answerOwner(lang === 'hi' ? 'आज का स्टेटस' : "today's briefing", state, { lang, biz });
}

export default function DaySummary() {
  const { state } = useStore();
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const C = COPY[lang];
  const [speaking, setSpeakingState] = useState(false);
  const speakingRef = useRef(false);
  const setSpeaking = (v) => {
    speakingRef.current = v;
    setSpeakingState(v);
  };
  // After the owner's summary time (default 7 PM) the card shows the fuller evening summary.
  const evening = summaryDue(state.business);
  const answer = evening ? (() => {
    const s = eveningSummary(state, lang);
    return { text: s.lines.map((l) => l.text).join(' '), speech: toSpeech(s.speech, lang) };
  })() : summaryText(state, lang);

  // Leaving the dashboard mid-summary stops the voice (only if this card was the one speaking).
  useEffect(() => () => speakingRef.current && stopAll(), []);

  async function listen() {
    if (speaking) {
      stopAll();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    try {
      await speak(answer.speech, LOCALES[lang]);
    } finally {
      setSpeaking(false);
    }
  }

  function share() {
    const date = new Date().toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short' });
    const text = `${C.head(state.business?.name || 'KaamTrack', date)}\n\n${answer.text}`;
    if (navigator.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      navigator.share({ text }).catch(() => {});
      return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  }

  return (
    <section className={`${ui.card} mb-5 min-w-0`}>
      <header className={ui.cardHeader}>
        <div className="min-w-0">
          <h2 className={ui.cardTitle}>{evening ? C.evening : C.day}</h2>
          <p className="mt-0.5 text-xs text-slate-500">{C.desc}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <SummaryTimeField />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={listen}>{speaking ? C.stop : C.listen}</Button>
          <Button variant="primary" onClick={share}>
            {C.share}
          </Button>
          <NotifyButton lang={lang} quiet />
        </div>
      </header>
      <p className="px-4 py-3 text-[14px] leading-relaxed text-slate-700">{answer.text}</p>
    </section>
  );
}
