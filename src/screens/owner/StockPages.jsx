// Owner pages for orders, raw material (with per-design recipes) and the draft wage sheet.
// Numbers come from src/lib/business.js; styling reuses the shared DataTable / parts only.
import { useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { downloadCsv, todayInput, toDateInput } from '../../lib/sheets.js';
import { exportCsv, materialCover, orderStatuses, purchaseOrderStatuses, rawMaterials, wageSheet } from '../../lib/business.js';
import { ui } from '../../components/ui/tokens.js';
import { stockStrings } from '../../lib/i18nStock.js';
import DataTable from '../../components/ui/DataTable.jsx';
import { Button, PageHeader, Segmented } from '../../components/ui/parts.jsx';

const UNITS = ['kg', 'meter', 'piece', 'litre', 'roll', 'box'].map((u) => ({ value: u, label: u }));
const toNum = (v) => (v === '' ? '' : Math.max(0, Number(v)) || 0);
const toInt = (v) => (v === '' ? '' : Math.max(0, Math.floor(Number(v)) || 0));
const sumOf = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

/** One button: the whole report (stock, sales, wages, raw material, orders) as an Excel-friendly CSV. */
export function ExportAllButton({ preset = 'week' }) {
  const { state } = useStore();
  const S = stockStrings(state.lang);
  return (
    <Button
      title={S.exportHint}
      onClick={() => downloadCsv(exportCsv(state, preset, state.lang), `kaamtrack-report-${preset}-${todayInput()}.csv`)}
    >
      ⬇ {S.exportAll}
    </Button>
  );
}

// ---------- Orders ----------
export function OrdersPage() {
  const { state, t, addRow, updateRow, removeRow } = useStore();
  const { lang } = state;
  const S = stockStrings(lang);
  const c = S.col;
  const orders = state.orders ?? [];
  const status = new Map(orderStatuses(state, lang).filter(Boolean).map((o) => [o.id, o]));
  const productOptions = state.products.map((p) => ({ value: p.id, label: `${p.code ? `${p.code} · ` : ''}${localName(p, lang) || t.untitled}` }));

  const nextNumber = () => String(Math.max(0, ...orders.map((o) => Number(o.number) || 0)) + 1);
  const add = () =>
    addRow('orders', {
      number: nextNumber(),
      customer: '',
      productId: state.products[0]?.id ?? '',
      qty: '',
      due: toDateInput(new Date(Date.now() + 7 * 86400000)),
    });
  const onChange = (id, key, value) =>
    updateRow('orders', id, { [key]: key === 'qty' ? toInt(value) : key === 'number' ? value.trim() : value });

  return (
    <>
      <PageHeader title={t.nav.orders} description={t.pageDesc.orders} actions={<ExportAllButton />} />
      <DataTable
        columns={[
          { key: 'number', label: c.order, type: 'text', input: 'text', width: 'w-24' },
          { key: 'customer', label: c.customer, type: 'text', input: 'text', width: 'min-w-44' },
          { key: 'productId', label: t.col.product, type: 'text', input: 'select', options: productOptions, width: 'min-w-44' },
          { key: 'qty', label: c.qty, type: 'int', input: 'number', width: 'w-24' },
          { key: 'due', label: c.due, type: 'text', input: 'date', width: 'w-40' },
          { key: 'made', label: c.made, type: 'int' },
          { key: 'delivered', label: c.delivered, type: 'int' },
          { key: 'pending', label: c.pending, type: 'int' },
          { key: 'status', label: c.status, type: 'text' },
        ]}
        rows={orders.map((o) => {
          const st = status.get(o.id);
          return { ...o, _flag: st?.overdue || st?.behind ? 'warn' : st?.status === 'delivered' ? 'muted' : undefined };
        })}
        getValue={(r, k) => {
          const st = status.get(r.id);
          if (k === 'made') return st?.made ?? '';
          if (k === 'delivered') return st?.delivered ?? '';
          if (k === 'pending') return st?.pending ?? '';
          if (k === 'status') return st ? `${S.status[st.status]}${st.overdue ? ` · ${S.overdue}` : st.behind ? ` · ${S.behind(st.behindDays)}` : ''}` : '';
          return r[k];
        }}
        total={(rs) => ({ number: t.col.total, qty: sumOf(rs, 'qty') })}
        onChange={onChange}
        onAdd={add}
        addLabel={S.addOrder}
        onRemove={(r) => window.confirm(S.confirmRemoveOrder(r.number)) && removeRow('orders', r.id)}
        exportName="orders"
        emptyText={S.addOrder}
        maxHeight=""
      />
    </>
  );
}

// ---------- Raw material ----------
function RecipeTable({ product }) {
  const { state, t, updateProduct } = useStore();
  const { lang } = state;
  const S = stockStrings(lang);
  const lines = product.materials ?? [];
  const stageOptions = product.stages.map((s) => ({ value: s.id, label: localName(s, lang) }));
  const known = rawMaterials(state).map((r) => r.item);
  const save = (next) => updateProduct(product.id, { materials: next });

  return (
    <DataTable
      title={S.recipeTitle(localName(product, lang) || t.untitled)}
      description={S.recipeDesc}
      columns={[
        { key: 'item', label: S.col.item, type: 'text', input: 'text', width: 'min-w-52', placeholder: known[0] ?? '' },
        { key: 'unit', label: S.col.unit, type: 'text', input: 'select', options: UNITS, width: 'w-28' },
        { key: 'perPiece', label: S.perPieceCol, type: 'text', input: 'number', width: 'w-28', placeholder: '0' },
        { key: 'stageId', label: S.stageCol, type: 'text', input: 'select', options: stageOptions, width: 'min-w-36' },
      ]}
      rows={lines}
      onChange={(id, key, value) =>
        save(lines.map((m) => (m.id === id ? { ...m, [key]: key === 'perPiece' ? toNum(value) : value } : m)))
      }
      onAdd={() =>
        save([...lines, { id: `m-${Date.now().toString(36)}`, item: '', unit: 'kg', perPiece: '', stageId: product.stages[0]?.id ?? '' }])
      }
      addLabel={S.addMaterial}
      onRemove={(r) => save(lines.filter((m) => m.id !== r.id))}
      emptyText={S.recipeDesc}
      searchable={false}
      maxHeight=""
    />
  );
}

export function MaterialsPage() {
  const { state, t } = useStore();
  const { lang } = state;
  const S = stockStrings(lang);
  const c = S.col;
  const raw = rawMaterials(state);
  const cover = materialCover(state).filter((x) => x.canMake != null);

  return (
    <>
      <PageHeader title={t.nav.materials} description={t.pageDesc.materials} actions={<ExportAllButton />} />
      <div className="space-y-5">
        <DataTable
          title={S.rawTitle}
          columns={[
            { key: 'item', label: c.item, type: 'text' },
            { key: 'unit', label: c.unit, type: 'text', width: 'w-20' },
            { key: 'bought', label: c.bought, type: 'int' },
            { key: 'used', label: S.usedCol, type: 'int' },
            { key: 'left', label: S.leftCol, type: 'int' },
            { key: 'onOrder', label: S.pur.onOrder, type: 'int' },
            { key: 'amount', label: c.amount, type: 'money' },
            { key: 'note', label: '', type: 'text' },
          ]}
          rows={raw.map((r) => ({
            id: `${r.item}|${r.unit}`,
            item: r.item,
            unit: r.unit,
            bought: r.qty,
            used: r.used,
            left: r.left,
            onOrder: r.onOrder || '',
            amount: r.amount,
            note: r.short ? S.shortTag : '',
            _flag: r.short ? 'warn' : undefined,
          }))}
          total={(rs) => ({ item: t.col.total, amount: sumOf(rs, 'amount') })}
          exportName="raw-material"
          maxHeight=""
        />
        {cover.length > 0 && (
          <DataTable
            title={S.coverTitle}
            columns={[
              { key: 'product', label: t.col.product, type: 'text' },
              { key: 'canMake', label: S.canMakeCol, type: 'int' },
              { key: 'limitedBy', label: S.limitedByCol, type: 'text' },
            ]}
            rows={cover.map((x) => ({
              id: x.productId,
              product: localName(state.products.find((p) => p.id === x.productId), lang),
              canMake: x.canMake,
              limitedBy: x.limitedBy,
              _flag: x.canMake === 0 ? 'warn' : undefined,
            }))}
            exportName="material-cover"
            searchable={false}
            maxHeight=""
          />
        )}
        {state.products
          .filter((p) => p.stages.length)
          .map((p) => (
            <RecipeTable key={p.id} product={p} />
          ))}
      </div>
    </>
  );
}

// ---------- Wages ----------
const WAGE_PRESETS = ['today', 'week', 'month'];

export function WagesPage() {
  const { state, t, appendEvents } = useStore();
  const { lang } = state;
  const S = stockStrings(lang);
  const [preset, setPreset] = useState('week');
  const sheet = wageSheet(state, preset, lang);
  const pending = sheet.rows.filter((r) => (r.status === 'draft' || r.status === 'changed') && (r.amount > 0 || r.approvedAmount != null));
  const due = (r) => Math.round((r.amount - (r.paidAmount ?? 0)) * 100) / 100; // approved but not yet paid
  const payable = sheet.rows.filter((r) => r.status === 'approved' && due(r) > 0);

  /** Record that the approved, unpaid amount was paid out (one ledger entry per worker). */
  const pay = (rows) =>
    appendEvents(
      rows.map((r) => ({
        type: 'wage-paid',
        workerId: 0,
        payee: r.workerId,
        from: sheet.from,
        to: sheet.to,
        pieces: r.pieces,
        amount: due(r),
        raw: '[owner paid wages]',
      })),
    );

  const approve = (rows) =>
    appendEvents(
      rows.map((r) => ({
        type: 'wage-approval',
        workerId: 0, // the owner — so a worker's "रद्द करो" never picks this up
        payee: r.workerId,
        from: sheet.from,
        to: sheet.to,
        pieces: r.pieces,
        amount: r.amount,
        raw: '[owner approved wages]',
      })),
    );

  return (
    <>
      <PageHeader
        title={t.nav.wages}
        description={t.pageDesc.wages}
        actions={
          <>
            <ExportAllButton preset={preset} />
            <Button variant="primary" disabled={!pending.length} onClick={() => approve(pending)}>
              ✓ {S.approveAll} ({pending.length})
            </Button>
            <Button disabled={!payable.length} onClick={() => pay(payable)}>
              ₹ {S.payAll} ({payable.length})
            </Button>
          </>
        }
      />
      <DataTable
        title={S.wagesTitle(sheet.from, sheet.to)}
        columns={[
          { key: 'workerId', label: t.col.id, type: 'int', width: 'w-16' },
          { key: 'worker', label: t.col.worker, type: 'text' },
          { key: 'entries', label: S.entriesCol, type: 'int' },
          { key: 'pieces', label: S.piecesCol, type: 'int' },
          { key: 'rejected', label: t.col.rejected, type: 'int' },
          { key: 'amount', label: t.col.wages, type: 'money' },
          { key: 'approvedAmount', label: S.approvedCol, type: 'money' },
          { key: 'paidAmount', label: S.paidCol, type: 'money' },
          { key: 'statusText', label: S.col.status, type: 'text' },
        ]}
        rows={sheet.rows.map((r) => ({
          ...r,
          id: r.workerId,
          statusText: S.wageStatus[r.status],
          _flag: r.status === 'changed' ? 'warn' : r.status === 'paid' ? 'muted' : undefined,
        }))}
        total={(rs) => ({ worker: t.col.total, ...Object.fromEntries(['entries', 'pieces', 'rejected', 'amount'].map((k) => [k, sumOf(rs, k)])) })}
        rowActions={(r) =>
          (r.status === 'draft' || r.status === 'changed') && (r.amount > 0 || r.approvedAmount != null) ? (
            <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => approve([r])}>
              ✓ {S.approve}
            </Button>
          ) : r.status === 'approved' && due(r) > 0 ? (
            <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => pay([r])}>
              ₹ {S.markPaid}
            </Button>
          ) : null
        }
        toolbarExtra={
          <Segmented value={preset} onChange={setPreset} options={WAGE_PRESETS.map((p) => ({ value: p, label: t.range[p] }))} />
        }
        exportName={`wages-${preset}`}
        maxHeight=""
      />
    </>
  );
}

// ---------- Purchases on the phone: "+ Purchase" and purchase orders ----------
const field = 'h-12 w-full rounded-md border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none focus:ring-2 focus:ring-neel-500';
const blankForm = () => ({ item: '', qty: '', unit: 'kg', rate: '', party: '', date: todayInput(), due: toDateInput(new Date(Date.now() + 7 * 86400000)) });

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-medium text-slate-600">{label}</span>
      {children}
    </label>
  );
}

/** One big-input form for a purchase (stock goes up now) or a purchase order (stock goes up on arrival). */
function PurchaseForm({ kind, onDone }) {
  const { state, addRow } = useStore();
  const P = stockStrings(state.lang).pur;
  const [f, setF] = useState(blankForm);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const known = [
    ...new Set([...rawMaterials(state).map((r) => r.item), ...state.products.flatMap((p) => (p.materials ?? []).map((m) => m.item))].filter(Boolean)),
  ];
  const unitOf = (item) =>
    rawMaterials(state).find((r) => r.item === item)?.unit ?? state.products.flatMap((p) => p.materials ?? []).find((m) => m.item === item)?.unit;

  const submit = (e) => {
    e.preventDefault();
    const item = f.item.trim();
    const qty = Number(f.qty);
    if (!item || !(qty > 0)) return setError(P.fill);
    const row = { item, qty, unit: f.unit, rate: f.rate === '' ? '' : Math.max(0, Number(f.rate)) || 0, party: f.party.trim(), date: f.date };
    if (kind === 'order') {
      const number = String(Math.max(0, ...(state.purchaseOrders ?? []).map((o) => Number(o.number) || 0)) + 1);
      addRow('purchaseOrders', { ...row, number, due: f.due });
      onDone(P.orderSaved(number));
    } else {
      addRow('purchases', row);
      onDone(P.saved(item, qty, f.unit));
    }
  };

  return (
    <form onSubmit={submit} className={`${ui.card} space-y-3 p-4`}>
      <h2 className={ui.cardTitle}>{kind === 'order' ? P.newOrder : P.newPurchase}</h2>
      <Field label={P.item}>
        <input
          className={field}
          list="kt-materials"
          value={f.item}
          autoFocus
          onChange={(e) => {
            const item = e.target.value;
            setF((x) => ({ ...x, item, unit: unitOf(item) ?? x.unit }));
          }}
        />
        <datalist id="kt-materials">
          {known.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={P.qty}>
          <input className={field} type="number" inputMode="decimal" min="0" step="any" value={f.qty} onChange={set('qty')} />
        </Field>
        <Field label={P.unit}>
          <select className={field} value={f.unit} onChange={set('unit')}>
            {UNITS.map((u) => (
              <option key={u.value} value={u.value}>
                {u.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={P.rate}>
          <input className={field} type="number" inputMode="decimal" min="0" step="any" value={f.rate} onChange={set('rate')} />
        </Field>
        <Field label={kind === 'order' ? P.due : P.date}>
          <input className={field} type="date" value={kind === 'order' ? f.due : f.date} onChange={set(kind === 'order' ? 'due' : 'date')} />
        </Field>
      </div>
      <Field label={P.supplier}>
        <input className={field} value={f.party} onChange={set('party')} />
      </Field>
      {error && <p className="text-sm font-medium text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={`${ui.btnPrimary} h-12 flex-1 text-base`}>
          {P.save}
        </button>
        <button type="button" className={`${ui.btnSecondary} h-12 px-4 text-base`} onClick={() => onDone(null)}>
          {P.close}
        </button>
      </div>
    </form>
  );
}

/** Purchases page tools: the two buttons, the open form, and the purchase-order list with "goods arrived". */
export function PurchaseTools() {
  const { state, addRow, updateRow } = useStore();
  const P = stockStrings(state.lang).pur;
  const [open, setOpen] = useState(null); // 'purchase' | 'order' | null
  const [note, setNote] = useState('');
  const [receiving, setReceiving] = useState(null); // { id, qty }
  const orders = purchaseOrderStatuses(state);
  const done = (text) => {
    setOpen(null);
    setNote(text ?? '');
  };
  const receive = (o, qty) => {
    const n = Number(qty);
    if (!(n > 0)) return;
    addRow('purchases', { date: todayInput(), item: o.item, unit: o.unit, qty: n, rate: o.rate, party: o.party ?? '', poId: o.id });
    setReceiving(null);
    setNote(P.saved(o.item, n, o.unit));
  };

  return (
    <div className="mb-5 space-y-4">
      <div className="grid gap-2 sm:flex">
        <button type="button" className={`${ui.btnPrimary} h-12 px-5 text-base`} onClick={() => (setOpen('purchase'), setNote(''))}>
          + {P.newPurchase}
        </button>
        <button type="button" className={`${ui.btnSecondary} h-12 px-5 text-base`} onClick={() => (setOpen('order'), setNote(''))}>
          + {P.newOrder}
        </button>
      </div>
      {note && (
        <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {note}
        </p>
      )}
      {open && (
        <div className="max-w-xl">
          <PurchaseForm key={open} kind={open} onDone={done} />
        </div>
      )}
      {receiving && (
        <form
          className={`${ui.card} max-w-xl space-y-3 p-4`}
          onSubmit={(e) => (e.preventDefault(), receive(orders.find((o) => o.id === receiving.id), receiving.qty))}
        >
          {(() => {
            const o = orders.find((x) => x.id === receiving.id);
            return (
              <Field label={P.receiveAsk(o?.item ?? '', o?.pending ?? 0, o?.unit ?? '')}>
                <input
                  className={field}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  autoFocus
                  value={receiving.qty}
                  onChange={(e) => setReceiving({ ...receiving, qty: e.target.value })}
                />
              </Field>
            );
          })()}
          <div className="flex gap-2">
            <button type="submit" className={`${ui.btnPrimary} h-12 flex-1 text-base`}>
              ✓ {P.receive}
            </button>
            <button type="button" className={`${ui.btnSecondary} h-12 px-4 text-base`} onClick={() => setReceiving(null)}>
              {P.close}
            </button>
          </div>
        </form>
      )}
      {orders.length > 0 && (
        <DataTable
          title={P.ordersTitle}
          description={P.ordersDesc}
          columns={[
            { key: 'number', label: P.number, type: 'text', width: 'w-16' },
            { key: 'item', label: P.item, type: 'text' },
            { key: 'party', label: P.supplier, type: 'text' },
            { key: 'qtyText', label: P.qty, type: 'text' },
            { key: 'received', label: P.received, type: 'int' },
            { key: 'pending', label: P.pending, type: 'int' },
            { key: 'due', label: P.due, type: 'text' },
            { key: 'statusText', label: P.status, type: 'text' },
          ]}
          rows={orders.map((o) => ({
            ...o,
            qtyText: `${o.qty} ${o.unit}`,
            statusText: `${P.statusText[o.status]}${o.overdue ? ` · ${P.overdue}` : ''}`,
            _flag: o.overdue ? 'warn' : o.open ? undefined : 'muted',
          }))}
          rowActions={(r) =>
            r.open ? (
              <>
                <Button variant="ghost" className="h-8 px-2 text-xs" onClick={() => setReceiving({ id: r.id, qty: String(r.pending) })}>
                  ✓ {P.receive}
                </Button>
                <Button
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => window.confirm(P.confirmCancel(r.number)) && updateRow('purchaseOrders', r.id, { cancelled: true })}
                >
                  {P.cancelOrder}
                </Button>
              </>
            ) : null
          }
          exportName="purchase-orders"
          emptyText={P.noOrders}
          maxHeight=""
        />
      )}
    </div>
  );
}
