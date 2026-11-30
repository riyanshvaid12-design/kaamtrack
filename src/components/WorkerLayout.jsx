import { useEffect, useState } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { WORKER_LOCK_CHANGED, lockedWorker } from '../lib/workerLock.js';
import { useStore } from '../lib/store.jsx';
import { workableProducts } from '../lib/validate.js';
import LangToggle from './LangToggle.jsx';
import { IconChevron, IconSwitch } from './icons.jsx';
import { ui } from './ui/tokens.js';
import SyncBadge from './SyncBadge.jsx';

/** Worker terminal shell — same top bar, surfaces and type as the owner side. */
export default function WorkerLayout() {
  const { t, state } = useStore();
  const ready = workableProducts(state.products).length > 0;
  // A phone locked to a worker has no "switch role" here — it is in the worker's ⋮ menu instead.
  const [locked, setLocked] = useState(() => lockedWorker() != null);
  useEffect(() => {
    const sync = () => setLocked(lockedWorker() != null);
    window.addEventListener(WORKER_LOCK_CHANGED, sync);
    return () => window.removeEventListener(WORKER_LOCK_CHANGED, sync);
  }, []);

  return (
    <div className={ui.page}>
      <header className={`${ui.topbar} sticky top-0 z-20`}>
        <span className={ui.logo}>K</span>
        <nav aria-label="breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
          <span className="hidden font-semibold text-slate-900 sm:inline">KaamTrack</span>
          <IconChevron className="hidden size-3 shrink-0 text-slate-300 sm:block" />
          <span className="truncate text-slate-500">{state.business.name}</span>
          <IconChevron className="size-3 shrink-0 text-slate-300" />
          <span className="shrink-0 font-medium text-slate-900">{t.workerTerminal}</span>
        </nav>
        <SyncBadge />
        <LangToggle />
        {!locked && (
          <Link to="/" title={t.switchRole} className={`${ui.btnSecondary} h-8 px-2.5 text-[13px]`}>
            <IconSwitch className="size-3.5" />
            <span className="hidden md:inline">{t.switchRole}</span>
          </Link>
        )}
      </header>

      <main className="px-3 py-3 sm:px-4 sm:py-5 lg:px-8 lg:py-6">
        {ready ? <Outlet /> : <p className={`${ui.card} ${ui.tone.warn} p-5 text-lg`}>{t.noProducts}</p>}
      </main>
    </div>
  );
}
