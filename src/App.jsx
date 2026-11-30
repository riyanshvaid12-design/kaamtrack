import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useStore } from './lib/store.jsx';
import WorkerLayout from './components/WorkerLayout.jsx';
import OwnerShell from './components/shell/OwnerShell.jsx';
import HomeScreen from './screens/HomeScreen.jsx';
import ReportScreen from './screens/ReportScreen.jsx';
import DashboardPage from './screens/owner/DashboardPage.jsx';
import EnteredSheetPage from './screens/owner/EnteredSheetPage.jsx';
import WorkersReportPage from './screens/owner/WorkersReportPage.jsx';
import StagesReportPage from './screens/owner/StagesReportPage.jsx';
import AuditPage from './screens/owner/AuditPage.jsx';
import { MaterialsPage, OrdersPage, WagesPage } from './screens/owner/StockPages.jsx';
import DataPage from './screens/owner/DataPage.jsx';
import OwnerGate from './components/owner/OwnerGate.jsx';
import BusinessSetup from './screens/owner/setup/BusinessSetup.jsx';
import ProductsSetup from './screens/owner/setup/ProductsSetup.jsx';
import WorkersSetup from './screens/owner/setup/WorkersSetup.jsx';

// Demo mode (/demo or ?demo=1): seeded factory in this browser only + the scripted voice demo.
import { DEMO } from './demo/mode.js';
import DemoBar from './demo/DemoBar.jsx';
const DemoStage = lazy(() => import('./demo/DemoStage.jsx'));

export default function App() {
  const { state } = useStore();

  useEffect(() => {
    document.documentElement.lang = state.lang;
  }, [state.lang]);

  return (
    <>
    {DEMO && <DemoBar />}
    <Routes>
      <Route path="/demo" element={<Suspense fallback={null}><DemoStage /></Suspense>} />
      <Route path="/" element={<HomeScreen />} />
      <Route path="/worker" element={<WorkerLayout />}>
        <Route index element={<ReportScreen />} />
      </Route>
      <Route
        path="/owner"
        element={
          <OwnerGate>
            <OwnerShell />
          </OwnerGate>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="sales" element={<EnteredSheetPage kind="sales" key="sales" />} />
        <Route path="purchases" element={<EnteredSheetPage kind="purchases" key="purchases" />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="materials" element={<MaterialsPage />} />
        <Route path="wages" element={<WagesPage />} />
        <Route path="workers" element={<WorkersReportPage />} />
        <Route path="stages" element={<StagesReportPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="data" element={<DataPage />} />
        <Route path="setup">
          <Route index element={<Navigate to="business" replace />} />
          <Route path="business" element={<BusinessSetup />} />
          <Route path="products" element={<ProductsSetup />} />
          <Route path="workers" element={<WorkersSetup />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}
