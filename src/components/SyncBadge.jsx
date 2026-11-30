import { useStore } from '../lib/store.jsx';
import { ui } from './ui/tokens.js';

/** Connection status: live / connecting / offline (entries queued) — plus any entry the server refused. */
export default function SyncBadge() {
  const { state, t, clearRefused } = useStore();
  const { status, pending, refused } = state.sync;

  const look =
    status === 'live'
      ? { dot: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-800 ring-emerald-200' }
      : status === 'offline'
        ? { dot: 'bg-amber-500', pill: 'bg-amber-50 text-amber-900 ring-amber-200' }
        : { dot: 'bg-slate-400', pill: 'bg-slate-100 text-slate-600 ring-slate-200' };
  const label = status === 'offline' && pending ? t.sync.offlinePending(pending) : t.sync[status];

  return (
    <div className="flex items-center gap-2">
      <span className={`${ui.pill} ring-1 ${look.pill}`} role="status" aria-live="polite" title={label}>
        <span className={`size-2 rounded-full ${look.dot} ${status === 'live' ? 'animate-pulse' : ''}`} />
        <span className="hidden max-w-56 truncate whitespace-nowrap 2xl:inline">{label}</span>
      </span>
      {refused.length > 0 && (
        <button
          type="button"
          onClick={clearRefused}
          title={refused.map((r) => `${r.raw || r.id}: ${r.code}`).join('\n')}
          className={`${ui.pill} bg-red-50 text-red-800 ring-1 ring-red-200`}
        >
          ⚠ {t.sync.refused(refused.length)} ✕
        </button>
      )}
    </div>
  );
}
