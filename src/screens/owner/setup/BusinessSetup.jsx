import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../../lib/store.jsx';
import { localName } from '../../../lib/i18n.js';
import { Button } from '../../../components/ui/parts.jsx';
import SetupStepper from './SetupStepper.jsx';
import { SummaryTimeField } from '../../../components/owner/EveningSummary.jsx';

const input =
  'h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm shadow-xs placeholder:text-slate-400 focus:border-neel-400 focus:outline-none focus:ring-2 focus:ring-neel-100';

function Field({ label, children, className = '' }) {
  return (
    <label className={`block space-y-1.5 ${className}`}>
      <span className="text-[13px] font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

export default function BusinessSetup() {
  const { state, t, setBusiness, resetDemo } = useStore();
  const navigate = useNavigate();
  const [form, setForm] = useState(state.business);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const { products, workers, lang } = state;

  const submit = (e) => {
    e.preventDefault();
    setBusiness({ name: form.name.trim(), owner: form.owner.trim(), description: form.description.trim() });
    navigate('/owner/setup/products');
  };

  return (
    <form onSubmit={submit}>
      <SetupStepper
        description={t.businessHelp}
        actions={<Button variant="primary" type="submit">{t.saveContinue} →</Button>}
      />

      <div className="grid gap-5 xl:grid-cols-3">
        {/* Form */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs xl:col-span-2">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={t.bizName}>
              <input value={form.name} onChange={set('name')} className={input} autoFocus />
            </Field>
            <Field label={t.ownerName}>
              <input value={form.owner} onChange={set('owner')} className={input} />
            </Field>
            <div className="space-y-1.5 md:col-span-2">
              <span className="text-[13px] font-medium text-slate-700">{lang === 'en' ? 'Evening summary time' : 'शाम के सारांश का समय'}</span>
              <div>
                <SummaryTimeField />
              </div>
            </div>
            <Field label={t.bizDesc} className="md:col-span-2">
              <textarea
                value={form.description}
                onChange={set('description')}
                rows={4}
                placeholder={t.bizDescHint}
                className={`${input} h-auto resize-y py-2`}
              />
            </Field>
          </div>
        </section>

        {/* What's configured so far */}
        <aside className="rounded-lg border border-slate-200 bg-white shadow-xs">
          <dl className="divide-y divide-slate-100 text-[13px]">
            <div className="flex items-center justify-between px-5 py-3">
              <dt className="text-slate-500">{t.setupSteps.products.title}</dt>
              <dd className="font-semibold tabular-nums">{products.length}</dd>
            </div>
            <div className="flex items-center justify-between px-5 py-3">
              <dt className="text-slate-500">{t.stagesCol}</dt>
              <dd className="font-semibold tabular-nums">{products.reduce((n, p) => n + p.stages.length, 0)}</dd>
            </div>
            <div className="flex items-center justify-between px-5 py-3">
              <dt className="text-slate-500">{t.setupSteps.workers.title}</dt>
              <dd className="font-semibold tabular-nums">{workers.length}</dd>
            </div>
            <div className="px-5 py-3">
              <dt className="mb-1.5 text-slate-500">{t.setupSteps.products.title}</dt>
              <dd className="flex flex-wrap gap-1.5">
                {products.map((p) => (
                  <span key={p.id} className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                    {localName(p, lang) || t.untitled}
                  </span>
                ))}
              </dd>
            </div>
            <div className="px-5 py-4">
              <p className="mb-2 text-xs text-slate-500">{t.resetDemoHint}</p>
              <Button onClick={() => window.confirm(t.resetDemoConfirm) && resetDemo()}>{t.resetDemo}</Button>
            </div>
          </dl>
        </aside>
      </div>
    </form>
  );
}
