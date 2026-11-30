import { Link, Navigate } from 'react-router-dom';
import { lockedWorker, onPhone } from '../lib/workerLock.js';
import { useStore } from '../lib/store.jsx';
import LangToggle from '../components/LangToggle.jsx';

// Landing-page copy lives here: it's only used on this screen.
const COPY = {
  hi: {
    tagline: 'आवाज़ से चलने वाला उत्पादन ट्रैकर',
    heading: 'बोलिए, और काम दर्ज।',
    description:
      'आवाज़ से फैक्ट्री का पूरा काम ट्रैक करें। कारीगर सिर्फ बोलते हैं — कितने पीस, कौन सा स्टेज — और मालिक को लाइव हिसाब मिलता है।',
    choose: 'शुरू करने के लिए चुनिए',
    workerSub: 'आवाज़ से काम दर्ज करें',
    ownerSub: 'लाइव डैशबोर्ड देखें',
    steps: [
      { title: 'बोलिए', text: '“12 नंबर, कटाई, 100 पीस”' },
      { title: 'दर्ज', text: 'जाँच कर के रिकॉर्ड में जुड़ता है' },
      { title: 'लाइव हिसाब', text: 'हर स्टेज, हर कारीगर, मज़दूरी' },
    ],
    footer: 'बिना टाइपिंग · हिंदी और English · कोई खाता नहीं चाहिए',
  },
  en: {
    tagline: 'Voice-first production tracking',
    heading: 'Just speak. It’s logged.',
    description:
      'Track your whole factory floor by voice. Workers simply say how many pieces they finished and at which stage — the owner gets a live account.',
    choose: 'Choose how you want to start',
    workerSub: 'Log your work by voice',
    ownerSub: 'See the live dashboard',
    steps: [
      { title: 'Speak', text: '“ID 12, cutting, 100 pieces”' },
      { title: 'Logged', text: 'Checked, then added to the record' },
      { title: 'Live tracking', text: 'Every stage, every worker, wages' },
    ],
    footer: 'No typing · Hindi & English · No sign-up needed',
  },
};

// ---------- icons (inline, stroke = currentColor) ----------
const Svg = ({ children, className = 'size-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    {children}
  </svg>
);
const WorkerIcon = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="7" r="3.5" />
    <path d="M5 21v-1.5A5.5 5.5 0 0 1 10.5 14h3a5.5 5.5 0 0 1 5.5 5.5V21" />
    <path d="M8.5 6.2c.9-1.6 2-2.2 3.5-2.2s2.6.6 3.5 2.2" />
  </Svg>
);
const OwnerIcon = (p) => (
  <Svg {...p}>
    <path d="M3 3v18h18" />
    <rect x="7" y="12" width="3" height="6" rx="1" />
    <rect x="12" y="8" width="3" height="10" rx="1" />
    <rect x="17" y="5" width="3" height="13" rx="1" />
  </Svg>
);
const MicIcon = (p) => (
  <Svg {...p}>
    <rect x="9" y="2.5" width="6" height="11.5" rx="3" />
    <path d="M5 10.5a7 7 0 0 0 14 0M12 17.5V21" />
  </Svg>
);
const CheckIcon = (p) => (
  <Svg {...p}>
    <rect x="4" y="3" width="16" height="18" rx="2.5" />
    <path d="m8.5 12.5 2.5 2.5 4.5-5" />
  </Svg>
);
const PulseIcon = (p) => (
  <Svg {...p}>
    <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
  </Svg>
);
const Arrow = (p) => (
  <Svg {...p}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Svg>
);

// Each role has its own colour: worker = mor (peacock teal), owner = neel (indigo dye).
const ROLE_TONE = {
  mor: {
    card: 'bg-mor-100/40 shadow-[0_10px_40px_-12px_rgba(15,125,114,0.35)] hover:bg-mor-50/80 hover:shadow-[0_20px_50px_-12px_rgba(15,125,114,0.45)] focus-visible:ring-mor-400/60',
    icon: 'bg-gradient-to-br from-mor-500 to-mor-700 text-white ring-mor-200',
    cta: 'bg-mor-600 text-white ring-mor-700/20 group-hover:bg-mor-700',
  },
  neel: {
    card: 'bg-neel-100/40 shadow-[0_10px_40px_-12px_rgba(44,58,130,0.35)] hover:bg-neel-50/80 hover:shadow-[0_20px_50px_-12px_rgba(44,58,130,0.45)] focus-visible:ring-neel-400/60',
    icon: 'bg-gradient-to-br from-neel-600 to-neel-900 text-kesar-300 ring-neel-200',
    cta: 'bg-neel-700 text-white ring-neel-800/20 group-hover:bg-neel-800',
  },
};

/** A large square frosted-glass role card. */
function RoleCard({ to, icon, hi, en, sub, primaryLang, tone = 'neel' }) {
  const look = ROLE_TONE[tone];
  const main = primaryLang === 'en' ? en : hi;
  const second = primaryLang === 'en' ? hi : en;
  return (
    <Link
      to={to}
      className={`group relative flex aspect-square w-full max-w-[19rem] flex-col items-center justify-center gap-5 rounded-3xl border border-white/70 p-8 text-center backdrop-blur-xl transition duration-300 hover:-translate-y-1.5 focus:outline-none focus-visible:ring-4 active:translate-y-0 ${look.card}`}
    >
      {/* glass sheen */}
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-3xl bg-gradient-to-br from-white/50 via-white/0 to-white/0" />
      <span className={`relative grid size-24 place-items-center rounded-2xl shadow-md ring-4 transition duration-300 group-hover:scale-105 ${look.icon}`}>
        {icon}
      </span>
      <span className="relative flex flex-col gap-1">
        <span className="text-3xl font-bold leading-tight text-slate-900">{main}</span>
        <span className="text-lg font-medium text-slate-600">{second}</span>
      </span>
      <span className={`relative inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-base font-semibold shadow-sm ring-1 transition ${look.cta}`}>
        {sub}
        <Arrow className="size-4 transition group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

export default function HomeScreen() {
  const { state } = useStore();
  // A phone that belongs to a worker always opens straight to their screen (until they log out).
  // (Phones and installed apps only — a desktop is the owner's place, so it keeps this page.)
  if (lockedWorker() != null && onPhone()) return <Navigate to="/worker" replace />;
  const lang = state.lang;
  const c = COPY[lang];
  const stepIcons = [MicIcon, CheckIcon, PulseIcon];
  // Speak = saffron, Logged = peacock, Live = rani — one colour per step.
  const stepTones = [
    ['bg-kesar-500', 'text-kesar-600'],
    ['bg-mor-600', 'text-mor-600'],
    ['bg-rani-600', 'text-rani-600'],
  ];

  return (
    <div className="relative min-h-dvh w-full overflow-hidden bg-gradient-to-b from-kesar-50 via-white to-neel-50 text-slate-900">
      {/* Soft background shapes — they give the glass something to blur. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 top-24 size-[28rem] rounded-full bg-mor-200/40 blur-3xl" />
        <div className="absolute -right-20 top-1/3 size-[26rem] rounded-full bg-neel-200/45 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 size-[22rem] rounded-full bg-kesar-200/40 blur-3xl" />
      </div>

      <div className="relative mx-auto flex min-h-dvh max-w-7xl flex-col px-5 sm:px-8 lg:px-12">
        {/* Top bar */}
        <header className="flex items-center justify-between py-5">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-neel-700 to-neel-900 text-lg font-bold text-kesar-300 shadow-md">
              K
            </span>
            <span className="text-xl font-bold tracking-tight">KaamTrack</span>
          </div>
          <LangToggle />
        </header>

        <main className="flex flex-1 flex-col items-center justify-center gap-12 py-8 lg:gap-14">
          {/* Hero */}
          <section className="max-w-3xl text-center">
            <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/80 bg-white/60 px-4 py-1.5 text-sm font-semibold text-rani-700 shadow-sm backdrop-blur">
              <MicIcon className="size-4" />
              {c.tagline}
            </p>
            <h1 className="text-4xl font-extrabold leading-tight tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
              {c.heading}
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-slate-700 sm:text-xl">
              {c.description}
            </p>
          </section>

          {/* The two role cards */}
          <section className="flex w-full flex-col items-center gap-4">
            <p className="text-base font-semibold text-slate-500">{c.choose}</p>
            <div className="grid w-full max-w-[42rem] grid-cols-1 justify-items-center gap-6 sm:grid-cols-2 sm:gap-8">
              <RoleCard
                to="/worker"
                icon={<WorkerIcon className="size-12" />}
                hi="मैं कारीगर हूँ"
                en="I'm a Worker"
                sub={c.workerSub}
                primaryLang={lang}
                tone="mor"
              />
              <RoleCard
                to="/owner"
                icon={<OwnerIcon className="size-12" />}
                hi="मैं मालिक हूँ"
                en="I'm the Owner"
                sub={c.ownerSub}
                primaryLang={lang}
                tone="neel"
              />
            </div>
          </section>

          {/* How it works */}
          <section className="w-full max-w-4xl">
            <ol className="grid gap-3 sm:grid-cols-3 sm:gap-4">
              {c.steps.map((s, i) => {
                const Icon = stepIcons[i];
                return (
                  <li
                    key={s.title}
                    className="relative flex items-center gap-4 rounded-2xl border border-white/70 bg-white/50 p-4 backdrop-blur"
                  >
                    <span className={`grid size-12 shrink-0 place-items-center rounded-xl ${stepTones[i][0]} text-white shadow-sm`}>
                      <Icon className="size-6" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-lg font-bold text-slate-900">
                        <span className={`mr-1.5 ${stepTones[i][1]}`}>{i + 1}.</span>
                        {s.title}
                      </span>
                      <span className="block text-sm text-slate-600">{s.text}</span>
                    </span>
                    {i < c.steps.length - 1 && (
                      <Arrow className="absolute -right-3.5 top-1/2 z-10 hidden size-5 -translate-y-1/2 text-slate-400 sm:block" />
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        </main>

        <footer className="pb-6 text-center text-sm text-slate-500">{c.footer}</footer>
      </div>
    </div>
  );
}
