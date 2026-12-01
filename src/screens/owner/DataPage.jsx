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
import { SummaryTimeField } from '../../components/owner/EveningSummary.jsx';

function Card({ title, hint, children }) {
  return (
    <section className={`${ui.card} p-4`}>
      <h2 className={ui.cardTitle}>{title}</h2>
      {hint && <p className="mt-0.5 text-[13px] text-slate-500">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const TG = {
  hi: {
    title: 'Telegram पर सूचना (सिर्फ़ मालिक)',
    hint: 'शाम का सारांश, मंज़ूरी के इंतज़ार में नए कारीगर, और जाँचनी वाली ख़रीद — सीधे आपके Telegram पर।',
    off: 'अभी बंद है। Railway के Variables में TELEGRAM_BOT_TOKEN डालिए (बॉट @BotFather से बनता है), फिर यह पेज दोबारा खोलिए।',
    connect: 'Telegram जोड़ें',
    openLink: 'Telegram खोलिए और Start दबाइए',
    waiting: 'Start दबाने के बाद “जाँचें” दबाइए (10 मिनट तक मान्य)।',
    check: 'जाँचें',
    connected: 'जुड़ा हुआ है ✅',
    test: 'टेस्ट सूचना भेजें',
    sent: 'भेज दी — Telegram देखिए।',
    failed: 'नहीं हो पाया। दोबारा कोशिश कीजिए।',
    disconnect: 'हटाएँ',
  },
  en: {
    title: 'Telegram alerts (owner only)',
    hint: 'Evening summary, new workers waiting for approval, and purchases to check — straight to your Telegram.',
    off: 'Off for now. Add TELEGRAM_BOT_TOKEN in Railway Variables (create the bot with @BotFather), then reopen this page.',
    connect: 'Connect Telegram',
    openLink: 'Open Telegram and tap Start',
    waiting: 'After tapping Start, press “Check” (the link works for 10 minutes).',
    check: 'Check',
    connected: 'Connected ✅',
    test: 'Send a test alert',
    sent: 'Sent — check Telegram.',
    failed: 'That did not work. Please try again.',
    disconnect: 'Disconnect',
  },
};

/** Owner-only Telegram alerts: connect once with a t.me link (server/telegram.js). */
function TelegramCard() {
  const { state } = useStore();
  const T = TG[state.lang === 'en' ? 'en' : 'hi'];
  const [info, setInfo] = useState(null);
  const [link, setLink] = useState(null);
  const [note, setNote] = useState(null);
  const load = () =>
    api
      .telegram()
      .then((r) => r.ok && setInfo(r))
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);
  const run = async (fn, okText) => {
    setNote(null);
    try {
      const r = await fn();
      if (!r.ok) return setNote({ ok: false, text: T.failed });
      if (r.link) setLink(r.link);
      if (okText) setNote({ ok: true, text: okText });
      load();
    } catch {
      setNote({ ok: false, text: T.failed });
    }
  };
  if (!info) return null;
  return (
    <Card title={T.title} hint={T.hint}>
      {!info.enabled ? (
        <p className="text-sm text-slate-600">{T.off}</p>
      ) : info.connected ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-emerald-700">{T.connected}</span>
          <Button variant="primary" onClick={() => run(api.telegramTest, T.sent)}>
            {T.test}
          </Button>
          {!info.fromEnv && <Button onClick={() => run(api.telegramDisconnect)}>{T.disconnect}</Button>}
        </div>
      ) : link ? (
        <div className="space-y-2">
          <a href={link} target="_blank" rel="noreferrer" className="inline-block rounded-md bg-sky-600 px-3 py-2 text-sm font-semibold text-white">
            {T.openLink}
          </a>
          <p className="text-sm text-slate-600">{T.waiting}</p>
          <Button onClick={load}>{T.check}</Button>
        </div>
      ) : (
        <Button variant="primary" onClick={() => run(api.telegramConnect)}>
          {T.connect}
        </Button>
      )}
      {note && <p className={`mt-2 text-sm ${note.ok ? 'text-emerald-700' : 'text-red-700'}`}>{note.text}</p>}
      {/* The daily summary goes to Telegram by itself at this time. */}
      <div className="mt-3 border-t border-slate-100 pt-3">
        <SummaryTimeField />
      </div>
    </Card>
  );
}

/** The factory join code new worker phones enter once (separate from the owner PIN). */
/** Every voice attempt the server saw: what Whisper wrote, how long it took, and why one failed. */
function VoiceLogCard() {
  const { state } = useStore();
  const en = state.lang === 'en';
  const [log, setLog] = useState(null);
  const [aiTest, setAiTest] = useState(null);
  const testAi = async () => {
    setAiTest({ busy: true });
    try {
      setAiTest(await api.aiTest());
    } catch {
      setAiTest({ ok: false });
    }
  };
  const load = async () => {
    try {
      setLog(await api.voiceLog());
    } catch {
      setLog({ ok: false });
    }
  };
  useEffect(() => {
    load();
  }, []);
  const rows = log?.entries ?? [];
  const tone = (k) => (k === 'heard' ? 'text-emerald-700' : k === 'empty' || k === 'discarded' ? 'text-slate-500' : 'text-red-700');
  return (
    <Card
      title={en ? 'Voice log' : 'आवाज़ की जाँच (वॉइस लॉग)'}
      hint={
        en
          ? `Every recording the server got, newest first: what Whisper wrote and how long it took. ${log?.model ? `Model: ${log.model}.` : ''}`
          : `सर्वर तक पहुँची हर रिकॉर्डिंग, नई सबसे ऊपर: Whisper ने क्या लिखा और कितना समय लगा। ${log?.model ? `मॉडल: ${log.model}।` : ''}`
      }
    >
      <div className="flex flex-wrap gap-2">
        <Button onClick={load}>{en ? 'Refresh' : 'फिर से देखें'}</Button>
        <Button onClick={testAi} disabled={aiTest?.busy}>{aiTest?.busy ? '…' : en ? 'Test AI brains' : 'AI दिमाग़ जाँचें'}</Button>
      </div>
      {aiTest && !aiTest.busy && (
        <ul className="mt-2 space-y-0.5 text-xs">
          {!aiTest.ok && <li className="text-red-700">{en ? 'Test failed to run.' : 'जाँच नहीं हो सकी।'}</li>}
          {(aiTest.results ?? []).map((x) => (
            <li key={x.id} className={`break-words ${x.ok ? 'text-emerald-700' : 'text-red-700'}`}>
              {x.ok ? '✓' : '✗'} <b>{x.id}</b>
              {x.model ? ` (${x.model})` : ''} {x.ms} ms{x.ok ? '' : ` — ${x.status ?? ''} ${x.why ?? ''}`}
            </li>
          ))}
        </ul>
      )}
      {log?.brain?.length > 0 && (
        <p className="mt-2 text-xs text-slate-600">
          {en ? 'AI brain order: ' : 'AI दिमाग़ का क्रम: '}
          <b>{log.brain.join(' → ')}</b>
        </p>
      )}
      {log?.ai?.length > 0 && (
        <p className="mt-1 text-xs text-slate-500">
          {en ? 'Last AI answers: ' : 'पिछले AI जवाब: '}
          {log.ai
            .slice(0, 8)
            .map((a) => `${a.provider ?? '✗'} ${a.ms} ms${a.ok ? '' : ` (${a.code})`}${a.resting?.length ? ` [${en ? 'resting' : 'आराम पर'}: ${a.resting.join(', ')}]` : ''}`)
            .join(' · ')}
        </p>
      )}
      {log?.ai?.some((a) => a.fails?.length) && (
        <p className="mt-1 break-words text-xs text-red-700">
          {en ? 'Last AI failure: ' : 'पिछली AI गड़बड़ी: '}
          {log.ai.find((a) => a.fails?.length).fails.join(' · ')}
        </p>
      )}
      {log && !log.ok && <p className="mt-2 text-xs text-red-700">{en ? 'Could not load the log.' : 'लॉग नहीं खुल सका।'}</p>}
      {log?.ok && !rows.length && <p className="mt-2 text-xs text-slate-500">{en ? 'Nothing yet — speak into any mic, then refresh.' : 'अभी कुछ नहीं — कोई भी माइक बोलकर फिर देखें।'}</p>}
      {rows.length > 0 && (
        <ul className="mt-2 max-h-80 space-y-1 overflow-auto text-xs">
          {rows.slice(0, 40).map((e, i) => (
            <li key={i} className="rounded border border-slate-100 px-2 py-1">
              <span className="tabular-nums text-slate-400">{String(e.at).slice(11, 19)}</span> <b className={tone(e.kind)}>{e.kind}</b>{' '}
              <span className="text-slate-500">{e.who}</span>
              {e.ms != null && <span className="text-slate-500"> · {e.ms} ms</span>}
              {e.openMs != null && <span className="text-slate-400"> · mic {e.openMs} ms</span>}
              {e.clipMs != null && <span className="text-slate-400"> · clip {(e.clipMs / 1000).toFixed(1)} s</span>}
              {e.level != null && <span className="text-slate-400"> · level {e.level}</span>}
              {e.code && <span className="text-red-700"> · {e.code}</span>}
              {e.reason && <span className="text-amber-800"> · {e.reason}</span>}
              {e.text != null && <div className="text-[13px] text-slate-900">“{e.text}”</div>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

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

  const saveBlob = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const excel = async (range) => {
    setBusy(true);
    try {
      saveBlob(await api.workbook(range, state.lang), `kaamtrack-${range}-${todayInput()}.xlsx`);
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
        <Card
          title={state.lang === 'en' ? 'Excel workbook' : 'एक्सेल वर्कबुक'}
          hint={
            state.lang === 'en'
              ? 'Everything in one file, a tab each: Orders, Production, Stock, Sales, Purchases, Raw material, Wages, Quality, Audit.'
              : 'सब कुछ एक फ़ाइल में, हर शीट अलग टैब: ऑर्डर, उत्पादन, स्टॉक, बिक्री, ख़रीद, कच्चा माल, मज़दूरी, क्वालिटी, ऑडिट।'
          }
        >
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy} onClick={() => excel('month')}>
              ⬇ {state.lang === 'en' ? 'This month' : 'इस महीने की'}
            </Button>
            <Button disabled={busy} onClick={() => excel('week')}>
              {state.lang === 'en' ? 'This week' : 'इस हफ़्ते की'}
            </Button>
            <Button disabled={busy} onClick={() => excel('all')}>
              {state.lang === 'en' ? 'Everything' : 'पूरा हिसाब'}
            </Button>
          </div>
        </Card>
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
        <TelegramCard />
        <VoiceLogCard />
        <Card title={S.lockDevice} hint={S.lockHint}>
          <Button onClick={lock}>🔒 {S.lockDevice}</Button>
        </Card>
      </div>
    </>
  );
}
