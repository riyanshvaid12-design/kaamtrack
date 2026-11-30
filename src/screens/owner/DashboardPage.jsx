import { useStore } from '../../lib/store.jsx';
import { stockSheet } from '../../lib/sheets.js';
import { generateDemoEvents } from '../../lib/demoData.js';
import DataTable from '../../components/ui/DataTable.jsx';
import { Button, PageHeader } from '../../components/ui/parts.jsx';
import StockPanels from '../../components/owner/StockPanels.jsx';
import DashboardOverview from '../../components/owner/DashboardOverview.jsx';
import DaySummary from '../../components/owner/DaySummary.jsx';
import TaskBoard from '../../components/owner/TaskBoard.jsx';
import { dashStrings } from '../../lib/i18nDashboard.js';
import { NewWorkersCard } from '../../components/owner/NewWorkers.jsx';

const n = new Intl.NumberFormat('en-IN');

/** Append a realistic demo history to the ledger (same append-only path as real entries). */
export function useLoadDemo() {
  const { state, appendEvents } = useStore();
  return () =>
    appendEvents(generateDemoEvents({ products: state.products, workers: state.workers, existingLedger: state.ledger }));
}

export default function DashboardPage() {
  const { state, t } = useStore();
  const loadDemo = useLoadDemo();
  const D = dashStrings(state.lang);
  const stock = stockSheet(state, t);
  const demoButton = (
    <Button variant="primary" onClick={loadDemo}>
      {t.loadDemo}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={D.greeting(state.business.owner)}
        description={D.subtitle}
        actions={state.ledger.length < 5 ? demoButton : null}
      />

      <NewWorkersCard />

      <DaySummary />

      <TaskBoard />

      <DashboardOverview />

      <h2 className="mb-2 mt-8 text-xs font-semibold uppercase tracking-wider text-slate-400">{D.detailTitle}</h2>
      <div className="space-y-5">
        <DataTable {...stock.summary} exportName="stock" emptyText={t.emptyDemo} emptyAction={demoButton} maxHeight="" />
        <DataTable {...stock.byStage} exportName="stock-by-stage" emptyText={t.emptyDemo} emptyAction={demoButton} />
      </div>

      <StockPanels showKpis={false} />
      <div className="h-20" aria-hidden />
    </>
  );
}
