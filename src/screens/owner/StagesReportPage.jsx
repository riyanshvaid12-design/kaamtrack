import { useNavigate } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { reconcileNotes, stageSheet } from '../../lib/sheets.js';
import DataTable from '../../components/ui/DataTable.jsx';
import { Alerts, Button, PageHeader } from '../../components/ui/parts.jsx';
import { useLoadDemo } from './DashboardPage.jsx';
import { wipByStage } from '../../lib/business.js';
import { joinUi } from '../../lib/i18nJoin.js';
import { localName } from '../../lib/i18n.js';
import { isRejected, stageKey } from '../../lib/workerJoin.js';
import { ui } from '../../components/ui/tokens.js';

/** Per stage: pieces waiting there, and the workers who picked that stage as their work. */
function WhoWorksWhere() {
  const { state } = useStore();
  const J = joinUi(state.lang);
  const anyPicked = state.workers.some((w) => Array.isArray(w.stages) && w.stages.length);
  if (!anyPicked) return null; // nobody chose stages yet (older setups): nothing new to show
  const owners = (key) => state.workers.filter((w) => !isRejected(w) && (w.stages ?? []).includes(key));
  return (
    <section className={`${ui.card} mb-5`}>
      <header className={ui.cardHeader}>
        <div>
          <h2 className={ui.cardTitle}>{J.whoWhereTitle}</h2>
          <p className="text-[13px] text-slate-500">{J.whoWhereHint}</p>
        </div>
      </header>
      <ul className="divide-y divide-slate-100">
        {wipByStage(state, state.lang).flatMap((p) =>
          p.stages.map((st) => {
            const people = owners(stageKey(p.productId, st.stageId));
            const waiting = st.waiting + st.inHandover;
            return (
              <li key={`${p.productId}/${st.stageId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                <span className="w-40 font-semibold text-slate-900">
                  {st.stage}
                  {state.products.length > 1 && <span className="font-normal text-slate-500"> · {p.product}</span>}
                </span>
                <span className={`w-32 tabular-nums ${waiting ? 'font-semibold text-kesar-700' : 'text-slate-400'}`}>{J.waitingPieces(waiting)}</span>
                <span className="min-w-0 flex-1 text-slate-700">
                  {people.length
                    ? people.map((w) => `${localName(w, state.lang) || `#${w.id}`}${w.status === 'pending' ? ` (${J.pendingTag})` : ''}`).join(', ')
                    : <span className="text-slate-400">{J.nobody}</span>}
                </span>
              </li>
            );
          }),
        )}
      </ul>
    </section>
  );
}

export default function StagesReportPage() {
  const { state, t } = useStore();
  const loadDemo = useLoadDemo();
  const { notes, reconciliation, ...sheet } = stageSheet(state, t);
  const checks = reconcileNotes(state, t, state.products);
  const navigate = useNavigate();
  // Tap a row → the audit page with exactly the entries behind that stage's numbers.
  const openEntries = (r) => {
    const [product, stage] = String(r.id ?? '').split('/');
    if (product && stage) navigate(`/owner/audit?product=${encodeURIComponent(product)}&stage=${encodeURIComponent(stage)}`);
  };

  return (
    <>
      <PageHeader title={t.nav.stages} description={t.pageDesc.stages} />
      {notes.length > 0 && (
        <div className="mb-3">
          <Alerts notes={notes} />
        </div>
      )}
      {/* Every design must add back up to its order quantity */}
      <div className="mb-5">
        <Alerts notes={checks} />
      </div>
      <WhoWorksWhere />
      <DataTable
        {...sheet}
        exportName="stages"
        onRowClick={openEntries}
        footerNote={state.lang === 'en' ? 'Tap a row to see the entries behind its numbers.' : 'किसी लाइन पर दबाइए — उसके पीछे की सारी एंट्री दिखेंगी।'}
        emptyText={t.emptyDemo}
        emptyAction={<Button variant="primary" onClick={loadDemo}>{t.loadDemo}</Button>}
      />
    </>
  );
}
