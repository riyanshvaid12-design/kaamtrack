import { useMemo, useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { downloadCsv, formatCell, isNumeric, toCsv, todayInput } from '../../lib/sheets.js';
import { IconDownload, IconPlus, IconSearch, IconSort, IconX } from '../icons.jsx';

// Input that looks like a cell until focused.
export const cellInput =
  'cell-input block h-full w-full min-w-0 bg-transparent px-3 py-1.5 text-[13px] text-slate-800 outline-none placeholder:text-slate-300 focus:bg-white focus:ring-2 focus:ring-inset focus:ring-neel-500';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The one table used everywhere on the owner side.
 *
 * columns: [{ key, label, type: 'text'|'int'|'money'|'pct', width?, group?,
 *             input?: 'text'|'number'|'date'|'select', options?: [{value,label}],
 *             render?: (row) => node }]
 * rows:    objects with a stable `id`; `_flag: 'warn'` highlights a row.
 * total:   (visibleRows) => row   — recomputed after search, so it always matches.
 * getValue:(row, key) => value   — for computed cells (e.g. amount = qty × rate).
 * Editable tables pass onChange(id, key, value); onAdd/onRemove add the row controls.
 */
export default function DataTable({
  title,
  description,
  columns,
  rows,
  total,
  getValue,
  onChange,
  onAdd,
  addLabel,
  onRemove,
  rowActions,
  onRowClick,
  activeRowId,
  exportName,
  emptyText,
  emptyAction,
  toolbarExtra,
  initialQuery = '',
  maxHeight = 'max-h-[calc(100vh-16rem)]',
  searchable = true,
  badge, // e.g. a "read-only" marker shown in the toolbar
  footerNote,
}) {
  const { t } = useStore();
  const [query, setQuery] = useState(initialQuery);
  const [sort, setSort] = useState(null); // { key, dir: 'asc'|'desc' }
  const editable = columns.some((c) => c.input);

  const value = (r, c) => (getValue ? getValue(r, c.key) : r[c.key]);
  // What the user sees (and what CSV/search use): option labels instead of ids.
  const shown = (r, c) => {
    const v = value(r, c);
    return c.options ? (c.options.find((o) => o.value === v)?.label ?? '') : v;
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = q
      ? rows.filter((r) => columns.some((c) => String(shown(r, c) ?? '').toLowerCase().includes(q)))
      : rows;
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      const sign = sort.dir === 'asc' ? 1 : -1;
      list = [...list].sort((a, b) => {
        const x = shown(a, col);
        const y = shown(b, col);
        return sign * (isNumeric(col.type) ? (Number(x) || 0) - (Number(y) || 0) : collator.compare(String(x ?? ''), String(y ?? '')));
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, columns, query, sort, getValue]);

  const totalRow = total && visible.length ? total(visible) : null;

  const toggleSort = (key) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null));

  const exportCsv = () => {
    const out = visible.map((r) => Object.fromEntries(columns.map((c) => [c.key, shown(r, c)])));
    downloadCsv(toCsv({ title, columns, rows: out, total: totalRow }), `kaamtrack-${exportName}-${todayInput()}.csv`);
  };

  const hasActions = Boolean(onRemove || rowActions);
  const colCount = columns.length + 1 + (hasActions ? 1 : 0);
  const align = (c) => (isNumeric(c.type) ? 'text-right' : 'text-left');

  const renderCell = (r, c, i) => {
    if (c.render) return c.bare ? c.render(r) : <div className="px-3 py-1.5">{c.render(r)}</div>;
    if (c.input) {
      const v = r[c.key] ?? '';
      const set = (e) => onChange(r.id, c.key, e.target.value);
      if (c.input === 'select') {
        return (
          <select value={v} onChange={set} aria-label={c.label} className={`${cellInput} cursor-pointer`}>
            <option value="">—</option>
            {c.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        );
      }
      return (
        <input
          type={c.input}
          value={v}
          onChange={set}
          min={c.input === 'number' ? 0 : undefined}
          step="any"
          inputMode={c.input === 'number' ? 'decimal' : undefined}
          aria-label={c.label}
          placeholder={c.placeholder}
          className={`${cellInput} ${isNumeric(c.type) ? 'text-right tabular-nums' : ''}`}
        />
      );
    }
    // Flag cell: a count that should be 0 — shown as a red marker when it isn't.
    if (c.type === 'flag') {
      const v = Number(value(r, c)) || 0;
      return (
        <div className="px-3 py-1 text-right">
          {v ? (
            <span className="inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-red-700 ring-1 ring-red-200">
              ⚑ {v}
            </span>
          ) : (
            <span className="text-slate-300">—</span>
          )}
        </div>
      );
    }
    // Grouped column: show the value only where it changes (only meaningful unsorted).
    const prev = visible[i - 1];
    if (c.group && !sort && prev && shown(prev, c) === shown(r, c)) return null;
    return (
      <div className={`truncate px-3 py-1.5 ${align(c)} ${isNumeric(c.type) ? 'tabular-nums' : ''}`}>
        {formatCell(value(r, c), c.type)}
      </div>
    );
  };

  return (
    <section className="flex min-w-0 flex-col rounded-lg border border-slate-200 bg-white shadow-xs">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2">
        {title && (
          <div className="mr-auto min-w-0 pr-2">
            <h3 className="truncate text-sm font-semibold text-slate-900">{title}</h3>
            {description && <p className="truncate text-xs text-slate-500">{description}</p>}
          </div>
        )}
        {toolbarExtra}
        {badge}
        {searchable && (
        <label className={`relative ${title ? '' : 'mr-auto'}`}>
          <IconSearch className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.table.search}
            className="h-8 w-52 rounded-md border border-slate-200 bg-slate-50 pl-8 pr-7 text-[13px] placeholder:text-slate-400 focus:border-neel-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neel-100"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="clear"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"
            >
              <IconX className="size-3.5" />
            </button>
          )}
        </label>
        )}
        {exportName && (
          <button
            type="button"
            onClick={exportCsv}
            disabled={!visible.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <IconDownload className="size-3.5" />
            {t.table.download}
          </button>
        )}
      </div>

      {/* Grid */}
      <div className={`overflow-auto ${maxHeight}`}>
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead>
            <tr>
              <th className="sticky top-0 z-10 w-10 border-b border-r border-slate-200 bg-slate-50" aria-hidden />
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  className={`sticky top-0 z-10 border-b border-r border-slate-200 bg-slate-50 p-0 font-medium text-slate-600 last:border-r-0 ${c.width ?? ''}`}
                >
                  {editable ? (
                    <div className={`whitespace-nowrap px-3 py-2 ${align(c)}`}>{c.label}</div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleSort(c.key)}
                      className={`group flex w-full items-center gap-1 whitespace-nowrap px-3 py-2 hover:text-slate-900 ${
                        isNumeric(c.type) ? 'flex-row-reverse' : ''
                      }`}
                    >
                      {c.label}
                      <IconSort
                        dir={sort?.key === c.key ? sort.dir : null}
                        className={`size-3 shrink-0 ${sort?.key === c.key ? 'text-neel-600' : 'text-slate-300 group-hover:text-slate-400'}`}
                      />
                    </button>
                  )}
                </th>
              ))}
              {hasActions && <th className="sticky top-0 z-10 w-px border-b border-slate-200 bg-slate-50" aria-hidden />}
            </tr>
          </thead>

          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={colCount} className="px-4 py-10 text-center text-slate-500">
                  <p>{rows.length ? t.table.noMatch : (emptyText ?? t.table.empty)}</p>
                  {!rows.length && emptyAction && <div className="mt-3">{emptyAction}</div>}
                </td>
              </tr>
            )}
            {visible.map((r, i) => {
              const warn = r._flag === 'warn';
              const muted = r._flag === 'muted'; // e.g. reversed ledger entries
              const active = activeRowId != null && r.id === activeRowId;
              const bg = active ? 'bg-neel-50' : warn ? 'bg-amber-50' : i % 2 ? 'bg-slate-50/60' : 'bg-white';
              return (
                <tr
                  key={r.id ?? i}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  className={`group ${bg} ${muted ? 'text-slate-400 [&_td]:text-slate-400' : ''} ${onRowClick ? 'cursor-pointer' : ''} hover:bg-neel-50/50`}
                >
                  <td
                    className={`w-10 border-b border-r border-slate-200 text-center text-[11px] tabular-nums ${
                      active ? 'bg-neel-600 font-semibold text-white' : warn ? 'text-amber-600' : 'text-slate-400'
                    }`}
                  >
                    {warn && !active ? '▲' : i + 1}
                  </td>
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={`h-8 border-b border-r border-slate-100 p-0 text-slate-700 last:border-r-0 ${
                        c.input ? '' : c.group ? 'font-medium text-slate-900' : ''
                      } ${warn && c.key === 'waiting' ? 'font-semibold text-amber-700' : ''} ${c.width ?? ''}`}
                    >
                      {renderCell(r, c, i)}
                    </td>
                  ))}
                  {hasActions && (
                    <td className="whitespace-nowrap border-b border-slate-100 px-1 text-right">
                      {rowActions?.(r, i)}
                      {onRemove && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemove(r);
                          }}
                          aria-label={t.remove}
                          title={t.remove}
                          className="rounded p-1 text-slate-300 transition hover:bg-red-50 hover:text-red-600 group-hover:text-slate-500"
                        >
                          <IconX className="size-3.5" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>

          {totalRow && (
            <tfoot>
              <tr>
                <td className="sticky bottom-0 border-t border-r border-slate-300 bg-slate-100" />
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={`sticky bottom-0 whitespace-nowrap border-t border-r border-slate-300 bg-slate-100 px-3 py-2 font-semibold text-slate-900 last:border-r-0 ${align(c)} ${
                      isNumeric(c.type) ? 'tabular-nums' : ''
                    }`}
                  >
                    {formatCell(totalRow[c.key], c.type)}
                  </td>
                ))}
                {hasActions && <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100" />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-3 py-1.5 text-xs text-slate-500">
        {onAdd ? (
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 font-medium text-neel-600 hover:bg-neel-50"
          >
            <IconPlus className="size-3.5" />
            {addLabel}
          </button>
        ) : (
          <span>{footerNote}</span>
        )}
        <span className="shrink-0 tabular-nums">{t.table.rows(visible.length)}</span>
      </div>
    </section>
  );
}
