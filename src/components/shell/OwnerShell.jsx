import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { PendingBanner } from '../owner/NewWorkers.jsx';
import { useStore } from '../../lib/store.jsx';
import LangToggle from '../LangToggle.jsx';
import { IconChevron, IconMenu, IconSwitch, IconX } from '../icons.jsx';
import Sidebar from './Sidebar.jsx';
import GlobalSearch from './GlobalSearch.jsx';
import { pageFor } from './nav.js';
import { ui } from '../ui/tokens.js';
import SyncBadge from '../SyncBadge.jsx';
import OwnerAssistant from '../owner/OwnerAssistant.jsx';
import PhoneQrButton from '../owner/PhoneQr.jsx';
import EveningSummary from '../owner/EveningSummary.jsx';

/** Owner ERP shell: collapsible sidebar + slim top bar + full-width content. */
export default function OwnerShell() {
  const { state, t } = useStore();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const page = pageFor(pathname, t);

  // Close the mobile drawer whenever the page changes.
  useEffect(() => setDrawer(false), [pathname]);

  return (
    <div className={`${ui.page} flex h-dvh overflow-hidden`}>
      {/* Desktop sidebar */}
      <aside className={`hidden shrink-0 transition-[width] duration-200 lg:block ${collapsed ? 'w-16' : 'w-60'}`}>
        <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((v) => !v)} />
      </aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label={t.menu} className="absolute inset-0 bg-slate-900/30" onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 shadow-xl">
            <Sidebar onNavigate={() => setDrawer(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className={ui.topbar}>
          <button
            type="button"
            onClick={() => setDrawer(true)}
            aria-label={t.menu}
            className="-ml-1 rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            {drawer ? <IconX className="size-5" /> : <IconMenu className="size-5" />}
          </button>

          <nav aria-label="breadcrumb" className="hidden min-w-0 items-center gap-1.5 text-[13px] md:flex md:w-1/4 xl:w-1/3">
            <span className="truncate text-slate-500">{state.business.name || 'KaamTrack'}</span>
            <IconChevron className="size-3 shrink-0 text-slate-300" />
            <span className="shrink-0 text-slate-500">{page.section}</span>
            <IconChevron className="size-3 shrink-0 text-slate-300" />
            <span className="truncate font-medium text-slate-900">{page.label}</span>
          </nav>

          <div className="flex flex-1 justify-center">
            <GlobalSearch />
          </div>

          <div className="flex shrink-0 items-center gap-2 md:w-1/4 md:justify-end xl:w-1/3">
            <SyncBadge />
            <PhoneQrButton />
            <LangToggle />
            <Link
              to="/"
              title={t.switchRole}
              className="hidden h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50 sm:inline-flex"
            >
              <IconSwitch className="size-3.5" />
              <span className="hidden xl:inline">{t.switchRole}</span>
            </Link>
          </div>
        </header>

        {/* Content — uses the full width */}
        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 lg:px-8 lg:py-6">
          <PendingBanner />
          <EveningSummary />
          <Outlet />
        </main>
      </div>

      {/* Floating voice assistant: greets, listens and answers questions about the factory */}
      <OwnerAssistant />
    </div>
  );
}
