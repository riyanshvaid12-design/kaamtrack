// Owner-side stock & sales panels: ready stock, orders, raw material, and voice-recorded sales.
// Read-only — everything is derived from setup + the ledger by src/lib/business.js.
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { briefing, orderStatuses, rawMaterials, readyStock, saleEvents } from '../../lib/business.js';
import { stockStrings } from '../../lib/i18nStock.js';
import { sizeLabel } from '../../lib/sizes.js';
import { formatStamp } from '../../lib/sheets.js';
import DataTable from '../ui/DataTable.jsx';
import { KpiTile } from '../ui/parts.jsx';
import { ExportAllButton } from '../../screens/owner/StockPages.jsx';

const n = new Intl.NumberFormat('en-IN');
const rupee = (v) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(v || 0)}`;
const sumOf = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

export function VoiceSalesTable() {
  const { state, t } = useStore();
  const S = stockStrings(state.lang);
  const c = S.col;
  const orders = state.orders ?? [];
  const rows = saleEvents(state.ledger)
    .slice()
    .reverse()
    .map((e) => {
      const product = state.products.find((p) => p.id === e.productId);
      return {
        id: e.id,
        time: formatStamp(e.ts),
        by: `${localName(e.workerName, state.lang)} #${e.workerId}`,
        design: `${localName(product ?? e.productName, state.lang)}${e.sizeId && sizeLabel(product, e.sizeId) ? ` · ${sizeLabel(product, e.sizeId)}` : ''}`,
        customer: e.party || '',
        order: orders.find((o) => o.id === e.orderId)?.number ?? '',
        qty: e.qty,
        rate: e.price,
        amount: e.amount,
      };
    });
  return (
    <DataTable
      title={S.voiceSalesTitle}
      description={S.voiceSalesDesc}
      columns={[
        { key: 'time', label: c.time, type: 'text' },
        { key: 'by', label: c.by, type: 'text' },
        { key: 'design', label: t.col.product, type: 'text' },
        { key: 'customer', label: c.customer, type: 'text' },
        { key: 'order', label: c.order, type: 'text' },
        { key: 'qty', label: c.qty, type: 'int' },
        { key: 'rate', label: c.rate, type: 'money' },
        { key: 'amount', label: c.amount, type: 'money' },
      ]}
      rows={rows}
      total={(rs) => ({ time: t.col.total, qty: sumOf(rs, 'qty'), amount: sumOf(rs, 'amount') })}
      exportName="voice-sales"
      emptyText={S.saleExample}
      maxHeight="max-h-80"
    />
  );
}

export default function StockPanels({ showKpis = true }) {
  const { state, t } = useStore();
  const { lang } = state;
  const S = stockStrings(lang);
  const c = S.col;
  const b = briefing(state, 'today', lang);
  const raw = rawMaterials(state);
  const ready = readyStock(state).filter((r) => r.product.stages?.length || r.opening || r.sold);
  const orders = orderStatuses(state, lang);

  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">{S.stockTitle}</h2>
        <ExportAllButton />
      </div>
      {showKpis && (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiTile label={S.kpiReady} value={n.format(b.readyTotal)} hint={S.kpiReadyHint(b.readyValue)} accent />
        <KpiTile label={S.kpiSalesToday} value={rupee(b.revenue)} hint={S.kpiSalesHint(n.format(b.salesQty))} />
        <KpiTile label={S.kpiRaw} value={rupee(raw.reduce((a, r) => a + r.amount, 0))} hint={S.kpiRawHint(raw.length)} />
        <KpiTile label={S.kpiOrders} value={n.format(b.ordersOpen)} hint={S.kpiOrdersHint(b.ordersOverdue)} />
      </div>
      )}

      <div className={`${showKpis ? 'mt-5' : ''} space-y-5`}>
        <DataTable
          title={S.readyTitle}
          description={S.readyDesc}
          columns={[
            { key: 'product', label: t.col.product, type: 'text' },
            { key: 'opening', label: c.opening, type: 'int' },
            { key: 'finished', label: c.finished, type: 'int' },
            { key: 'sold', label: c.sold, type: 'int' },
            { key: 'ready', label: c.ready, type: 'int' },
            ...(ready.some((r) => r.bySize) ? [{ key: 'bySize', label: S.sizeCol, type: 'text' }] : []),
            { key: 'price', label: c.price, type: 'money' },
            { key: 'value', label: c.value, type: 'money' },
          ]}
          rows={ready.map((r) => ({
            id: r.productId,
            product: localName(r.product, lang) || t.untitled,
            opening: r.opening,
            finished: r.finished,
            sold: r.sold,
            ready: r.ready,
            // "S 0 · M 10 · L 35 · no size 60" for designs with sizes
            bySize: r.bySize ? r.bySize.map((b) => `${b.label || S.noSize} ${b.ready}`).join(' · ') : '',
            price: r.price,
            value: r.bySize ? r.bySize.reduce((a, b) => a + b.ready * b.price, 0) : r.ready * r.price,
            _flag: r.ready <= 0 ? 'warn' : undefined,
          }))}
          total={(rs) => ({ product: t.col.total, ...Object.fromEntries(['opening', 'finished', 'sold', 'ready', 'value'].map((k) => [k, sumOf(rs, k)])) })}
          exportName="ready-stock"
          maxHeight=""
          searchable={false}
        />

        <DataTable
          title={S.ordersTitle}
          description={S.ordersDesc}
          columns={[
            { key: 'order', label: c.order, type: 'text', width: 'w-20' },
            { key: 'customer', label: c.customer, type: 'text' },
            { key: 'product', label: t.col.product, type: 'text' },
            { key: 'qty', label: c.qty, type: 'int' },
            { key: 'made', label: c.made, type: 'int' },
            { key: 'delivered', label: c.delivered, type: 'int' },
            { key: 'pending', label: c.pending, type: 'int' },
            { key: 'due', label: c.due, type: 'text' },
            { key: 'status', label: c.status, type: 'text' },
          ]}
          rows={orders.map((o) => ({
            id: o.id,
            order: o.number,
            customer: o.customer,
            product: o.product,
            qty: o.qty,
            made: o.made,
            delivered: o.delivered,
            pending: o.pending,
            due: o.due,
            status: `${S.status[o.status]}${o.overdue ? ` · ${S.overdue}` : ''}`,
            _flag: o.overdue ? 'warn' : o.status === 'delivered' ? 'muted' : undefined,
          }))}
          exportName="orders"
          maxHeight=""
        />

        <DataTable
          title={S.rawTitle}
          description={S.rawDesc}
          columns={[
            { key: 'item', label: c.item, type: 'text' },
            { key: 'bought', label: c.bought, type: 'int' },
            { key: 'used', label: S.usedCol, type: 'int' },
            { key: 'left', label: S.leftCol, type: 'int' },
            { key: 'unit', label: c.unit, type: 'text', width: 'w-20' },
            { key: 'amount', label: c.amount, type: 'money' },
            { key: 'suppliers', label: c.suppliers, type: 'text' },
            { key: 'last', label: c.last, type: 'text' },
          ]}
          rows={raw.map((r) => ({
            id: `${r.item}|${r.unit}`,
            item: r.item,
            bought: r.qty,
            used: r.used,
            left: r.left,
            unit: r.unit,
            _flag: r.short ? 'warn' : undefined,
            amount: r.amount,
            suppliers: r.suppliers.join(', '),
            last: r.lastDate,
          }))}
          total={(rs) => ({ item: t.col.total, amount: sumOf(rs, 'amount') })}
          exportName="raw-material"
          maxHeight=""
        />

        <VoiceSalesTable />
      </div>
    </section>
  );
}
