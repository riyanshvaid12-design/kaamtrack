import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { IconChevron, IconSidebar } from '../icons.jsx';
import { REPORT_NAV, SETUP_ICON, SETUP_NAV } from './nav.js';
import { ui } from '../ui/tokens.js';

function Item({ to, end, icon: Icon, label, collapsed, nested, onNavigate }) {
  return (
    <NavLink
      to={to}
      end={end}
      title={collapsed ? label : undefined}
      onClick={onNavigate}
      className={({ isActive }) =>
        `group relative flex h-8 items-center gap-2.5 rounded-md text-[13px] font-medium transition ${
          collapsed ? 'justify-center px-0' : nested ? 'pl-9 pr-2' : 'px-2.5'
        } ${isActive ? 'bg-neel-50 text-neel-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`
      }
    >
      {({ isActive }) => (
        <>
          {isActive && !collapsed && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-kesar-500" />}
          {(!nested || collapsed) && (
            <Icon className={`size-4 shrink-0 ${isActive ? 'text-neel-600' : 'text-slate-400 group-hover:text-slate-600'}`} />
          )}
          {!collapsed && <span className="truncate">{label}</span>}
        </>
      )}
    </NavLink>
  );
}

/** Left navigation. `collapsed` = icon rail (desktop); `onNavigate` closes the mobile drawer. */
export default function Sidebar({ collapsed, onToggle, onNavigate }) {
  const { t, state } = useStore();
  const { pathname } = useLocation();
  const inSetup = pathname.startsWith('/owner/setup');
  const [setupOpen, setSetupOpen] = useState(true);
  const open = setupOpen || inSetup;

  return (
    <div className="flex h-full flex-col border-r border-slate-200 bg-white">
      {/* Logo */}
      <div className={`flex h-14 shrink-0 items-center border-b border-slate-200 ${collapsed ? 'justify-center' : 'gap-2.5 px-4'}`}>
        <span className={ui.logo}>K</span>
        {!collapsed && (
          <div className="min-w-0 leading-tight">
            <p className="text-sm font-semibold text-slate-900">KaamTrack</p>
            <p className="truncate text-[11px] text-slate-500">{state.business.name || t.appTag}</p>
          </div>
        )}
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-2 py-4">
        <div className="space-y-0.5">
          {!collapsed && (
            <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{t.nav.reports}</p>
          )}
          {REPORT_NAV.map(({ key, ...n }) => (
            <Item key={key} {...n} label={t.nav[key]} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
        </div>

        <div className="space-y-0.5">
          {collapsed ? (
            SETUP_NAV.map(({ key, ...n }) => (
              <Item key={key} {...n} label={t.setupSteps[key].title} collapsed onNavigate={onNavigate} />
            ))
          ) : (
            <>
              <button
                type="button"
                onClick={() => setSetupOpen((v) => !v)}
                aria-expanded={open}
                className={`flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition hover:bg-slate-100 ${
                  inSetup ? 'text-slate-900' : 'text-slate-600'
                }`}
              >
                <SETUP_ICON className={`size-4 shrink-0 ${inSetup ? 'text-neel-600' : 'text-slate-400'}`} />
                <span className="flex-1 text-left">{t.nav.setup}</span>
                <IconChevron className={`size-3.5 text-slate-400 transition ${open ? 'rotate-90' : ''}`} />
              </button>
              {open &&
                SETUP_NAV.map(({ key, ...n }) => (
                  <Item key={key} {...n} label={t.setupSteps[key].title} nested onNavigate={onNavigate} />
                ))}
            </>
          )}
        </div>
      </nav>

      {onToggle && (
        <button
          type="button"
          onClick={onToggle}
          title={collapsed ? t.expand : t.collapse}
          aria-label={collapsed ? t.expand : t.collapse}
          className={`flex h-11 shrink-0 items-center gap-2 border-t border-slate-200 text-[13px] text-slate-500 hover:bg-slate-50 hover:text-slate-800 ${
            collapsed ? 'justify-center' : 'px-4'
          }`}
        >
          <IconSidebar className="size-4" />
          {!collapsed && t.collapse}
        </button>
      )}
    </div>
  );
}
