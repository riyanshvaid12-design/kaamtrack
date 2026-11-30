import { useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { effectiveEvents, workableProducts } from '../../lib/validate.js';
import { flowSheet, formatTime, inPreset, sum } from '../../lib/sheets.js';
import DataTable from '../ui/DataTable.jsx';
import { IconLock } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

// Both sheets use the SAME DataTable as the owner side and read the SAME shared ledger.
// No inputs anywhere: rows change only through confirmed voice/keypad entries.

function ReadOnlyBadge() {
  const { t } = useStore();
  return (
    <span className={`${ui.pill} bg-slate-100 text-slate-600`} title={t.sheetNote}>
      <IconLock className="size-3" /> {t.readOnly}
    </span>
  );
}

/**
 * Live stage board for one design — built by the SAME flowSheet() as the owner's per-stage and
 * stock sheets, from the same shared ledger, so the numbers are identical by construction.
 */
export function StageBoard({ productId }) {
  const { state, t } = useStore();
  const { lang } = state;
  const products = workableProducts(state.products);
  const [chosen, setChosen] = useState(null);
  const product = products.find((p) => p.id === (chosen ?? productId)) ?? products[0];
  if (!product) return null;
  const { reconciliation, ...sheet } = flowSheet(state, t, [product]);
  const rec = reconciliation[0];

  return (
    <DataTable
      title={t.stageBoard}
      description={t.syncNote}
      {...sheet}
      searchable={false}
      badge={<ReadOnlyBadge />}
      maxHeight=""
      footerNote={
        <span className={rec.ok ? 'text-emerald-700' : 'font-semibold text-red-700'}>
          {t.reconcile({ ...rec, product: product.code ? t.designCode(product.code) : localName(product, lang) })}
        </span>
      }
      toolbarExtra={
        products.length > 1 && (
          <select
            value={product.id}
            onChange={(e) => setChosen(e.target.value)}
            aria-label={t.product}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-[13px]"
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code ? `${t.designCode(p.code)} · ` : ''}
                {localName(p, lang)}
              </option>
            ))}
          </select>
        )
      }
    />
  );
}

/** This worker's ledger entries today (cancelled ones shown muted). */
export function TodayGrid({ workerId }) {
  const { state, t } = useStore();
  const { ledger, lang } = state;
  const live = new Set(effectiveEvents(ledger).map((e) => e.id));
  const mine = workerId == null ? [] : inPreset(ledger, 'today').filter((e) => e.workerId === workerId);
  const c = t.col;

  const rows = mine
    .slice()
    .reverse()
    .map((e) => ({
      id: e.id,
      time: formatTime(e.ts),
      type: live.has(e.id) || e.type === 'reversal' ? t.types[e.type] : `${t.types[e.type]} (${t.reversedTag})`,
      design: e.productCode ? t.designCode(e.productCode) : localName(e.productName, lang),
      stage: localName(e.stageName, lang),
      good: e.type === 'work' ? e.good : '',
      rejected: e.type === 'work' && e.rejected ? e.rejected : '',
      received: e.type === 'receive' ? e.received : '',
      reason: e.reason || (e.type === 'receive' && e.shortfall ? `−${e.shortfall}` : ''),
      _flag: e.type === 'reversal' || !live.has(e.id) ? 'muted' : e.type === 'receive' && e.shortfall ? 'warn' : undefined,
    }));

  return (
    <DataTable
      title={t.myToday}
      columns={[
        { key: 'time', label: c.time, type: 'text', width: 'w-16' },
        { key: 'type', label: c.type, type: 'text' },
        { key: 'design', label: c.design, type: 'text' },
        { key: 'stage', label: c.stage, type: 'text' },
        { key: 'good', label: c.good, type: 'int' },
        { key: 'rejected', label: c.rejected, type: 'int' },
        { key: 'received', label: c.received, type: 'int' },
        { key: 'reason', label: c.reason, type: 'text' },
      ]}
      rows={rows}
      total={(rs) => ({
        time: c.total,
        good: sum(rs.filter((r) => r._flag !== 'muted'), 'good'),
        received: sum(rs.filter((r) => r._flag !== 'muted'), 'received'),
      })}
      searchable={false}
      badge={<ReadOnlyBadge />}
      emptyText={workerId == null ? t.pickWorkerFirst : t.noneToday}
      maxHeight="max-h-96"
    />
  );
}
