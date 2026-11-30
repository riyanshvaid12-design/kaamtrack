import { PurchasesToCheck } from '../../components/owner/NewWorkers.jsx';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { enteredColumns, rowAmount, sum, todayInput } from '../../lib/sheets.js';
import { priceOf } from '../../lib/business.js';
import { sizeList, sizePrice } from '../../lib/sizes.js';
import { stockStrings } from '../../lib/i18nStock.js';
import DataTable from '../../components/ui/DataTable.jsx';
import { PageHeader } from '../../components/ui/parts.jsx';
import { VoiceSalesTable } from '../../components/owner/StockPanels.jsx';
import { PurchaseTools } from './StockPages.jsx';

/** Sales or Purchases: a simple sheet the owner types into. */
export default function EnteredSheetPage({ kind }) {
  const { state, t, addRow, updateRow, removeRow } = useStore();
  const key = kind === 'sales' ? 'sales' : 'purchases';
  const S = stockStrings(state.lang);
  const productOptions = state.products.map((p) => ({ value: p.id, label: localName(p, state.lang) || t.untitled }));
  // Designs with sizes: the sales sheet gets a size column ("Kurta · L"), priced per size.
  const sizeOptions = state.products.flatMap((p) => sizeList(p).map((z) => ({ value: z.id, label: `${localName(p, state.lang) || t.untitled} · ${z.label}` })));
  const base = enteredColumns(t, kind, productOptions, state.lang);
  const at = base.findIndex((c) => c.key === 'productId');
  const columns =
    kind === 'sales' && sizeOptions.length && at >= 0
      ? [...base.slice(0, at + 1), { key: 'sizeId', label: S.sizeCol, type: 'text', input: 'select', options: [{ value: '', label: '—' }, ...sizeOptions], width: 'min-w-36' }, ...base.slice(at + 1)]
      : base;
  const priceFor = (productId, sizeId) => {
    const p = state.products.find((x) => x.id === productId);
    return sizeId ? sizePrice(p, sizeId) : priceOf(p);
  };
  // A sales row with no rate typed is valued at the design's catalogue price.
  const amountOf = (r) =>
    kind === 'sales' && (r.rate === '' || r.rate == null) ? (Number(r.qty) || 0) * priceFor(r.productId, r.sizeId) : rowAmount(r);

  const onChange = (id, k, v) => {
    const row = state[key].find((r) => r.id === id);
    if (kind === 'sales' && k === 'productId' && (row?.rate === '' || row?.rate == null) && priceFor(v)) {
      updateRow(key, id, { productId: v, rate: priceFor(v), sizeId: '' });
    } else if (kind === 'sales' && k === 'sizeId' && v) {
      // Picking "Kurta · L" also sets the design; the rate follows the size unless one was typed.
      const p = state.products.find((x) => sizeList(x).some((z) => z.id === v));
      const typed = row?.rate !== '' && row?.rate != null && Number(row.rate) !== priceFor(row.productId, row.sizeId);
      updateRow(key, id, { sizeId: v, ...(p ? { productId: p.id } : {}), ...(typed ? {} : { rate: priceFor(p?.id ?? row?.productId, v) }) });
    } else updateRow(key, id, { [k]: v });
  };

  return (
    <>
      <PageHeader title={t.nav[key]} description={t.pageDesc[key]} />
      {kind === 'sales' && (
        <div className="mb-5">
          <VoiceSalesTable />
        </div>
      )}
      {kind === 'purchases' && <PurchasesToCheck />}
      {kind === 'purchases' && <PurchaseTools />}
      <DataTable
        title={kind === 'sales' ? S.sheetSalesTitle : undefined}
        columns={columns}
        rows={state[key]}
        getValue={(r, k) => (k === 'amount' ? amountOf(r) : r[k])}
        total={(rows) => ({
          date: t.col.total,
          qty: sum(rows, 'qty'),
          amount: rows.reduce((a, r) => a + amountOf(r), 0),
        })}
        onChange={onChange}
        onAdd={() =>
          addRow(key, { date: todayInput(), party: '', productId: '', item: '', qty: '', ...(kind === 'sales' ? {} : { unit: 'kg' }), rate: '' })
        }
        addLabel={t.addRow}
        onRemove={(r) => removeRow(key, r.id)}
        exportName={key}
        emptyText={t.emptySheet}
        maxHeight="max-h-[calc(100vh-14rem)]"
      />
    </>
  );
}
