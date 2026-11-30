import { useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { workableProducts } from '../../lib/validate.js';
import { REJECT_REASONS } from '../../data/products.js';
import { IconBackspace } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];

/**
 * The guaranteed path when the mic can't be used: tap design + stage, type counts on big keys.
 * Produces the same draft as speech and goes through the same validation and read-back.
 */
export default function Keypad({ onSubmit, disabled }) {
  const { state, t } = useStore();
  const { lang } = state;
  const products = workableProducts(state.products);
  const [kind, setKind] = useState('work');
  const [productId, setProductId] = useState(products.length === 1 ? products[0].id : null);
  const [stageId, setStageId] = useState(null);
  const [values, setValues] = useState({ good: '', rejected: '', received: '' });
  const [field, setField] = useState('good');
  const [reason, setReason] = useState('');

  const product = products.find((p) => p.id === productId);
  const stages = (product?.stages ?? []).filter((_, i) => kind === 'work' || i > 0); // nothing is handed to stage 1
  const fields = kind === 'work' ? ['good', 'rejected'] : ['received'];
  const activeField = fields.includes(field) ? field : fields[0];
  const num = (v) => (v === '' ? null : Number(v));

  const press = (k) =>
    setValues((v) => {
      const cur = v[activeField];
      const next = k === 'clear' ? '' : k === 'back' ? cur.slice(0, -1) : (cur + k).replace(/^0+(?=\d)/, '').slice(0, 5);
      return { ...v, [activeField]: next };
    });

  const switchKind = (k) => {
    setKind(k);
    setField(k === 'work' ? 'good' : 'received');
    if (k === 'receive' && product?.stages[0]?.id === stageId) setStageId(null);
  };

  const rejectedCount = num(values.rejected) ?? 0;
  const ready =
    productId &&
    stageId &&
    (kind === 'work' ? num(values.good) != null && (!rejectedCount || reason) : num(values.received) > 0);

  const submit = () =>
    onSubmit({
      intent: kind,
      productId,
      stageId,
      good: kind === 'work' ? num(values.good) : null,
      rejected: kind === 'work' ? rejectedCount : null,
      reason: kind === 'work' && rejectedCount ? reason : null,
      received: kind === 'receive' ? num(values.received) : null,
      rawLabel: `[${t.modeKeypad}]`,
    });

  const label = { good: t.good, rejected: t.rejected, received: t.received };

  return (
    <fieldset disabled={disabled} className="space-y-4 disabled:opacity-50">
      <div className={`${ui.segmented} grid-cols-2`}>
        {['work', 'receive'].map((k) => (
          <button key={k} type="button" onClick={() => switchKind(k)} className={`${ui.segment(kind === k)} h-10 text-base`}>
            {k === 'work' ? t.kindWork : t.kindReceive}
          </button>
        ))}
      </div>

      {products.length > 1 && (
        <div>
          <p className={`${ui.label} mb-1.5`}>{t.pickProduct}</p>
          <div className="grid grid-cols-2 gap-2">
            {products.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setProductId(p.id);
                  setStageId(null);
                }}
                className={`${ui.choice(p.id === productId)} text-sm`}
              >
                {p.code ? `${t.designCode(p.code)} · ` : ''}
                {localName(p, lang)}
              </button>
            ))}
          </div>
        </div>
      )}

      {product && (
        <div>
          <p className={`${ui.label} mb-1.5`}>{t.pickStage}</p>
          <div className="grid grid-cols-3 gap-2">
            {stages.map((s) => (
              <button key={s.id} type="button" onClick={() => setStageId(s.id)} className={`${ui.choice(s.id === stageId)} text-sm`}>
                {localName(s, lang)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Count fields — tap one, then type on the keypad */}
      <div className={`grid gap-2 ${fields.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {fields.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setField(f)}
            className={`rounded-md border-2 px-3 py-1.5 text-left transition ${
              activeField === f ? 'border-mor-500 bg-mor-50' : 'border-slate-200 bg-white'
            }`}
          >
            <span className={`${ui.label} block`}>{label[f]}</span>
            <span className="block text-3xl font-semibold tabular-nums text-slate-900">{values[f] || '0'}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {KEYS.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => press(k)}
            aria-label={k === 'back' ? 'backspace' : k === 'clear' ? t.keypadClear : k}
            className={`flex h-12 items-center justify-center rounded-md text-2xl font-semibold tabular-nums transition active:scale-95 ${
              k === 'clear' || k === 'back'
                ? 'bg-slate-100 text-sm text-slate-600 hover:bg-slate-200'
                : 'border border-slate-200 bg-white shadow-xs hover:bg-slate-50'
            }`}
          >
            {k === 'back' ? <IconBackspace className="size-5" /> : k === 'clear' ? t.keypadClear : k}
          </button>
        ))}
      </div>

      {kind === 'work' && rejectedCount > 0 && (
        <div>
          <p className={`${ui.label} mb-1.5`}>{t.reasonChips}</p>
          <div className="flex flex-wrap gap-2">
            {REJECT_REASONS.map((r) => (
              <button key={r.hi} type="button" onClick={() => setReason(r[lang])} className={`${ui.choice(reason === r[lang])} text-sm`}>
                {r[lang]}
              </button>
            ))}
          </div>
        </div>
      )}

      <button type="button" onClick={submit} disabled={!ready} className={`${ui.btnPrimary} h-12 w-full text-base`}>
        {t.checkEntry}
      </button>
    </fieldset>
  );
}
