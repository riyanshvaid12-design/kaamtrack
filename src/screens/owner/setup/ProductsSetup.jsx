import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { uid, useStore } from '../../../lib/store.jsx';
import { localName } from '../../../lib/i18n.js';
import DataTable from '../../../components/ui/DataTable.jsx';
import { Button } from '../../../components/ui/parts.jsx';
import { IconArrowDown, IconArrowUp } from '../../../components/icons.jsx';
import SetupStepper from './SetupStepper.jsx';
import { stockStrings } from '../../../lib/i18nStock.js';

const toQty = (v) => (v === '' ? 0 : Math.max(0, Math.floor(Number(v)) || 0));
const toRate = (v) => (v === '' ? '' : Math.max(0, Number(v)));

function StagesTable({ product }) {
  const { state, t, addStage, updateStage, moveStage, removeStage } = useStore();
  const { lang, ledger, products } = state;
  const [showRates, setShowRates] = useState(false);
  const copySources = products.filter((p) => p.id !== product.id && p.stages.length);

  const columns = [
    { key: 'hi', label: t.stageHi, type: 'text', input: 'text' },
    { key: 'en', label: t.stageEn, type: 'text', input: 'text' },
    ...(showRates ? [{ key: 'rate', label: t.rate, type: 'money', input: 'number', width: 'w-32', placeholder: '0' }] : []),
  ];
  const rows = product.stages.map((s) => ({ id: s.id, hi: s.name.hi ?? '', en: s.name.en ?? '', rate: s.rate ?? '' }));
  const last = rows.length - 1;

  const onChange = (stageId, key, value) => {
    const s = product.stages.find((x) => x.id === stageId);
    if (key === 'rate') updateStage(product.id, stageId, { rate: toRate(value) });
    else updateStage(product.id, stageId, { name: { ...s.name, [key]: value } });
  };
  const remove = (row) => {
    const used = ledger.filter((e) => e.productId === product.id && e.stageId === row.id).length;
    if (window.confirm(t.confirmRemoveStage(row[lang] || row.hi || row.en || t.untitled, used))) removeStage(product.id, row.id);
  };
  const copyFrom = (id) =>
    products
      .find((p) => p.id === id)
      ?.stages.forEach((s) => addStage(product.id, { ...s, id: uid('s'), keywords: [...(s.keywords ?? [])] }));

  const arrow = 'rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-25';

  return (
    <DataTable
      title={t.stagesOf(localName(product, lang) || t.untitled)}
      description={t.stagesHelp}
      columns={columns}
      rows={rows}
      onChange={onChange}
      onAdd={() => addStage(product.id)}
      addLabel={t.addStage}
      onRemove={remove}
      emptyText={t.noStagesYet}
      emptyAction={
        copySources.length > 0 && (
          <label className="inline-flex items-center gap-2 text-[13px] text-slate-500">
            {t.copyStagesFrom}
            <select
              value=""
              onChange={(e) => copyFrom(e.target.value)}
              className="h-8 rounded-md border border-slate-200 bg-white px-2 text-[13px] text-slate-700"
            >
              <option value="">—</option>
              {copySources.map((p) => (
                <option key={p.id} value={p.id}>
                  {localName(p, lang)}
                </option>
              ))}
            </select>
          </label>
        )
      }
      rowActions={(r, i) => (
        <>
          <button type="button" className={arrow} disabled={i === 0} onClick={() => moveStage(product.id, r.id, -1)} aria-label={t.moveUp} title={t.moveUp}>
            <IconArrowUp className="size-3.5" />
          </button>
          <button type="button" className={arrow} disabled={i === last} onClick={() => moveStage(product.id, r.id, 1)} aria-label={t.moveDown} title={t.moveDown}>
            <IconArrowDown className="size-3.5" />
          </button>
        </>
      )}
      toolbarExtra={
        <Button variant="ghost" onClick={() => setShowRates((v) => !v)}>
          ₹ {showRates ? t.hideRates : t.showRates}
        </Button>
      }
      maxHeight=""
    />
  );
}

/** Sizes of the selected design (kurta S/M/L/XL, saree lengths) and the stage from which size is asked. */
function SizesTable({ product }) {
  const { state, t, updateProduct } = useStore();
  const { lang } = state;
  const S = stockStrings(lang);
  const sizes = product.sizes ?? [];
  const save = (next) => updateProduct(product.id, { sizes: next });
  const add = (label = '') => ({ id: uid('z'), label, price: '', openingStock: 0 });
  const stageOptions = product.stages.map((s) => ({ value: s.id, label: localName(s, lang) || t.untitled }));
  const from = product.stages.some((s) => s.id === product.sizeFrom) ? product.sizeFrom : product.stages.at(-1)?.id ?? '';

  return (
    <DataTable
      title={S.sizesTitle(localName(product, lang) || t.untitled)}
      description={S.sizesDesc}
      columns={[
        { key: 'label', label: S.sizeCol, type: 'text', input: 'text', width: 'w-28', placeholder: 'M' },
        { key: 'price', label: stockStrings(lang).priceCol, type: 'money', input: 'number', width: 'w-28', placeholder: String(product.price ?? 0) },
        { key: 'openingStock', label: stockStrings(lang).openingCol, type: 'int', input: 'number', width: 'w-28', placeholder: '0' },
      ]}
      rows={sizes.map((z) => ({ ...z, openingStock: z.openingStock || '' }))}
      onChange={(id, key, value) =>
        save(sizes.map((z) => (z.id === id ? { ...z, [key]: key === 'label' ? value : key === 'price' ? toRate(value) : toQty(value) } : z)))
      }
      onAdd={() => save([...sizes, add()])}
      addLabel={S.addSize}
      onRemove={(r) => save(sizes.filter((z) => z.id !== r.id))}
      emptyText={S.sizesDesc}
      emptyAction={
        <Button variant="ghost" onClick={() => save(['S', 'M', 'L', 'XL'].map((l) => add(l)))}>
          {S.sizePresets}
        </Button>
      }
      toolbarExtra={
        sizes.length > 0 && stageOptions.length > 0 ? (
          <label className="inline-flex items-center gap-2 text-[13px] text-slate-500" title={S.sizeFromHint}>
            {S.sizeFrom}
            <select
              value={from}
              onChange={(e) => updateProduct(product.id, { sizeFrom: e.target.value })}
              className="h-8 rounded-md border border-slate-200 bg-white px-2 text-[13px] text-slate-700"
            >
              {stageOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ) : null
      }
      searchable={false}
      maxHeight=""
    />
  );
}

export default function ProductsSetup() {
  const { state, t, addProduct, updateProduct, removeProduct } = useStore();
  const { products, lang, ledger } = state;
  const [params] = useSearchParams();
  const [selectedId, setSelectedId] = useState(() => params.get('product') ?? products[0]?.id ?? null);
  const selected = products.find((p) => p.id === selectedId) ?? null;

  const columns = [
    { key: 'code', label: t.codeCol, type: 'text', input: 'text', width: 'w-24', placeholder: '—' },
    { key: 'hi', label: t.nameHi, type: 'text', input: 'text', width: 'min-w-44' },
    { key: 'en', label: t.nameEn, type: 'text', input: 'text', width: 'min-w-44' },
    { key: 'target', label: t.target, type: 'int', input: 'number', width: 'w-28', placeholder: '0' },
    { key: 'price', label: stockStrings(lang).priceCol, type: 'money', input: 'number', width: 'w-28', placeholder: '0' },
    { key: 'opening', label: stockStrings(lang).openingCol, type: 'int', input: 'number', width: 'w-28', placeholder: '0' },
    {
      key: 'stages',
      label: t.stagesCol,
      type: 'int',
      width: 'w-20',
      render: (r) => (
        <span className={`block text-right tabular-nums ${r.id === selectedId ? 'font-semibold text-neel-700' : 'text-slate-600'}`}>
          {r.stages}
        </span>
      ),
    },
  ];
  const rows = products.map((p) => ({
    id: p.id,
    code: p.code ?? '',
    hi: p.name.hi ?? '',
    en: p.name.en ?? '',
    target: p.targetQty || '',
    price: p.price ?? '',
    opening: p.openingStock || '',
    stages: p.stages.length,
  }));

  const onChange = (id, key, value) => {
    const p = products.find((x) => x.id === id);
    if (key === 'target') updateProduct(id, { targetQty: toQty(value) });
    else if (key === 'price') updateProduct(id, { price: toRate(value) });
    else if (key === 'opening') updateProduct(id, { openingStock: toQty(value) });
    else if (key === 'code') updateProduct(id, { code: value.trim() });
    else updateProduct(id, { name: { ...p.name, [key]: value } });
  };
  const add = () => {
    const id = uid('p');
    addProduct({ id });
    setSelectedId(id);
  };
  const remove = (row) => {
    const p = products.find((x) => x.id === row.id);
    const used = ledger.filter((e) => e.productId === p.id).length;
    if (!window.confirm(t.confirmRemoveProduct(localName(p, lang) || t.untitled, used))) return;
    removeProduct(p.id);
    if (selectedId === p.id) setSelectedId(products.find((x) => x.id !== p.id)?.id ?? null);
  };

  return (
    <>
      <SetupStepper
        description={t.productsHelp}
        actions={
          <Button variant="primary" as={Link} to="/owner/setup/workers">
            {t.next}: {t.setupSteps.workers.title} →
          </Button>
        }
      />
      <div className="grid items-start gap-5 xl:grid-cols-12">
        <div className="xl:col-span-6">
          <DataTable
            title={t.setupSteps.products.title}
            description={t.selectProductHint}
            columns={columns}
            rows={rows}
            onChange={onChange}
            onAdd={add}
            addLabel={t.addProduct}
            onRemove={remove}
            onRowClick={(r) => setSelectedId(r.id)}
            activeRowId={selectedId}
            emptyText={t.noProductsYet}
            maxHeight=""
          />
        </div>
        <div className="xl:col-span-6">
          {selected ? (
            <div className="space-y-5">
              <StagesTable key={selected.id} product={selected} />
              <SizesTable key={`${selected.id}-sizes`} product={selected} />
            </div>
          ) : (
            <div className="grid h-40 place-items-center rounded-lg border border-dashed border-slate-300 text-[13px] text-slate-400">
              {t.selectProductHint}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
