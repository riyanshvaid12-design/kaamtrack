import { useMemo, useState } from 'react';
import { useStore } from '../lib/store.jsx';
import { useReportSession } from '../lib/reportSession.js';
import { supported, useVoiceDiag } from '../lib/voice.js';
import { formatTime } from '../lib/sheets.js';
import { todayTally } from '../lib/workerStats.js';
import { workerUi } from '../lib/i18nWorker.js';
import MicButton from '../components/MicButton.jsx';
import AiVoiceBadge from '../components/AiVoiceBadge.jsx';
import { useAiVoice } from '../lib/cloudVoice.js';
import EntryChips from '../components/worker/EntryChips.jsx';
import Keypad from '../components/worker/Keypad.jsx';
import { StageBoard } from '../components/worker/WorkerSheets.jsx';
import {
  AutoSaveBar,
  ConfirmCard,
  Conversation,
  MyEntries,
  SavedCard,
  WorkerHello,
  WorkerPicker,
  YesNoButtons,
} from '../components/worker/WorkerPanels.jsx';
import { IconAlert, IconKeypad, IconMic } from '../components/icons.jsx';
import WorkerJoin from '../components/worker/WorkerJoin.jsx';
import WorkerPurchase from '../components/worker/WorkerPurchase.jsx';
import { canPurchase } from '../lib/workerJoin.js';
import { MyTasks, TaskAssign } from '../components/worker/WorkerTasks.jsx';
import { canAssignTasks } from '../lib/voiceTask.js';
import { DEMO } from '../demo/mode.js';
import { ui } from '../components/ui/tokens.js';

const STATE_TEXT = {
  idle: 'text-mor-800',
  listening: 'text-red-700',
  heard: 'text-mor-700',
  speaking: 'text-kesar-700',
  confirm: 'text-emerald-700',
};

/** Tiny mic status line, so recognition problems are never silent (tap the card to see it). */
function VoiceDiagLine() {
  const { t } = useStore();
  const d = useVoiceDiag();
  return (
    <details className="mt-3 w-full text-center">
      <summary className="cursor-pointer list-none text-[11px] text-slate-400">ⓘ {t.diag.label}</summary>
      <p className="mt-1 truncate font-mono text-[11px] text-slate-400" aria-live="polite">
        {d.state} · {d.lastEvent} · {t.diag.lastError}: {d.lastError ? `${d.lastError} @ ${formatTime(d.lastErrorAt)}` : t.diag.none}
        {d.restarts ? ` · ${t.diag.restarts}: ${d.restarts}` : ''}
      </p>
    </details>
  );
}

export default function ReportScreen() {
  const aiVoice = useAiVoice(); // Groq Whisper on the server writes down what the worker says
  const { t, state } = useStore();
  const w = workerUi(state.lang);
  const s = useReportSession();
  const [mode, setMode] = useState(supported ? 'voice' : 'keypad');
  const [typed, setTyped] = useState('');

  const voiceOpts = { voice: mode === 'voice' };
  const confirming = (s.asking === 'confirm' || s.asking === 'duplicate') && s.pending;
  const micState = confirming && s.phase === 'idle' ? 'confirm' : s.phase;
  const tally = useMemo(
    () => (s.identity == null ? { good: 0, rejected: 0, received: 0, earned: 0, entries: [] } : todayTally(state.ledger, state.products, s.identity)),
    [state.ledger, state.products, s.identity],
  );
  const hasDraft = s.draft.raw.length > 0 && !confirming && s.outcome !== 'saved';
  const refused = s.outcome === 'rejected' || (s.message?.tone === 'error' && !Array.isArray(s.asking) && s.phase === 'idle');
  const headline = s.identity == null && micState === 'idle' ? w.orSayName : w.state[micState];
  const voice = mode === 'voice';
  const me = s.identity == null ? null : state.workers.find((x) => x.id === s.identity);

  return (
    <div className={`mx-auto max-w-6xl space-y-3 sm:space-y-4 ${voice ? 'pb-64 lg:pb-0' : ''}`}>
      {s.identity == null ? (
        // First time on this phone: the factory join code + sign-up (the demo keeps the old name list).
        DEMO ? <WorkerPicker onPick={(id) => s.pickWorker(id, voiceOpts)} /> : <WorkerJoin onJoined={(id) => s.pickWorker(id, voiceOpts)} />
      ) : (
        <WorkerHello workerId={s.identity} tally={tally} onLogout={s.changeWorker} />
      )}
      {me && <MyTasks worker={me} idle={s.phase === 'idle' && !confirming} />}
      {me && canAssignTasks(me) && <TaskAssign worker={me} />}
      {me && canPurchase(me) && <WorkerPurchase worker={me} />}
      {s.identity == null && !DEMO ? null : (

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
        {/* ================= the voice card ================= */}
        <section className={`${ui.card} overflow-hidden lg:sticky lg:top-20`}>
          {mode === 'voice' ? (
            <div className="flex flex-col items-center px-4 pb-4 pt-2 text-center">
              {!supported && <p className={`mt-2 w-full rounded-md border p-3 text-sm ${ui.tone.warn}`}>{t.micErrors.unsupported}</p>}

              {/* Desktop: the big mic sits here. Phones: it lives in the thumb dock at the bottom. */}
              <div className="hidden flex-col items-center lg:flex">
                <MicButton
                  phase={micState}
                  onClick={s.toggleMic}
                  disabled={!supported}
                  label={s.phase === 'idle' ? t.tapToSpeak : t.tapToStop}
                />
                <p className={`-mt-2 text-2xl font-bold tracking-tight ${STATE_TEXT[micState]}`} aria-live="polite">
                  {headline}
                </p>
                {aiVoice && <AiVoiceBadge className="mt-1" />}
                {s.phase === 'listening' && (
                  <button type="button" onClick={s.finishSpeaking} className={`${ui.btnPrimary} mt-3 h-12 px-8 text-lg`}>
                    ✓ {t.doneSpeaking}
                  </button>
                )}
                {s.autoUntil && (
                  <div className="mt-4 w-full">
                    <AutoSaveBar until={s.autoUntil} total={s.autoSaveMs} onCancel={() => s.answer('no', voiceOpts)} onSaveNow={() => s.answer('yes', voiceOpts)} />
                  </div>
                )}
              </div>

              {/* what was said, as a little chat */}
              <div className="mt-4 w-full">
                <Conversation turns={s.turns} live={s.phase === 'listening' ? s.transcript || '…' : null} />
              </div>

              {!s.turns?.length && s.phase === 'idle' && (
                <div className="mt-2 w-full rounded-xl bg-slate-50 p-3 text-left">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{w.sayLike}</p>
                  <ul className="mt-1 space-y-1">
                    {w.examples.map((ex) => (
                      <li key={ex} className="flex items-center gap-2 text-base text-slate-800">
                        <IconMic className="size-4 shrink-0 text-mor-500" /> {ex}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Typed fallback only when there is no speech recognition at all */}
              {!supported && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (typed.trim()) s.handleTyped(typed);
                    setTyped('');
                  }}
                  className="mt-3 flex w-full gap-2"
                >
                  <input
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    placeholder={t.speakEntry}
                    className="h-12 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-base"
                  />
                  <button type="submit" className={`${ui.btnPrimary} h-12 px-5`}>
                    →
                  </button>
                </form>
              )}
            </div>
          ) : (
            <div className="p-4">
              {s.identity == null && <p className={`mb-3 rounded-md border p-3 text-sm ${ui.tone.warn}`}>{t.pickWorkerFirst}</p>}
              <Keypad key={state.ledger.length} onSubmit={s.submitDraft} disabled={s.identity == null} />
            </div>
          )}

          {/* understood so far · confirm · saved · refused */}
          {(hasDraft || confirming || s.outcome === 'saved' || refused) && (
            <div className="space-y-3 border-t border-slate-200 bg-slate-50/60 p-4">
              {hasDraft && (
                <div>
                  <p className={`${ui.label} mb-1.5`}>{w.understood}</p>
                  <EntryChips draft={s.draft} asking={s.asking} />
                </div>
              )}
              {confirming ? (
                <ConfirmCard pending={s.pending} asking={s.asking} onAnswer={(a) => s.answer(a, voiceOpts)} dockButtons={voice} />
              ) : s.outcome === 'saved' ? (
                <SavedCard message={s.message?.text} last={tally.entries[0]} onNew={s.newEntry} />
              ) : refused && s.message ? (
                <div className="space-y-2">
                  <p className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-base font-semibold ${ui.tone.error}`} role="alert">
                    <IconAlert className="mt-0.5 size-5 shrink-0 text-red-500" />
                    <span>{s.message.text}</span>
                  </p>
                  <button type="button" onClick={s.newEntry} className={`${ui.btnSecondary} h-11 w-full text-base`}>
                    ↺ {w.newEntry}
                  </button>
                </div>
              ) : null}
            </div>
          )}

          <div className="border-t border-slate-200 px-4 py-2.5 text-center">
            <button
              type="button"
              onClick={() => setMode(mode === 'voice' ? 'keypad' : 'voice')}
              className="inline-flex items-center gap-2 text-sm font-semibold text-mor-700 hover:text-mor-900"
            >
              {mode === 'voice' ? <IconKeypad className="size-4" /> : <IconMic className="size-4" />}
              {mode === 'voice' ? w.useKeypad : w.useVoice}
            </button>
            {mode === 'voice' && <VoiceDiagLine />}
          </div>
        </section>

        {/* ================= today + the shared stage board ================= */}
        <div className="min-w-0 space-y-4">
          {s.identity != null && (
            <MyEntries tally={tally} busy={s.phase !== 'idle' || Boolean(confirming)} onUndo={() => s.undoLast(voiceOpts)} />
          )}
          <details className={`${ui.card} group`} open={s.identity == null}>
            <summary className="cursor-pointer list-none px-4 py-3 text-base font-semibold text-slate-800 marker:hidden">
              <span className="mr-2 inline-block transition group-open:rotate-90">›</span>
              {w.stageBoard}
            </summary>
            <div className="border-t border-slate-200">
              <StageBoard productId={s.draft.productId} />
            </div>
          </details>
        </div>
      </div>

      )}

      {/* ============ phones: the thumb-zone dock — one tap, speak, done ============ */}
      {voice && (s.identity != null || DEMO) && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 pt-2 shadow-[0_-8px_30px_-12px_rgba(15,23,42,0.25)] backdrop-blur lg:hidden" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          {s.autoUntil ? (
            <div className="py-2">
              <AutoSaveBar until={s.autoUntil} total={s.autoSaveMs} onCancel={() => s.answer('no', voiceOpts)} onSaveNow={() => s.answer('yes', voiceOpts)} />
            </div>
          ) : confirming && s.phase === 'idle' ? (
            <div className="py-2">
              <p className="mb-2 text-center text-lg font-bold text-emerald-800">{w.state.confirm}</p>
              <YesNoButtons onAnswer={(a) => s.answer(a, voiceOpts)} />
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <p className={`text-center text-xl font-bold leading-tight tracking-tight ${STATE_TEXT[micState]}`} aria-live="polite">
                {headline}
              </p>
              {aiVoice && <AiVoiceBadge className="mt-1" />}
              <div className="relative flex w-full items-center justify-center">
                <MicButton
                  size="dock"
                  phase={micState}
                  onClick={s.toggleMic}
                  disabled={!supported}
                  label={s.phase === 'idle' ? t.tapToSpeak : t.tapToStop}
                />
                {s.phase === 'listening' && (
                  <button
                    type="button"
                    onClick={s.finishSpeaking}
                    className="absolute right-0 top-1/2 h-12 -translate-y-1/2 rounded-xl bg-neel-700 px-4 text-base font-bold text-white shadow-md active:scale-95"
                  >
                    ✓ {t.doneSpeaking}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
