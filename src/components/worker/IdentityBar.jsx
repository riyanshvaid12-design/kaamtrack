import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { ui } from '../ui/tokens.js';

/** "Who is speaking": greeting once identified, otherwise a short pick-list. */
export default function IdentityBar({ identity, onPick, onChange }) {
  const { state, t } = useStore();
  const { workers, lang } = state;
  const me = workers.find((w) => w.id === identity);

  if (me) {
    const name = localName(me, lang);
    return (
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-mor-500 to-mor-700 text-lg font-bold text-white">
          {(name || '?').slice(0, 1)}
        </span>
        <p className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight">{t.greeting(name, me.id)}</p>
        <button type="button" onClick={onChange} className={`${ui.btnSecondary} h-9 px-3 text-sm`}>
          {t.changeWorker}
        </button>
      </div>
    );
  }

  return (
    <div>
      <p className={ui.muted}>{t.whoAreYouHint}</p>
      <div className="mt-2.5 grid grid-cols-3 gap-2">
        {workers.map((w) => (
          <button
            key={w.id}
            type="button"
            onClick={() => onPick(w.id)}
            className="flex flex-col items-center rounded-md border border-slate-200 bg-white px-2 py-2 transition hover:border-mor-300 hover:bg-mor-50 active:scale-[0.98]"
          >
            <span className="w-full truncate text-center text-base font-semibold">{localName(w, lang) || `#${w.id}`}</span>
            <span className="text-xs tabular-nums text-slate-400">#{w.id}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
