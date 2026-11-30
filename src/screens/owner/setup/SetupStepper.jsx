import { Link, useLocation } from 'react-router-dom';
import { useStore } from '../../../lib/store.jsx';
import { SETUP_NAV } from '../../../components/shell/nav.js';
import { PageHeader } from '../../../components/ui/parts.jsx';

/** Page header + horizontal 1-2-3 stepper shown on every setup page. */
export default function SetupStepper({ description, actions }) {
  const { t } = useStore();
  const { pathname } = useLocation();
  const current = Math.max(0, SETUP_NAV.findIndex((s) => pathname.startsWith(s.to)));

  return (
    <>
      <ol className="mb-6 flex items-center gap-2 overflow-x-auto rounded-lg border border-slate-200 bg-white px-4 py-3 shadow-xs">
        {SETUP_NAV.map((s, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'todo';
          return (
            <li key={s.key} className="flex min-w-0 flex-1 items-center gap-2">
              <Link to={s.to} className="flex min-w-0 items-center gap-2.5 rounded-md py-0.5 pr-2">
                <span
                  className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                    state === 'current'
                      ? 'bg-neel-600 text-white'
                      : state === 'done'
                        ? 'bg-neel-100 text-neel-700'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {state === 'done' ? '✓' : i + 1}
                </span>
                <span className="min-w-0">
                  <span className={`block truncate text-[13px] font-medium ${state === 'todo' ? 'text-slate-500' : 'text-slate-900'}`}>
                    {t.setupSteps[s.key].title}
                  </span>
                  <span className="hidden truncate text-xs text-slate-400 md:block">{t.setupSteps[s.key].hint}</span>
                </span>
              </Link>
              {i < SETUP_NAV.length - 1 && (
                <span className={`h-px min-w-6 flex-1 ${i < current ? 'bg-neel-300' : 'bg-slate-200'}`} />
              )}
            </li>
          );
        })}
      </ol>
      <PageHeader title={t.setupSteps[SETUP_NAV[current].key].title} description={description} actions={actions} />
    </>
  );
}
