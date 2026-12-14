/**
 * One task with its stages: the person doing it ticks and annotates; everyone else who may
 * see it reads it.
 */
import React, { useState } from 'react';
import { CalendarClock, CheckCircle2, ChevronDown, ChevronRight, UserRound } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { STATUS_CLASS, STATUS_LABEL, taskApi, when, type WorkTask } from '../services/taskService';
import { Checklist, Evidence, stepItems, type ChecklistActions } from './Checklist';

export const StatusChip: React.FC<{ status: WorkTask['status'] }> = ({ status }) => (
  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLASS[status]}`}>{STATUS_LABEL[status]}</span>
);

export function stepActions(task: WorkTask): ChecklistActions {
  return {
    tick: (id) => taskApi.stepDone(id),
    add: (parentId, text) => taskApi.addStep(task.id, text, parentId),
    edit: (id, text) => taskApi.editStep(id, text),
    remove: (id) => taskApi.removeStep(id),
    note: (id, note) => taskApi.stepNote(id, note),
    attach: (id, file) => taskApi.attach(task.id, file, id),
    detach: (fileId) => taskApi.detach(fileId),
    fileUrl: taskApi.fileUrl,
  };
}

export const TaskBlock: React.FC<{
  task: WorkTask;
  /** The signed-in person does this task. */
  doer: boolean;
  onChanged: () => void;
  /** Start open. */
  defaultOpen?: boolean;
  compact?: boolean;
}> = ({ task, doer, onChanged, defaultOpen = false, compact = false }) => {
  const [open, setOpen] = useState(defaultOpen);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = doer && !task.doneAt && task.status !== 'scheduled';
  const allDone = task.steps.every((s) => s.done);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  return (
    <div className={`rounded-xl border ${task.status === 'overdue' ? 'border-red-200' : 'border-slate-200'} bg-white`}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-start gap-2 px-3 py-2 text-left cursor-pointer">
        {open ? <ChevronDown className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" /> : <ChevronRight className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />}
        <span className="flex-1 min-w-0">
          <span className={`block text-sm font-semibold break-words ${task.doneAt ? 'text-slate-500' : 'text-slate-900'}`}>{task.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
            <span className={`inline-flex items-center gap-1 ${task.status === 'overdue' ? 'text-red-600 font-medium' : ''}`}>
              <CalendarClock className="w-3.5 h-3.5" />
              {when(task.startsAt)} — {when(task.dueAt)}
            </span>
            {task.createdBy && !compact && (
              <span className="inline-flex items-center gap-1">
                <UserRound className="w-3.5 h-3.5" />
                {task.createdBy}
              </span>
            )}
            {task.stepsTotal > 0 && <span className="tabular-nums">{task.stepsDone}/{task.stepsTotal} bosqich</span>}
          </span>
        </span>
        <StatusChip status={task.status} />
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2">
          {task.description && <p className="text-sm text-slate-600 whitespace-pre-wrap break-words">{task.description}</p>}
          {task.createdBy && compact && <p className="text-xs text-slate-500">Bergan: {task.createdBy}</p>}
          <Checklist
            items={stepItems(task.steps)}
            editable={editable}
            actions={stepActions(task)}
            onChanged={onChanged}
            emptyText={editable ? 'Vazifa bosqichlarini yozing (ixtiyoriy).' : task.steps.length ? undefined : "Bosqichlar yo'q."}
          />
          <div className="border-t border-slate-100 pt-2">
            <p className="text-xs font-medium text-slate-500 mb-1">Vazifa bo'yicha izoh va asos</p>
            <Evidence
              note={task.note}
              files={task.files}
              editable={editable}
              fileUrl={taskApi.fileUrl}
              onNote={(n) => run(() => taskApi.note(task.id, n))}
              onAttach={(f) => run(() => taskApi.attach(task.id, f))}
              onDetach={(id) => run(() => taskApi.detach(id))}
              onError={setError}
            />
            {!editable && !task.note && !task.files.length && <p className="text-xs text-slate-400">—</p>}
          </div>
          {task.doneAt ? (
            <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-700">
              <CheckCircle2 className="w-4 h-4" /> {when(task.doneAt)} da bajarildi
            </p>
          ) : editable ? (
            <button
              type="button"
              disabled={busy || !allDone}
              onClick={() => void run(() => taskApi.done(task.id))}
              title={allDone ? "Belgi qo'yilgach, olib tashlab bo'lmaydi" : 'Avval barcha bosqichlarni belgilang'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" /> Vazifa bajarildi
            </button>
          ) : null}
          {error && <p className="text-xs text-red-700">{error}</p>}
        </div>
      )}
    </div>
  );
};
