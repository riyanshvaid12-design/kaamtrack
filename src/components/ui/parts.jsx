// Small building blocks shared by owner pages.
import { IconAlert, IconCheck } from '../icons.jsx';
import { ui } from './tokens.js';

export function PageHeader({ title, description, actions, children }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className={ui.pageTitle}>{title}</h1>
        {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function KpiTile({ label, value, hint, accent }) {
  return (
    <div className={`${ui.card} px-4 py-3`}>
      <p className="truncate text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums tracking-tight ${accent ? 'text-kesar-600' : 'text-slate-900'}`}>
        {value}
      </p>
      {hint && <p className="mt-0.5 truncate text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

/** Compact alert rows (bottlenecks etc.): icon + label, never colour alone. */
export function Alerts({ notes }) {
  if (!notes?.length) return null;
  return (
    <ul className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs">
      {notes.map((n, i) => (
        <li key={i} className="flex items-center gap-2.5 px-3 py-2 text-[13px]">
          {n.tone === 'dispute' ? (
            <IconAlert className="size-4 shrink-0 text-red-500" />
          ) : n.tone === 'warn' ? (
            <IconAlert className="size-4 shrink-0 text-amber-500" />
          ) : (
            <IconCheck className="size-4 shrink-0 text-emerald-500" />
          )}
          <span className={n.tone === 'dispute' ? 'font-medium text-red-800' : n.tone === 'warn' ? 'text-slate-800' : 'text-slate-600'}>
            {n.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

const BUTTON = {
  primary: 'bg-neel-700 text-white shadow-xs hover:bg-neel-800 border border-neel-700',
  secondary: 'bg-white text-slate-700 border border-slate-200 shadow-xs hover:bg-slate-50',
  ghost: 'text-slate-600 hover:bg-slate-100 border border-transparent',
};

export function Button({ variant = 'secondary', className = '', as: As = 'button', ...props }) {
  return (
    <As
      {...(As === 'button' ? { type: 'button' } : {})}
      {...props}
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition disabled:opacity-40 ${BUTTON[variant]} ${className}`}
    />
  );
}

/** Segmented control (date presets etc.). */
export function Segmented({ value, options, onChange }) {
  return (
    <div className="inline-flex h-8 items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`h-full rounded px-2.5 text-xs font-medium transition ${
            value === o.value ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
