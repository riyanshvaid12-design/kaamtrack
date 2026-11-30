// "Open on a worker's phone": a QR code of this computer's Wi-Fi address (https, so the phone mic works).
// The worker scans it once, picks their name, and the phone stays theirs until they log out.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import qrcode from '../../lib/vendor/qrcode.js';
import { IconX } from '../icons.jsx';
import { ui } from '../ui/tokens.js';

const COPY = {
  hi: {
    button: 'फ़ोन पर खोलें',
    title: 'कारीगर के फ़ोन पर खोलें',
    steps: [
      'फ़ोन और यह कंप्यूटर एक ही Wi-Fi पर हों।',
      'फ़ोन के कैमरे से यह QR स्कैन करें (Chrome में खुलेगा)।',
      '“Advanced → Proceed” दबाकर एक बार सर्टिफ़िकेट मान लें — तभी माइक चलेगा।',
      'अपना नाम चुनें। फ़ोन उसी कारीगर का रहेगा। Chrome मेनू → “Add to Home screen” से ऐप बना लें।',
    ],
    noLan: 'इस कंप्यूटर का Wi-Fi पता नहीं मिला। Docker में हों तो LAN_IP=<Wi-Fi IP> के साथ चलाइए।',
    loading: 'पता ढूँढ रहे हैं…',
    other: 'दूसरा पता',
    mic: 'माइक के लिए https ज़रूरी है',
  },
  en: {
    button: 'Open on phone',
    title: "Open on a worker's phone",
    steps: [
      'Phone and this computer on the same Wi-Fi.',
      'Scan this QR with the phone camera (opens in Chrome).',
      'Tap “Advanced → Proceed” once to accept the certificate — needed for the mic.',
      'Pick your name. The phone stays yours. Chrome menu → “Add to Home screen” makes it an app.',
    ],
    noLan: "Couldn't find this computer's Wi-Fi address. In Docker, start with LAN_IP=<Wi-Fi IP>.",
    loading: 'Finding the address…',
    other: 'Other address',
    mic: 'The mic needs https',
  },
};

function Qr({ text }) {
  const svg = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }, [text]);
  return <div className="size-56 [&>svg]:size-full" role="img" aria-label={text} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function PhoneQrDialog({ onClose }) {
  const { state } = useStore();
  const c = COPY[state.lang] ?? COPY.hi;
  const [lan, setLan] = useState(null);
  const [pick, setPick] = useState(0);

  useEffect(() => {
    let live = true;
    fetch('/api/lan', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => live && setLan(d))
      .catch(() => live && setLan({ https: [], http: [] }));
    return () => {
      live = false;
    };
  }, []);

  const urls = (lan?.https?.length ? lan.https : (lan?.http ?? [])).map((u) => `${u}/worker`);
  const url = urls[pick] ?? urls[0];

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={c.title}>
      <button type="button" aria-label="close" className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className={`${ui.card} relative w-full max-w-lg p-5`}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold text-slate-900">{c.title}</h2>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" aria-label="close">
            <IconX className="size-5" />
          </button>
        </div>
        <div className="mt-4 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          <div className="grid shrink-0 place-items-center rounded-lg border border-slate-200 bg-white p-2">
            {lan == null ? (
              <p className="grid size-56 place-items-center text-sm text-slate-500">{c.loading}</p>
            ) : url ? (
              <Qr text={url} />
            ) : (
              <p className="grid size-56 place-items-center p-4 text-center text-sm text-amber-800">{c.noLan}</p>
            )}
          </div>
          <div className="min-w-0 flex-1">
            {url && <p className="break-all rounded-md bg-slate-50 px-2 py-1.5 font-mono text-sm text-slate-800">{url}</p>}
            {urls.length > 1 && (
              <button type="button" onClick={() => setPick((pick + 1) % urls.length)} className="mt-1 text-xs font-semibold text-neel-700 hover:underline">
                {c.other} ({pick + 1}/{urls.length})
              </button>
            )}
            {url && !url.startsWith('https') && <p className="mt-1 text-xs font-semibold text-amber-700">{c.mic}</p>}
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
              {c.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Top-bar button that opens the QR dialog. */
export default function PhoneQrButton() {
  const { state } = useStore();
  const c = COPY[state.lang] ?? COPY.hi;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={c.button}
        className="hidden h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-mor-200 bg-mor-50 px-2.5 text-[13px] font-semibold text-mor-800 hover:bg-mor-100 sm:inline-flex"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4" aria-hidden>
          <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
          <path d="M11 18.5h2" strokeLinecap="round" />
        </svg>
        <span className="hidden 2xl:inline">{c.button}</span>
      </button>
      {open && <PhoneQrDialog onClose={() => setOpen(false)} />}
    </>
  );
}
