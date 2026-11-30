// Tiny sound + vibration cues so a worker knows, without reading, what the app is doing:
//   listen → short rising "ding" (start talking now)
//   saved  → two bright notes + a buzz
//   doubt  → one low note (please check)
// Uses Web Audio (no files). Does nothing outside the browser or if audio is blocked.
let ctx = null;

function tone(freq, start, dur, gain = 0.12) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0, ctx.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, ctx.currentTime + start + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + dur + 0.05);
}

const PATTERNS = {
  listen: { notes: [[660, 0, 0.12], [880, 0.09, 0.16]], buzz: 30 },
  saved: { notes: [[784, 0, 0.14], [1047, 0.12, 0.22]], buzz: [40, 60, 40] },
  doubt: { notes: [[330, 0, 0.25]], buzz: 120 },
};

export function cue(kind) {
  if (typeof window === 'undefined') return;
  const p = PATTERNS[kind];
  if (!p) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      ctx ??= new AC();
      if (ctx.state === 'suspended') ctx.resume();
      p.notes.forEach(([f, s, d]) => tone(f, s, d));
    }
  } catch {
    /* audio blocked — the screen still shows the state */
  }
  try {
    navigator.vibrate?.(p.buzz);
  } catch {
    /* no vibration */
  }
}
