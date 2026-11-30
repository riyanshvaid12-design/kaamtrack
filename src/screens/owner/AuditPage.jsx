import { useSearchParams } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { auditSheet, downloadCsv, todayInput } from '../../lib/sheets.js';
import { auditChecks, auditFilter, auditPackCsv, monthStart } from '../../lib/auditChecks.js';
import DataTable from '../../components/ui/DataTable.jsx';
import { Alerts, Button, PageHeader, Segmented } from '../../components/ui/parts.jsx';
import { IconLock } from '../../components/icons.jsx';

const PRESETS = ['today', 'week', 'month', 'all'];

const COPY = {
  hi: {
    checks: 'मिलान — सब जोड़ बराबर हैं?',
    checksDesc: 'हर बार एंट्री आने पर लेजर से दोबारा गिना जाता है।',
    allWorkers: 'सब कारीगर',
    allDesigns: 'सब डिज़ाइन',
    allStages: 'सब स्टेज',
    showing: (n, all) => `${n} एंट्री दिख रही हैं (कुल ${all})`,
    clear: 'फ़िल्टर हटाएँ',
    pack: 'इस महीने का ऑडिट पैक',
    packHint: 'मिलान, स्टॉक, बिक्री, मज़दूरी, कच्चा माल, ऑर्डर और महीने की हर एंट्री — एक Excel फ़ाइल में',
  },
  en: {
    checks: 'Reconciliation — does everything add up?',
    checksDesc: 'Recounted from the ledger every time an entry comes in.',
    allWorkers: 'All workers',
    allDesigns: 'All designs',
    allStages: 'All stages',
    showing: (n, all) => `Showing ${n} of ${all} entries`,
    clear: 'Clear filters',
    pack: "This month's audit pack",
    packHint: 'Checks, stock, sales, wages, raw material, orders and every entry of the month, in one Excel file',
  },
};

const dayStart = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const fromOf = (preset) =>
  preset === 'today' ? dayStart() : preset === 'week' ? dayStart() - 6 * 86400000 : preset === 'month' ? monthStart() : -Infinity;

function Pick({ value, onChange, options, label }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 max-w-44 rounded-md border border-slate-200 bg-white px-2 text-[13px] text-slate-700 shadow-xs"
    >
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/**
 * The full ledger, newest first, with the reconciliation checks on top.
 * Read-only by design: corrections are new reversing entries.
 * Filters live in the address (?product=&stage=&worker=&range=), so a row on the Stages or
 * Workers page opens exactly the entries behind its numbers.
 */
export default function AuditPage() {
  const { state, t } = useStore();
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const C = COPY[lang];
  const [params, setParams] = useSearchParams();
  const productId = params.get('product') ?? '';
  const stageId = params.get('stage') ?? '';
  const workerId = params.get('worker') ?? '';
  const preset = PRESETS.includes(params.get('range')) ? params.get('range') : 'all';

  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'product') next.delete('stage');
    setParams(next, { replace: true });
  };

  const sheet = auditSheet(state, t);
  const filtered = productId || stageId || workerId || preset !== 'all';
  const keep = filtered
    ? auditFilter(state.ledger, { productId: productId || null, stageId: stageId || null, workerId: workerId || null, from: fromOf(preset) })
    : null;
  const rows = keep ? sheet.rows.filter((r) => keep.has(r.id)) : sheet.rows;

  const product = state.products.find((p) => p.id === productId);
  const stageOptions = (product ? [product] : state.products).flatMap((p) =>
    p.stages.map((s) => ({ value: s.id, label: product ? localName(s, lang) : `${localName(s, lang)} · ${p.code || localName(p, lang)}` })),
  );
  const checks = auditChecks(state, lang);

  const downloadPack = () => {
    const month = auditFilter(state.ledger, { from: monthStart() });
    const pack = auditPackCsv(state, { columns: sheet.columns, rows: sheet.rows.filter((r) => month.has(r.id)) }, lang);
    downloadCsv(pack, `kaamtrack-audit-${todayInput().slice(0, 7)}.csv`);
  };

  return (
    <>
      <PageHeader
        title={t.nav.audit}
        description={t.pageDesc.audit}
        actions={
          <Button variant="primary" title={C.packHint} onClick={downloadPack}>
            ⬇ {C.pack}
          </Button>
        }
      >
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
          <IconLock className="size-3.5" /> {t.readOnly}
        </p>
      </PageHeader>

      <section className="mb-5">
        <h2 className="text-sm font-semibold text-slate-900">{C.checks}</h2>
        <p className="mb-2 text-xs text-slate-500">{C.checksDesc}</p>
        <Alerts notes={checks} />
      </section>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented value={preset} onChange={(v) => set('range', v === 'all' ? '' : v)} options={PRESETS.map((p) => ({ value: p, label: t.range[p] }))} />
        <Pick label={C.allWorkers} value={workerId} onChange={(v) => set('worker', v)} options={state.workers.map((w) => ({ value: String(w.id), label: `${localName(w, lang)} #${w.id}` }))} />
        <Pick label={C.allDesigns} value={productId} onChange={(v) => set('product', v)} options={state.products.map((p) => ({ value: p.id, label: `${p.code ? `${p.code} · ` : ''}${localName(p, lang)}` }))} />
        <Pick label={C.allStages} value={stageId} onChange={(v) => set('stage', v)} options={stageOptions} />
        {filtered && (
          <>
            <span className="text-xs text-slate-500">{C.showing(rows.length, sheet.rows.length)}</span>
            <Button variant="ghost" onClick={() => setParams({}, { replace: true })}>
              {C.clear}
            </Button>
          </>
        )}
      </div>

      <DataTable {...sheet} rows={rows} exportName="audit" emptyText={t.emptyDemo} />
    </>
  );
}
