// KaamTrack design system — the ONE source of visual decisions for every screen.
// Neutral slate + a textile palette (neel indigo, mor teal, kesar saffron, rani maroon), compact enterprise spacing, tabular numbers.
// Worker and owner screens both build from these tokens, so they cannot drift apart.

export const ui = {
  // Surfaces
  page: 'min-h-dvh bg-slate-50 text-slate-900',
  topbar: 'flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 lg:px-6',
  card: 'rounded-lg border border-slate-200 bg-white shadow-xs',
  cardHeader: 'flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3',
  cardBody: 'p-4',

  // Type
  pageTitle: 'text-xl font-semibold tracking-tight text-slate-900',
  cardTitle: 'text-sm font-semibold text-slate-900',
  label: 'text-[11px] font-semibold uppercase tracking-wider text-slate-500',
  muted: 'text-[13px] text-slate-500',
  num: 'tabular-nums',

  // Brand mark
  logo: 'grid size-7 shrink-0 place-items-center rounded-md bg-gradient-to-br from-neel-700 to-neel-900 text-sm font-bold text-kesar-300 shadow-xs ring-1 ring-neel-950/20',

  // Controls
  btnPrimary:
    'inline-flex items-center justify-center gap-2 rounded-md border border-neel-700 bg-neel-700 font-semibold text-white shadow-xs transition hover:bg-neel-800 disabled:border-slate-300 disabled:bg-slate-300',
  btnSecondary:
    'inline-flex items-center justify-center gap-2 rounded-md border border-slate-200 bg-white font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:opacity-40',
  btnSuccess:
    'inline-flex items-center justify-center gap-2 rounded-md border border-emerald-600 bg-emerald-600 font-semibold text-white shadow-xs transition hover:bg-emerald-700',
  segmented: 'grid gap-1 rounded-md border border-slate-200 bg-slate-100 p-1',
  segment: (on) =>
    `flex items-center justify-center gap-2 rounded font-semibold transition ${
      on ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-800'
    }`,
  choice: (on) =>
    `rounded-md border px-3 py-2 font-semibold transition active:scale-[0.98] ${
      on ? 'border-mor-600 bg-mor-600 text-white shadow-xs' : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
    }`,

  // Status
  pill: 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold',
  tone: {
    info: 'border-slate-200 bg-slate-50 text-slate-800',
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    warn: 'border-amber-200 bg-amber-50 text-amber-950',
    error: 'border-red-200 bg-red-50 text-red-900',
    active: 'border-kesar-300 bg-kesar-50 ring-4 ring-kesar-100',
  },
};
