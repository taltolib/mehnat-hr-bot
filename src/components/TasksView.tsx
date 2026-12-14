/**
 * «Vazifalar»: tasks given to me, tasks I gave, my team at a glance (who is at which stage),
 * and requests from others waiting for my decision.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Hourglass, ListChecks, Plus, Search, Send, Trash2, X } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { taskApi, when, type Assignable, type TaskView, type WorkTask } from '../services/taskService';
import { StatusChip, TaskBlock } from './TaskBlock';
import { TaskBoard } from './TaskBoard';
import { EmployeeAvatar } from './VisualAssets';


const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

// ---------- new task ----------

const NewTask: React.FC<{ onClose: () => void; onDone: (msg: string, onlySelf: boolean) => void }> = ({ onClose, onDone }) => {
  const [people, setPeople] = useState<Assignable[]>([]);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [q, setQ] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  tomorrow.setHours(18, 0, 0, 0);
  const [starts, setStarts] = useState(localInput(now));
  const [due, setDue] = useState(localInput(tomorrow));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    taskApi.assignable().then(
      (p) => {
        setPeople(p);
        const self = p.find((x) => x.self);
        if (self) setChosen(new Set([self.id]));
      },
      (e) => setError(errorMessage(e))
    );
  }, []);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? people.filter((p) => `${p.fullName} ${p.departmentName ?? ''}`.toLowerCase().includes(s)) : people;
  }, [people, q]);
  const requests = people.filter((p) => chosen.has(p.id) && !p.direct).length;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) return setError('Vazifa nomini yozing.');
    if (!chosen.size) return setError('Bajaruvchini tanlang.');
    const s = new Date(starts);
    const d = new Date(due);
    if (!(d > s)) return setError("Tugash vaqti boshlanish vaqtidan keyin bo'lishi kerak.");
    setBusy(true);
    try {
      const r = await taskApi.create({ title: title.trim(), description: description.trim() || null, assigneeIds: [...chosen], startsAt: s.toISOString(), dueAt: d.toISOString() });
      const direct = r.ids.length - r.requested;
      const onlySelf = [...chosen].every((id) => people.find((p) => p.id === id)?.self);
      onDone(
        [direct ? `${direct} ta vazifa berildi.` : '', r.requested ? `${r.requested} ta so'rov bo'lim boshlig'iga yuborildi.` : ''].filter(Boolean).join(' '),
        onlySelf
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Yangi vazifa">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <form onSubmit={submit} className="relative w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">Yangi vazifa</h2>
          <button type="button" onClick={onClose} aria-label="Yopish" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Vazifa</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} autoFocus className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-400" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Izoh (ixtiyoriy)</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-400 resize-y" />
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Boshlanish</span>
            <input type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-400" />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Tugash</span>
            <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-400" />
          </label>
        </div>
        <div className="text-sm">
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-700">Bajaruvchi{chosen.size > 1 ? `lar (${chosen.size})` : ''}</span>
            <span className="relative">
              <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Qidirish…" className="pl-7 pr-2 py-1 rounded-lg border border-slate-200 text-sm outline-none focus:border-emerald-400" />
            </span>
          </div>
          <ul className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
            {shown.map((p) => (
              <li key={p.id}>
                <label className="flex items-center gap-2.5 px-3 py-2 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={chosen.has(p.id)}
                    onChange={(e) =>
                      setChosen((s) => {
                        const n = new Set(s);
                        if (e.target.checked) n.add(p.id);
                        else n.delete(p.id);
                        return n;
                      })
                    }
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span className="flex-1 min-w-0">
                    <span className="text-slate-800">{p.self ? `${p.fullName} (o'zim)` : p.fullName}</span>
                    {p.departmentName && <span className="ml-2 text-xs text-slate-500">{p.departmentName}</span>}
                  </span>
                  {!p.direct && <span className="shrink-0 text-[11px] text-amber-700" title="Vazifa avval shu xodimning bo'lim boshlig'iga so'rov bo'lib boradi">so'rov orqali</span>}
                </label>
              </li>
            ))}
          </ul>
          {requests > 0 && (
            <p className="mt-2 text-xs text-amber-700">
              {requests} ta xodimga vazifa so'rov sifatida ularning bo'lim boshlig'iga boradi; tasdiqlansa, xodimga yuklanadi.
            </p>
          )}
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-slate-600 hover:bg-slate-100 cursor-pointer">
            Bekor qilish
          </button>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer">
            <Send className="w-4 h-4" /> Yuborish
          </button>
        </div>
      </form>
    </div>
  );
};

// ---------- rows ----------

/** A task in a list of other people's tasks: who, which stage, how far, until when. */
const TaskRow: React.FC<{
  task: WorkTask;
  onChanged: () => void;
  footer?: React.ReactNode;
}> = ({ task, onChanged, footer }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-slate-100 last:border-0">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 cursor-pointer">
        {open ? <ChevronDown className="w-4 h-4 shrink-0 text-slate-400" /> : <ChevronRight className="w-4 h-4 shrink-0 text-slate-400" />}
        <EmployeeAvatar fullName={task.assignee.fullName} photoUrl={task.assignee.photoUrl} size="sm" zoomable={false} />
        <span className="w-44 shrink-0 min-w-0">
          <span className="block text-sm font-semibold text-slate-900 truncate">{task.assignee.fullName}</span>
          <span className="block text-xs text-slate-500 truncate">{task.assignee.departmentName ?? '—'}</span>
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm text-slate-800 truncate">{task.title}</span>
          <span className="block text-xs text-slate-500 truncate">
            {task.approval === 'approved' && task.currentStep ? `Hozir: ${task.currentStep}` : `${when(task.startsAt)} — ${when(task.dueAt)}`}
          </span>
        </span>
        <span className="hidden md:flex w-36 shrink-0 items-center gap-2">
          <span className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <span className={`block h-full rounded-full ${task.status === 'overdue' ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${task.percent}%` }} />
          </span>
          <span className="w-9 text-right text-xs font-semibold tabular-nums text-slate-700">{task.percent}%</span>
        </span>
        <span className={`hidden lg:block w-24 shrink-0 text-right text-xs tabular-nums ${task.status === 'overdue' ? 'text-red-600 font-medium' : 'text-slate-500'}`}>{when(task.dueAt)}</span>
        {task.approval === 'pending' ? (
          <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">So'rov kutilmoqda</span>
        ) : task.approval === 'rejected' ? (
          <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">Rad etildi</span>
        ) : (
          <StatusChip status={task.status} />
        )}
      </button>
      {open && (
        <div className="px-4 pb-4 pl-14 space-y-2">
          {task.approval === 'rejected' && task.rejectReason && (
            <p className="text-sm text-red-700">
              Rad etish sababi: {task.rejectReason}
              {task.decidedBy ? ` (${task.decidedBy}, ${task.decidedAt})` : ''}
            </p>
          )}
          <TaskBlock task={task} doer={false} onChanged={onChanged} defaultOpen />
          {footer}
        </div>
      )}
    </div>
  );
};

const RequestActions: React.FC<{ task: WorkTask; onChanged: () => void }> = ({ task, onChanged }) => {
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const decide = async (approve: boolean) => {
    setError(null);
    try {
      await taskApi.decide(task.id, approve, approve ? undefined : reason.trim());
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-500">So'rov bergan: {task.createdBy ?? '—'}</p>
      {rejecting ? (
        <div className="flex flex-wrap items-center gap-2">
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus placeholder="Rad etish sababi…" className="flex-1 min-w-[12rem] rounded-lg border border-slate-200 px-3 py-1.5 text-sm outline-none focus:border-red-400" />
          <button type="button" disabled={!reason.trim()} onClick={() => void decide(false)} className="px-3 py-1.5 rounded-lg bg-red-600 text-sm font-semibold text-white disabled:opacity-40 cursor-pointer">
            Rad etish
          </button>
          <button type="button" onClick={() => setRejecting(false)} className="px-3 py-1.5 rounded-lg text-sm text-slate-600 hover:bg-slate-100 cursor-pointer">
            Bekor qilish
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <button type="button" onClick={() => void decide(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer">
            <Check className="w-4 h-4" /> Tasdiqlash
          </button>
          <button type="button" onClick={() => setRejecting(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 text-sm font-semibold text-red-700 hover:bg-red-50 cursor-pointer">
            <X className="w-4 h-4" /> Rad etish
          </button>
        </div>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
};

// ---------- the section ----------

export const TasksView: React.FC<{ role: string; onNotify?: (msg: string) => void }> = ({ role, onNotify }) => {
  const leads = role === 'dept_head' || role === 'director' || role === 'founder';
  const tabs: { id: TaskView; label: string }[] = [
    { id: 'mine', label: 'Mening vazifalarim' },
    { id: 'given', label: 'Men bergan' },
    ...(leads || role === 'hr_admin' ? [{ id: 'team' as const, label: 'Jamoa' }] : []),
    ...(leads ? [{ id: 'requests' as const, label: "So'rovlar" }] : []),
  ];
  const [view, setView] = useState<TaskView>('mine');
  const [rows, setRows] = useState<WorkTask[] | null>(null);
  const [requests, setRequests] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(() => {
    taskApi.list(view).then(
      (r) => {
        setRows(r);
        setError(null);
      },
      (e) => setError(errorMessage(e))
    );
    if (leads) taskApi.list('requests').then((r) => setRequests(r.length), () => {});
  }, [view, leads]);

  useEffect(() => {
    setRows(null);
    load();
  }, [load]);

  const counts = useMemo(() => {
    const c = { all: 0, in_progress: 0, overdue: 0, done: 0 };
    for (const r of rows ?? []) {
      if (r.approval !== 'approved') continue;
      c.all++;
      if (r.status === 'in_progress' || r.status === 'not_started') c.in_progress++;
      if (r.status === 'overdue') c.overdue++;
      if (r.status === 'done') c.done++;
    }
    return c;
  }, [rows]);

  const remove = async (t: WorkTask) => {
    if (!window.confirm(`«${t.title}» vazifasi o'chirilsinmi?`)) return;
    try {
      await taskApi.remove(t.id);
      load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ListChecks className="w-6 h-6 text-emerald-600" /> Vazifalar
          </h1>
          <p className="text-sm text-slate-500 mt-1">Vazifa boshlanish vaqti kelganda bajaruvchining kunlik blankasida chiqadi.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200">
        <div className="flex flex-wrap gap-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setView(t.id)}
            className={`-mb-px px-4 py-2 text-sm font-semibold border-b-2 cursor-pointer ${
              view === t.id ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
            {t.id === 'requests' && requests > 0 && <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] text-white tabular-nums">{requests}</span>}
          </button>
        ))}
        </div>
        <button type="button" onClick={() => setCreating(true)} className="mb-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer">
          <Plus className="w-4 h-4" /> Yangi vazifa
        </button>
      </div>

      {message && (
        <p className="flex items-center justify-between rounded-lg bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          {message}
          <button type="button" onClick={() => setMessage(null)} aria-label="Yopish" className="p-1 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}

      {view !== 'mine' && view !== 'requests' && rows && rows.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            ['Jami', counts.all, 'text-slate-900'],
            ['Jarayonda', counts.in_progress, 'text-amber-700'],
            ["Muddati o'tgan", counts.overdue, 'text-red-700'],
            ['Bajarildi', counts.done, 'text-emerald-700'],
          ].map(([label, n, cls]) => (
            <div key={label as string} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
              <p className="text-xs text-slate-500">{label}</p>
              <p className={`text-2xl font-bold tabular-nums ${cls}`}>{n}</p>
            </div>
          ))}
        </div>
      )}

      {rows === null ? (
        <p className="text-sm text-slate-500 flex items-center gap-2">
          <Hourglass className="w-4 h-4" /> Yuklanmoqda…
        </p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-500">
          {view === 'mine' ? "Sizga berilgan vazifa yo'q." : view === 'requests' ? "Kutilayotgan so'rov yo'q." : "Vazifa yo'q."}
        </p>
      ) : view === 'mine' ? (
        <TaskBoard tasks={rows} onChanged={load} />
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          {rows.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              onChanged={load}
              footer={
                view === 'requests' ? (
                  <RequestActions task={t} onChanged={load} />
                ) : view === 'given' && !t.doneAt ? (
                  <button type="button" onClick={() => void remove(t)} className="inline-flex items-center gap-1.5 text-sm text-red-700 hover:underline cursor-pointer">
                    <Trash2 className="w-4 h-4" /> Vazifani o'chirish
                  </button>
                ) : undefined
              }
            />
          ))}
        </div>
      )}

      {creating && (
        <NewTask
          onClose={() => setCreating(false)}
          onDone={(msg, onlySelf) => {
            setCreating(false);
            setMessage(msg);
            onNotify?.(msg);
            const next = onlySelf ? 'mine' : 'given';
            if (view === next) load();
            else setView(next);
          }}
        />
      )}
    </div>
  );
};
