// Text-to-speech for the scripted demo: two different voices (the app vs. the person speaking),
// pause/resume, and a safe fallback (just wait) when the browser has no voice for the language.
const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;

let voices = [];
const load = () => {
  voices = synth?.getVoices?.() ?? [];
};
if (synth) {
  load();
  synth.addEventListener?.('voiceschanged', load);
}

function voicesFor(locale) {
  const base = locale.split('-')[0];
  const list = voices.filter((v) => v.lang?.replace('_', '-').toLowerCase().startsWith(base));
  // Prefer the exact locale (hi-IN / en-IN), then Google voices (they sound best in Chrome).
  return list.sort((a, b) => (b.lang === locale) - (a.lang === locale) || /google/i.test(b.name) - /google/i.test(a.name));
}

/** Estimated speaking time, used for the live "typing" and when no voice is available. */
export const estimateMs = (text, rate = 1) => Math.max(1200, (String(text).length * 62) / rate);

/**
 * Speak `text`. who: 'app' | 'person'. Resolves when done. `isCancelled()` is polled so a skip
 * stops the voice immediately.
 */
export function speakLine(text, { locale = 'hi-IN', who = 'app', rate = 1, muted = false, isCancelled = () => false, isPaused = () => false } = {}) {
  const fallback = () => waitMs(estimateMs(text, rate), { isCancelled, isPaused });
  if (!synth || muted || !text) return fallback();
  const list = voicesFor(locale);
  if (!list.length && locale.startsWith('hi')) return fallback(); // an English voice reading Hindi sounds wrong
  return new Promise((resolve) => {
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = locale;
    const voice = who === 'person' ? (list[1] ?? list[0]) : list[0];
    if (voice) u.voice = voice;
    u.rate = (who === 'person' ? 1.02 : 0.98) * rate;
    u.pitch = who === 'person' && list.length < 2 ? 1.25 : 1;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(poll);
      clearTimeout(guard);
      resolve();
    };
    u.onend = finish;
    u.onerror = finish;
    let wasPaused = false;
    const poll = setInterval(() => {
      if (isCancelled()) {
        synth.cancel();
        finish();
      } else if (isPaused() && !wasPaused) {
        wasPaused = true;
        synth.pause();
      } else if (!isPaused() && wasPaused) {
        wasPaused = false;
        synth.resume();
      }
    }, 100);
    // Chrome sometimes never fires onend; never hang the demo.
    const guard = setTimeout(finish, estimateMs(text, rate) * 2.2 + 4000);
    synth.speak(u);
  });
}

/** Wait that respects pause and skip. */
export function waitMs(ms, { isCancelled = () => false, isPaused = () => false } = {}) {
  return new Promise((resolve) => {
    let left = ms;
    let last = Date.now();
    const tick = setInterval(() => {
      const now = Date.now();
      if (!isPaused()) left -= now - last;
      last = now;
      if (left <= 0 || isCancelled()) {
        clearInterval(tick);
        resolve();
      }
    }, 50);
  });
}

export const stopSpeech = () => synth?.cancel();
export const hasHindiVoice = () => voicesFor('hi-IN').length > 0;
