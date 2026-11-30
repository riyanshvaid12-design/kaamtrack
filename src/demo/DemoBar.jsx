// Small floating bar shown on every page while demo mode is on, so nobody mistakes demo data
// for real data. Hidden on /demo itself (that page has its own controls).
import { Link, useLocation } from 'react-router-dom';
import { useStore } from '../lib/store.jsx';
import { exitDemo } from './mode.js';

export default function DemoBar() {
  const { pathname } = useLocation();
  const { resetDemo } = useStore();
  if (pathname.startsWith('/demo')) return null;
  return (
    <div className="fixed bottom-3 left-3 z-50 flex items-center gap-1 rounded-full border border-kesar-300 bg-kesar-50/95 py-1 pl-3 pr-1 text-xs font-semibold text-kesar-900 shadow-lg backdrop-blur">
      <span title="Demo data lives only in this browser; the real data on the server is untouched.">डेमो डेटा · Demo data</span>
      <Link to="/demo" className="rounded-full bg-kesar-400 px-2.5 py-1 text-kesar-950 hover:bg-kesar-300">
        ▶ Voice demo
      </Link>
      <button type="button" onClick={() => resetDemo()} className="rounded-full px-2 py-1 hover:bg-kesar-100" title="Rebuild the demo factory">
        ⟲ Reset
      </button>
      <button type="button" onClick={exitDemo} className="rounded-full px-2 py-1 hover:bg-kesar-100">
        ✕ Exit
      </button>
    </div>
  );
}
