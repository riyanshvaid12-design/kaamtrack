import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../lib/store.jsx';
import { localName } from '../../lib/i18n.js';
import { IconBox, IconIdCard, IconSearch } from '../icons.jsx';
import { allPages } from './nav.js';

/** Jump-to search across pages, products and workers. Press "/" to focus. */
export default function GlobalSearch() {
  const { state, t } = useStore();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef(null);

  // "/" focuses search from anywhere that isn't a text field.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || /input|textarea|select/i.test(document.activeElement?.tagName)) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hit = (...xs) => xs.some((x) => String(x ?? '').toLowerCase().includes(q));
    const pages = allPages(t)
      .filter((p) => hit(p.label, p.section))
      .map((p) => ({ id: `page:${p.to}`, label: p.label, sub: p.section, to: p.to, icon: p.icon }));
    const products = state.products
      .filter((p) => hit(p.name?.hi, p.name?.en))
      .map((p) => ({
        id: `product:${p.id}`,
        label: localName(p, state.lang) || t.untitled,
        sub: `${p.stages.length} ${t.stagesCol} · ${p.targetQty} ${t.pieces}`,
        to: `/owner/setup/products?product=${p.id}`,
        icon: IconBox,
      }));
    const workers = state.workers
      .filter((w) => hit(w.id, w.name?.hi, w.name?.en))
      .map((w) => ({
        id: `worker:${w.id}`,
        label: localName(w, state.lang) || `#${w.id}`,
        sub: `#${w.id}`,
        to: `/owner/workers?q=${encodeURIComponent(localName(w, state.lang) || w.id)}`,
        icon: IconIdCard,
      }));
    return [
      { key: 'pages', items: pages },
      { key: 'products', items: products },
      { key: 'workers', items: workers },
    ].filter((g) => g.items.length);
  }, [query, state, t]);

  const flat = groups.flatMap((g) => g.items);
  const go = (item) => {
    if (!item) return;
    navigate(item.to);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === 'Enter') {
      go(flat[cursor]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  return (
    <div className="relative w-full max-w-md">
      <IconSearch className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setCursor(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
        placeholder={t.searchPlaceholder}
        aria-label={t.searchPlaceholder}
        className="h-9 w-full rounded-md border border-slate-200 bg-slate-50 pl-9 pr-10 text-[13px] placeholder:text-slate-400 focus:border-neel-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neel-100"
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-400 sm:block">
        /
      </kbd>

      {open && query.trim() && (
        <div className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-96 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {!flat.length && <p className="px-3 py-6 text-center text-[13px] text-slate-500">{t.noResults}</p>}
          {groups.map((g) => (
            <div key={g.key} className="py-1">
              <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {t.searchGroups[g.key]}
              </p>
              {g.items.map((item) => {
                const index = flat.indexOf(item);
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => go(item)}
                    onMouseEnter={() => setCursor(index)}
                    className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[13px] ${
                      index === cursor ? 'bg-neel-50 text-neel-900' : 'text-slate-700'
                    }`}
                  >
                    <Icon className="size-4 shrink-0 text-slate-400" />
                    <span className="truncate font-medium">{item.label}</span>
                    <span className="ml-auto shrink-0 text-xs text-slate-400">{item.sub}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
