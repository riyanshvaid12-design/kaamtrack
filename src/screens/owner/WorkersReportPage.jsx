import { useNavigate, useSearchParams } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { workerSheet } from '../../lib/sheets.js';
import DataTable from '../../components/ui/DataTable.jsx';
import { Button, PageHeader, Segmented } from '../../components/ui/parts.jsx';
import { useLoadDemo } from './DashboardPage.jsx';

const PRESETS = ['today', 'week', 'month', 'all'];

export default function WorkersReportPage() {
  const { state, t } = useStore();
  const loadDemo = useLoadDemo();
  const [params, setParams] = useSearchParams();
  const preset = PRESETS.includes(params.get('range')) ? params.get('range') : 'all';
  const q = params.get('q') ?? '';
  const sheet = workerSheet(state, t, preset);
  const navigate = useNavigate();
  // Tap a worker → the audit page with that worker's entries for the same period.
  const openEntries = (r) =>
    r.id != null && navigate(`/owner/audit?worker=${encodeURIComponent(r.id)}${preset !== 'all' ? `&range=${preset}` : ''}`);

  return (
    <>
      <PageHeader title={t.nav.workers} description={t.pageDesc.workers} />
      <DataTable
        key={q /* a new search from the top bar resets the table filter */}
        {...sheet}
        initialQuery={q}
        exportName={`workers-${preset}`}
        onRowClick={openEntries}
        footerNote={state.lang === 'en' ? 'Tap a worker to see their entries.' : 'कारीगर पर दबाइए — उनकी सारी एंट्री दिखेंगी।'}
        emptyText={t.emptyDemo}
        emptyAction={<Button variant="primary" onClick={loadDemo}>{t.loadDemo}</Button>}
        toolbarExtra={
          <Segmented
            value={preset}
            onChange={(range) => setParams(q ? { range, q } : { range }, { replace: true })}
            options={PRESETS.map((p) => ({ value: p, label: t.range[p] }))}
          />
        }
      />
    </>
  );
}
