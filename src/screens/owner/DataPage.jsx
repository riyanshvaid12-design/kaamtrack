// Owner → Data & PIN: change the owner PIN, lock this device, download a backup, restore one.
import { useEffect, useState } from 'react';
import { joinUi } from '../../lib/i18nJoin.js';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { api, ownerPin } from '../../lib/sync.js';
import { todayInput } from '../../lib/sheets.js';
import { stockStrings } from '../../lib/i18nStock.js';
import { Button, PageHeader } from '../../components/ui/parts.jsx';
import { ui } from '../../components/ui/tokens.js';

function Card({ title, hint, children }) {
  return (
    <section className={`${ui.card} p-4`}>
      <h2 className={ui.cardTitle}>{title}</h2>
      {hint && <p className="mt-0.5 text-[13px] text-slate-500">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** The factory join code new worker phones enter once (separate from the owner PIN). */
function JoinCodeCard() {
  const { state } = useStore();
  const J = joinUi(state.lang);
  const [code, setCode] = useState(null);
  const [next, setNext] = useState('');
  const [note, setNote] = useState(null);
  useEffect(() => {
    api
      .joinCode()
      .then((r) => r.ok && setCode(r.code))
      .catch(() => {});
  }, []);
  const save = async (e) => {
    e.preventDefault();
    if (!/^\d{4,8}$/.test(next)) return setNote({ ok: false, text: J.joinCodeBad });
    try {
      const r = await api.setJoinCode(next);
      if (r.ok) {
        setCode(r.code);
        setNext('');
        setNote({ ok: true, text: J.joinCodeSaved });
      } else setNote({ ok: false, text: J.joinCodeBad });
    } catch {
      setNote({ ok: false, text: J.offline });
    }
  };
  return (
    <Card title={J.joinCodeTitle} hint={J.joinCodeHint}>
      <p className="mb-2 text-lg font-bold tabular-nums tracking-widest text-slate-900">{code ? J.joinCodeNow(code) : '…'}</p>
      <form onSubmit={save} className="flex flex-wrap items-center gap-2">
        <input
          inputMode="numeric"
          maxLength={8}
          value={next}
          onChange={(e) => setNext(e.target.value.replace(/\D/g, ''))}
          placeholder={J.joinCodeNew}
          aria-label={J.joinCodeNew}
          className="h-8 w-48 rounded-md border border-slate-300 px-3 text-sm tabular-nums"
        />
        <Button variant="primary" type="submit">
          {J.joinCodeSave}
        </Button>
      </form>
      {note && <p className={`mt-2 text-sm ${note.ok ? 'text-emerald-700' : 'text-red-700'}`}>{note.text}</p>}
    </Card>
  );
}

export default function DataPage() {
  const { state, t } = useStore();
  const S = stockStrings(state.lang);
  const navigate = useNavigate();
  const [newPin, setNewPin] = useState('');
  const [note, setNote] = useState(null); // { tone, text }
  const [busy, setBusy] = useState(false);
  const say = (tone, text) => setNote({ tone, text });

  const changePin = async (e) => {
    e.preventDefault();
    if (!/^\d{4,8}$/.test(newPin)) return say('error', S.pinBad);
    setBusy(true);
    try {
      const r = await api.changePin(newPin);
      if (r.ok) {
        ownerPin.set(newPin);
        setNewPin('');
        say('ok', S.pinChanged);
      } else say('error', r.code === 'bad-pin' ? S.pinBad : S.failed);
    } catch {
      say('error', S.failed);
    } finally {
      setBusy(false);
    }
  };

  const backup = async () => {
    setBusy(true);
    try {
      const blob = await api.backup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kaamtrack-backup-${todayInput()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      say('error', S.failed);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (file) => {
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return say('error', S.restoreBad);
    }
    if (!data || data.app !== 'kaamtrack' || !data.setup || !Array.isArray(data.ledger)) return say('error', S.restoreBad);
    if (!window.confirm(S.restoreConfirm(data.ledger.length))) return;
    setBusy(true);
    try {
      const r = await api.restore({ setup: data.setup, ledger: data.ledger });
      if (r.ok) say('ok', S.restoreDone(r.events));
      else say('error', r.error ?? S.failed);
    } catch {
      say('error', S.failed);
    } finally {
      setBusy(false);
    }
  };

  const lock = () => {
    ownerPin.clear();
    navigate('/');
  };

  return (
    <>
      <PageHeader title={t.nav.data} description={t.pageDesc.data} />
      {note && (
        <p
          role="status"
          className={`mb-4 rounded-md border px-3 py-2 text-sm ${
            note.tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {note.text}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={S.backupTitle} hint={S.backupHint}>
          <Button variant="primary" disabled={busy} onClick={backup}>
            ⬇ {S.backupNow}
          </Button>
        </Card>
        <Card title={S.restoreTitle} hint={S.restoreHint}>
          <label className={`${ui.btnSecondary} h-8 cursor-pointer px-3 text-[13px]`}>
            ⬆ {S.restorePick}
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                restore(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        </Card>
        <Card title={S.changePin}>
          <form onSubmit={changePin} className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={8}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
              placeholder={S.newPin}
              aria-label={S.newPin}
              className="h-8 w-48 rounded-md border border-slate-300 px-3 text-sm tabular-nums"
            />
            <Button variant="primary" type="submit" disabled={busy}>
              {S.changePin}
            </Button>
          </form>
        </Card>
        <JoinCodeCard />
        <Card title={S.lockDevice} hint={S.lockHint}>
          <Button onClick={lock}>🔒 {S.lockDevice}</Button>
        </Card>
      </div>
    </>
  );
}
