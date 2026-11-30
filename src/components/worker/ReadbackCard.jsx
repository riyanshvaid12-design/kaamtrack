import { useStore } from '../../lib/store.jsx';
import { IconCheck, IconX } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

/** The read-back: nothing is saved until the worker says (or taps) हाँ. */
export default function ReadbackCard({ pending, asking, onAnswer }) {
  const { t } = useStore();
  const duplicate = asking === 'duplicate';

  return (
    <div className="rounded-lg border-2 border-mor-200 bg-mor-50/70 p-4">
      <p className="text-lg font-semibold leading-snug text-slate-900">{duplicate ? t.duplicateQuestion : pending.readback}</p>
      {!duplicate && <p className="mt-1 text-sm font-medium text-mor-700">{t.confirmQuestion}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => onAnswer('yes')} className={`${ui.btnSuccess} h-12 text-base`}>
          <IconCheck className="size-5" /> {t.confirmYes}
        </button>
        <button type="button" onClick={() => onAnswer('no')} className={`${ui.btnSecondary} h-12 text-base`}>
          <IconX className="size-5" /> {t.confirmNo}
        </button>
      </div>
    </div>
  );
}
