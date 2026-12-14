/**
 * The person's own tasks as a kanban board: Boshlanmagan → Jarayonda → Bajarildi.
 * A card is dragged to another column (or moved with its button on a phone). «Bajarildi» is
 * final and needs every stage ticked. A click on a card opens it: stages, notes, evidence.
 */
import React, { useState } from 'react';
import { ArrowRight, CalendarClock, CheckCircle2, CircleDashed, Loader, UserRound, X } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { taskApi, when, type WorkTask } from '../services/taskService';
import { StatusChip, TaskBlock } from './TaskBlock';

type Column = WorkTask['board'];

const COLUMNS: { id: Column; title: string; icon: React.ComponentType<{ className?: string }>; tone: string }[] = [
  { id: 'todo', title: 'Boshlanmagan', icon: CircleDashed, tone: 'text-sky-700' },
  { id: 'doing', title: 'Jarayonda', icon: Loader, tone: 'text-amber-700' },
  { id: 'done', title: 'Bajarildi', icon: CheckCircle2, tone: 'text-emerald-700' },
];

const NEXT: Record<Column, Column | null> = { todo: 'doing', doing: 'done', done: null };

export const TaskBoard: React.FC<{ tasks: WorkTask[]; onChanged: () => void }> = ({ tasks, onChanged }) => {
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<Column | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const opened = tasks.find((t) => t.id === openId) ?? null;

  const movable = (t: WorkTask) => t.board !== 'done' && t.status !== 'scheduled';

  const move = async (t: WorkTask, to: Column) => {
    if (t.board === to || !movable(t)) return;
    setError(null);
    try {
      if (to === 'done') {
        if (t.steps.some((s) => !s.done)) throw new Error('Avval barcha bosqichlarni belgilang.');
        if (!window.confirm(`«${t.title}» bajarildi deb belgilansinmi? Keyin qaytarib bo'lmaydi.`)) return;
        await taskApi.done(t.id);
      } else {
        await taskApi.stage(t.id, to);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      onChanged();
    }
  };

  return (
    <div className="space-y-3">
      {error && (
        <p className="flex items-center justify-between rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
          <button type="button" onClick={() => setError(null)} aria-label="Yopish" className="p-1 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
        {COLUMNS.map((c) => {
          const cards = tasks.filter((t) => t.board === c.id);
          const target = dragging !== null && over === c.id;
          return (
            <section
              key={c.id}
              onDragOver={(e) => {
                if (dragging === null) return;
                e.preventDefault();
                setOver(c.id);
              }}
              onDragLeave={() => setOver((o) => (o === c.id ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                const t = tasks.find((x) => x.id === dragging);
                setDragging(null);
                setOver(null);
                if (t) void move(t, c.id);
              }}
              className={`rounded-2xl border p-3 min-h-[14rem] transition-colors ${target ? 'border-emerald-400 bg-emerald-50/60' : 'border-slate-200 bg-slate-50/70'}`}
              aria-label={c.title}
            >
              <h3 className={`flex items-center gap-2 px-1 pb-3 text-sm font-bold ${c.tone}`}>
                <c.icon className="w-4 h-4" />
                {c.title}
                <span className="ml-auto rounded-full bg-white border border-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-600 tabular-nums">{cards.length}</span>
              </h3>
              <div className="space-y-2">
                {cards.length === 0 && <p className="px-2 py-6 text-center text-xs text-slate-400">Bo'sh</p>}
                {cards.map((t) => {
                  const next = NEXT[t.board];
                  return (
                    <article
                      key={t.id}
                      draggable={movable(t)}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        setDragging(t.id);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                      onClick={() => setOpenId(t.id)}
                      className={`rounded-xl border bg-white p-3 shadow-sm hover:shadow-md cursor-pointer ${
                        t.status === 'overdue' ? 'border-red-200' : 'border-slate-200'
                      } ${movable(t) ? 'active:cursor-grabbing' : ''} ${dragging === t.id ? 'opacity-50' : ''}`}
                    >
                      <div className="flex items-start gap-2">
                        <p className={`flex-1 min-w-0 text-sm font-semibold break-words ${t.board === 'done' ? 'text-slate-500' : 'text-slate-900'}`}>{t.title}</p>
                        {(t.status === 'overdue' || t.status === 'scheduled') && <StatusChip status={t.status} />}
                      </div>
                      {t.currentStep && <p className="mt-1 text-xs text-slate-500 truncate">Hozir: {t.currentStep}</p>}
                      {t.stepsTotal > 0 && (
                        <div className="mt-2 flex items-center gap-2">
                          <span className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                            <span className={`block h-full rounded-full ${t.status === 'overdue' ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${t.percent}%` }} />
                          </span>
                          <span className="text-xs tabular-nums text-slate-500">
                            {t.stepsDone}/{t.stepsTotal}
                          </span>
                        </div>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className={`inline-flex items-center gap-1 ${t.status === 'overdue' ? 'text-red-600 font-medium' : ''}`}>
                          <CalendarClock className="w-3.5 h-3.5" />
                          {t.doneAt ? `${when(t.doneAt)} da bajarildi` : when(t.dueAt)}
                        </span>
                        {t.createdBy && (
                          <span className="inline-flex items-center gap-1 min-w-0">
                            <UserRound className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{t.createdBy}</span>
                          </span>
                        )}
                      </div>
                      {next && movable(t) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void move(t, next);
                          }}
                          className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                        >
                          {next === 'doing' ? 'Jarayonga' : 'Bajarildi'} <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {opened && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label={opened.title}>
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setOpenId(null)} />
          <div className="relative w-full max-w-2xl my-8">
            <button
              type="button"
              onClick={() => setOpenId(null)}
              aria-label="Yopish"
              className="absolute -top-3 -right-3 z-10 w-8 h-8 rounded-full bg-white border border-slate-200 shadow text-slate-500 hover:text-slate-800 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <TaskBlock task={opened} doer onChanged={onChanged} defaultOpen />
          </div>
        </div>
      )}
    </div>
  );
};
