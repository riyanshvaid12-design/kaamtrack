import { IconMic } from './icons.jsx';

function StopIcon({ className }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <rect x="6" y="6" width="12" height="12" rx="2.5" />
    </svg>
  );
}

// Each state has its own colour AND its own motion, so it can be told apart without reading:
//   idle (teal, soft breathing) · listening (red, ripples + sound bars) · heard (teal, thinking dots)
//   speaking (saffron, sound wave) · confirm (green ring — say हाँ / नहीं)
const LOOK = {
  idle: { btn: 'bg-gradient-to-br from-mor-500 to-mor-700 shadow-mor-700/30', halo: 'bg-mor-100', ring: 'ring-mor-200/70' },
  listening: { btn: 'bg-gradient-to-br from-red-500 to-red-700 shadow-red-700/30', halo: 'bg-red-100', ring: 'ring-red-200' },
  heard: { btn: 'bg-gradient-to-br from-mor-600 to-mor-800 shadow-mor-800/30', halo: 'bg-mor-100', ring: 'ring-mor-200' },
  speaking: { btn: 'bg-gradient-to-br from-kesar-400 to-kesar-600 shadow-kesar-600/30', halo: 'bg-kesar-100', ring: 'ring-kesar-200' },
  confirm: { btn: 'bg-gradient-to-br from-emerald-500 to-emerald-700 shadow-emerald-700/30', halo: 'bg-emerald-100', ring: 'ring-emerald-200' },
};

const KEYFRAMES = `
@keyframes kt-bar { 0%,100% { transform: scaleY(.35) } 50% { transform: scaleY(1) } }
@keyframes kt-breathe { 0%,100% { transform: scale(1); opacity:.9 } 50% { transform: scale(1.06); opacity:1 } }
@keyframes kt-ripple { 0% { transform: scale(.8); opacity:.55 } 100% { transform: scale(1.5); opacity:0 } }
@keyframes kt-dot { 0%,80%,100% { opacity:.25; transform: translateY(0) } 40% { opacity:1; transform: translateY(-4px) } }
@media (prefers-reduced-motion: reduce) { .kt-anim { animation: none !important } }
`;

/** Five bars that bounce — "I can hear you" / "I am talking". */
function Bars({ className }) {
  return (
    <span className={`flex h-10 items-center gap-1.5 ${className}`} aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <span
          key={i}
          className="kt-anim block h-full w-1.5 origin-center rounded-full bg-current"
          style={{ animation: `kt-bar ${0.7 + (i % 3) * 0.15}s ease-in-out ${i * 0.1}s infinite` }}
        />
      ))}
    </span>
  );
}

function Dots() {
  return (
    <span className="flex items-center gap-2" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="kt-anim block size-3.5 rounded-full bg-white" style={{ animation: `kt-dot 1s ease-in-out ${i * 0.15}s infinite` }} />
      ))}
    </span>
  );
}

/**
 * The one big button. phase: idle | listening | heard | speaking | confirm.
 * Tap to start; tap again to stop. `size` = 'lg' (worker screen) or 'md'.
 */
export default function MicButton({ phase, onClick, disabled, label, size = 'lg' }) {
  const look = LOOK[phase] ?? LOOK.idle;
  const big = size === 'lg';
  const dock = size === 'dock'; // the thumb-zone mic at the bottom of a phone screen
  const btnSize = big ? 'size-40 sm:size-44' : dock ? 'size-28' : 'size-32';
  const haloSize = big ? 'size-56 sm:size-60' : dock ? 'size-36' : 'size-44';

  return (
    <div className={`relative grid place-items-center ${big ? 'h-64' : dock ? 'h-36' : 'h-48'}`}>
      <style>{KEYFRAMES}</style>
      <span className={`absolute ${haloSize} rounded-full transition-colors duration-300 ${look.halo}`} aria-hidden />
      {phase === 'listening' &&
        [0, 0.6].map((d) => (
          <span
            key={d}
            className={`kt-anim absolute ${btnSize} rounded-full bg-red-400/50`}
            style={{ animation: `kt-ripple 1.4s ease-out ${d}s infinite` }}
            aria-hidden
          />
        ))}
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`kt-anim relative grid ${btnSize} place-items-center rounded-full text-white shadow-2xl ${dock ? 'ring-4' : 'ring-8'} transition duration-300 focus:outline-none focus-visible:ring-mor-300 active:scale-95 disabled:cursor-not-allowed disabled:bg-none disabled:bg-slate-300 disabled:shadow-none ${look.btn} ${look.ring}`}
        style={phase === 'idle' && !disabled ? { animation: 'kt-breathe 2.8s ease-in-out infinite' } : undefined}
      >
        {phase === 'idle' || phase === 'confirm' ? (
          <IconMic className={big ? 'size-20' : dock ? 'size-12' : 'size-14'} />
        ) : phase === 'heard' ? (
          <Dots />
        ) : (
          <span className="flex flex-col items-center gap-2">
            <Bars className="text-white" />
            {phase === 'listening' && <StopIcon className="size-6 opacity-90" />}
          </span>
        )}
      </button>
    </div>
  );
}
