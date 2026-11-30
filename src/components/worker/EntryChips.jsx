import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { ui } from '../ui/tokens.js';
import { stockStrings } from '../../lib/i18nStock.js';

function Chip({ label, value, active, wide }) {
  const filled = value != null && value !== '';
  return (
    <div
      className={`flex min-w-0 flex-col rounded-md border px-3 py-1.5 transition ${wide ? 'col-span-2' : ''} ${
        active ? ui.tone.active : filled ? 'border-slate-200 bg-white' : 'border-dashed border-slate-200 bg-slate-50'
      }`}
    >
      <span className={ui.label}>{label}</span>
      <span className={`truncate text-lg font-semibold ${filled ? 'text-slate-900' : 'text-slate-300'}`}>{filled ? value : '—'}</span>
    </div>
  );
}

/** What has been understood so far: design · stage · good · rejects (+reason), or received. */
export default function EntryChips({ draft, asking }) {
  const { state, t } = useStore();
  const asked = (f) => Array.isArray(asking) && asking.includes(f); // highlight what the follow-up asks for
  const { products, lang } = state;
  const product = products.find((p) => p.id === draft.productId);
  const stage = product?.stages.find((s) => s.id === draft.stageId);
  // The chip label already says "design", so show just the code (or the name if there is none).
  const design = product ? product.code || localName(product, lang) : null;

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
      <Chip label={t.product} value={design} active={asked('product')} />
      {draft.intent === 'sale' ? (
        <>
          <Chip label={stockStrings(lang).soldChip} value={draft.sold} active={asked('sold')} />
          <Chip label={stockStrings(lang).partyChip} value={draft.party} wide />
        </>
      ) : (
      <Chip label={t.stage} value={stage ? localName(stage, lang) : null} active={asked('stage')} />
      )}
      {draft.intent === 'sale' ? null : draft.intent === 'receive' ? (
        <Chip label={t.received} value={draft.received} active={asked('received')} wide />
      ) : (
        <>
          <Chip label={t.good} value={draft.good} active={asked('good')} />
          <Chip
            label={t.rejected}
            value={draft.rejected ? `${draft.rejected}${draft.reason ? ` · ${draft.reason}` : ''}` : null}
            active={asked('reason')}
          />
        </>
      )}
    </div>
  );
}
