// Owner PIN gate: the owner pages open only after the PIN is entered once on this device.
// The server checks the same PIN on setup saves, demo reset, wage approvals, backup and restore.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { api, ownerPin, OWNER_LOCKED, DEFAULT_PIN } from '../../lib/sync.js';
import { stockStrings } from '../../lib/i18nStock.js';
import { ui } from '../ui/tokens.js';

export default function OwnerGate({ children }) {
  const { state } = useStore();
  const S = stockStrings(state.lang);
  const [unlocked, setUnlocked] = useState(() => Boolean(ownerPin.get()));
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [defaultPin, setDefaultPin] = useState(false);

  useEffect(() => {
    const lock = () => setUnlocked(false);
    window.addEventListener(OWNER_LOCKED, lock);
    return () => window.removeEventListener(OWNER_LOCKED, lock);
  }, []);
  useEffect(() => {
    if (unlocked) return;
    api.ownerStatus().then((r) => setDefaultPin(Boolean(r.defaultPin))).catch(() => {});
  }, [unlocked]);

  if (unlocked) return children;

  const submit = async (e) => {
    e.preventDefault();
    if (!pin) return;
    setBusy(true);
    setError('');
    try {
      const r = await api.ownerLogin(pin);
      // A server started before the PIN feature has no /api/owner/login (404) and checks no PIN,
      // so the default PIN opens the owner pages; anything else from it means "restart the server".
      const oldServer = r.status === 404 || r.status === 405;
      if (r.ok || (oldServer && pin === DEFAULT_PIN)) {
        ownerPin.set(pin);
        setUnlocked(true);
      } else if (oldServer) setError(S.pinServerOld);
      else if (r.status >= 500) setError(S.pinOffline);
      else setError(r.code === 'too-many' ? S.pinTooMany : S.pinWrong);
    } catch {
      setError(S.pinOffline);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh place-items-center bg-slate-50 px-4">
      <form onSubmit={submit} className={`${ui.card} w-full max-w-sm p-6`}>
        <h1 className={ui.pageTitle}>{S.pinTitle}</h1>
        <p className="mt-1 text-sm text-slate-500">{S.pinHint}</p>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          autoFocus
          maxLength={8}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          aria-label={S.pinTitle}
          className="mt-4 h-14 w-full rounded-md border border-slate-300 px-4 text-center text-3xl tracking-[0.5em] tabular-nums outline-none focus:ring-2 focus:ring-neel-500"
        />
        {error && <p className="mt-2 text-sm font-medium text-red-700">{error}</p>}
        {defaultPin && <p className="mt-2 text-xs text-slate-500">{S.pinDefaultHint}</p>}
        <button type="submit" disabled={busy || pin.length < 4} className={`${ui.btnPrimary} mt-4 h-12 w-full text-base`}>
          {S.unlock}
        </button>
        <Link to="/" className="mt-3 block text-center text-sm text-slate-500 hover:text-slate-800">
          {S.back}
        </Link>
      </form>
    </div>
  );
}
