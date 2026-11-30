import { useStore } from '../lib/store.jsx';

const OPTIONS = [
  { id: 'hi', label: 'हिंदी' },
  { id: 'en', label: 'EN' },
];

export default function LangToggle() {
  const { state, setLang } = useStore();
  return (
    <div className="flex shrink-0 rounded-full bg-slate-100 p-1" role="group" aria-label="Language">
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => setLang(o.id)}
          aria-pressed={state.lang === o.id}
          className={`rounded-full px-3 py-1.5 text-sm font-semibold transition ${
            state.lang === o.id ? 'bg-slate-900 text-white shadow' : 'text-slate-600'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
