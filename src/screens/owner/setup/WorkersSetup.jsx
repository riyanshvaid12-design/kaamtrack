import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../../../lib/store.jsx';
import { localName } from '../../../lib/i18n.js';
import DataTable, { cellInput } from '../../../components/ui/DataTable.jsx';
import { Button } from '../../../components/ui/parts.jsx';
import SetupStepper from './SetupStepper.jsx';
import { IconLock } from '../../../components/icons.jsx';
import { joinUi } from '../../../lib/i18nJoin.js';
import { ROLES, isPending, isRejected, roleOf, stagesText } from '../../../lib/workerJoin.js';

/** ID cell: edits locally, commits on blur only if it's a unique whole number. */
function IdCell({ worker, onError }) {
  const { state, t, updateWorker } = useStore();
  const [value, setValue] = useState(String(worker.id));
  // The ledger is append-only, so a worker's ID is frozen once they have entries.
  // A worker who signed up on their phone is locked too: that phone knows them by this ID.
  const locked = state.ledger.some((e) => e.workerId === worker.id) || Boolean(worker.joinedAt);
  if (locked) {
    return (
      <span title={t.idLocked} className="flex h-full items-center justify-end gap-1.5 px-3 py-1.5 font-semibold tabular-nums text-slate-700">
        <IconLock className="size-3 text-slate-400" />
        {worker.id}
      </span>
    );
  }

  const commit = () => {
    const id = Number(value);
    if (id === worker.id) return;
    if (!Number.isInteger(id) || id <= 0) onError(t.idInvalid);
    else if (state.workers.some((w) => w.id === id)) onError(t.idTaken);
    else {
      onError('');
      updateWorker(worker.id, { id });
      return;
    }
    setValue(String(worker.id)); // revert
  };

  return (
    <input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      inputMode="numeric"
      aria-label={t.workerId}
      className={`${cellInput} text-right font-semibold tabular-nums`}
    />
  );
}

export default function WorkersSetup() {
  const { state, t, addWorker, updateWorker, removeWorker, approveWorker } = useStore();
  const { workers, lang } = state;
  const J = joinUi(lang);
  const [error, setError] = useState('');

  const columns = [
    {
      key: 'id',
      label: t.workerId,
      type: 'int',
      width: 'w-28',
      bare: true,
      render: (r) => <IdCell key={r.id} worker={r.worker} onError={setError} />,
    },
    { key: 'hi', label: t.nameHi, type: 'text', input: 'text' },
    { key: 'en', label: t.nameEn, type: 'text', input: 'text' },
    { key: 'stages', label: J.colStages, type: 'text' },
    // Only the owner gives Supervisor / Store roles (a worker can only ask at sign-up).
    { key: 'role', label: J.colRole, type: 'text', input: 'select', options: ROLES.map((r) => ({ value: r, label: J.role[r] })), width: 'w-40' },
    {
      key: 'status',
      label: J.colStatus,
      type: 'text',
      bare: true,
      render: (r) =>
        isPending(r.worker) ? (
          <span className="flex items-center gap-1.5 px-2 py-1">
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[12px] font-semibold text-amber-800">{J.pendingTag}</span>
            <button type="button" onClick={() => approveWorker(r.id)} className="rounded border border-emerald-600 px-1.5 py-0.5 text-[12px] font-semibold text-emerald-700 hover:bg-emerald-50">
              ✓ {J.approve}
            </button>
          </span>
        ) : isRejected(r.worker) ? (
          <span className="px-3 text-[12px] font-semibold text-slate-500">{J.rejectedTag}</span>
        ) : (
          <span className="px-3 text-[12px] font-semibold text-emerald-700">{J.approvedTag}</span>
        ),
    },
  ];
  const rows = workers.map((w) => ({
    id: w.id,
    hi: w.name.hi ?? '',
    en: w.name.en ?? '',
    stages: stagesText(w, state.products, lang) || J.allStages,
    role: roleOf(w),
    status: w.status ?? 'approved',
    worker: w,
  }));

  const add = () => {
    const next = workers.length ? Math.max(...workers.map((w) => w.id)) + 1 : 1;
    addWorker({ id: next, name: { hi: '', en: '' } });
  };

  return (
    <>
      <SetupStepper
        description={t.workersHelp}
        actions={
          <Button variant="primary" as={Link} to="/owner">
            {t.finishSetup} →
          </Button>
        }
      />
      {error && (
        <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] font-medium text-red-700">{error}</p>
      )}
      <DataTable
        columns={columns}
        rows={rows}
        onChange={(id, key, value) => {
          const w = workers.find((x) => x.id === id);
          if (key === 'role') updateWorker(id, { role: ROLES.includes(value) ? value : 'worker', ...(w.requestedRole === value ? { requestedRole: null } : {}) });
          else updateWorker(id, { name: { ...w.name, [key]: value } });
        }}
        onAdd={add}
        addLabel={t.addWorker}
        onRemove={(r) => window.confirm(t.confirmRemoveWorker(localName(r.worker, lang) || `#${r.id}`)) && removeWorker(r.id)}
        exportName="workers-list"
      />
    </>
  );
}
