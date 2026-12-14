import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock3, Link2, MessageSquareText, RefreshCw, ScanFace, Trash2, Unlink, UserPlus } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/dates';
import {
  attendanceSyncApi,
  type AttendanceNote,
  type AttendanceNoteKind,
  type DavomatPerson,
  type DavomatStatus,
  type ManualCheckin,
} from '../services/attendanceSyncService';
import type { Employee } from '../types/hr';

const card = 'bg-white border border-slate-200 rounded-2xl';
const inputCls = 'px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';
const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60';
const btnGhost =
  'inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-60';

// ---- Live Face ID system ------------------------------------------------------------------

export const DavomatSyncPanel: React.FC<{
  employees: Employee[];
  onChanged: () => Promise<void>;
  onEmployeesChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}> = ({ employees, onChanged, onEmployeesChanged, onNotify }) => {
  const [s, setS] = useState<DavomatStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [choice, setChoice] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    try {
      setS(await attendanceSyncApi.status());
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }, [onNotify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const unlinked = useMemo(() => (s?.people ?? []).filter((p) => !p.employeeId), [s]);
  const shown = showAll ? s?.people ?? [] : unlinked;
  const nameOf = useMemo(() => new Map(employees.map((e) => [Number(e.raw.id), e.fullName])), [employees]);
  const takenIds = useMemo(() => new Set((s?.people ?? []).map((p) => p.employeeId).filter(Boolean)), [s]);

  const syncNow = async () => {
    setBusy(true);
    try {
      const r = await attendanceSyncApi.syncNow();
      await Promise.all([refresh(), onChanged()]);
      onNotify(r.imported ? `${r.imported} ta yangi o'tish olindi.` : "Yangi o'tish yo'q.");
    } catch (err) {
      onNotify(errorMessage(err));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  // Active people nobody is linked to and no employee matches by name: new to the portal.
  const newcomers = useMemo(() => unlinked.filter((p) => p.active && !p.suggestedEmployeeId), [unlinked]);

  const create = async (people: DavomatPerson[]) => {
    if (!people.length) return;
    const what = people.length === 1 ? `"${people[0].name}"` : `${people.length} kishi`;
    if (!window.confirm(`${what} portalga xodim sifatida qo'shilsinmi? Tug'ilgan sana va jinsini keyin kartada to'ldirasiz.`)) return;
    setBusy(true);
    try {
      const r = await attendanceSyncApi.createEmployees(people.map((p) => p.empNo));
      await Promise.all([refresh(), onEmployeesChanged()]);
      onNotify(`${r.created} ta xodim qo'shildi${r.skipped.length ? `, ${r.skipped.length} tasi o'tkazib yuborildi: ${r.skipped.map((x) => `${x.name} (${x.reason})`).join('; ')}` : ''}.`);
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const link = async (p: DavomatPerson, employeeId: number | null) => {
    if (employeeId === null && !window.confirm(`"${p.name}" xodimdan ajratilsinmi? Uning o'tishlari xodimga bog'lanmay qoladi.`)) return;
    setBusy(true);
    try {
      const r = await attendanceSyncApi.link(p.empNo, employeeId);
      await Promise.all([refresh(), onChanged()]);
      onNotify(employeeId ? `"${p.name}" bog'landi (${r.linked} ta o'tish).` : `"${p.name}" ajratildi.`);
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!s) return null;

  if (!s.configured) {
    return (
      <div className={`${card} p-5 flex items-start gap-3`}>
        <ScanFace className="w-5 h-5 text-slate-400 mt-0.5" />
        <div className="text-sm text-slate-600">
          <div className="font-bold text-slate-900">Face ID tizimi ulanmagan</div>
          Kelib-ketish hozircha faqat Excel fayl va qo&apos;lda kiritish orqali keladi.
        </div>
      </div>
    );
  }

  const healthy = s.lastSuccessAt && !s.lastError;
  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ScanFace className="w-5 h-5 text-blue-600 mt-0.5" />
          <div>
            <h2 className="text-base font-bold text-slate-900">Face ID tizimi (jonli)</h2>
            <p className="text-xs text-slate-600">
              <span className={`inline-block w-2 h-2 rounded-full mr-1.5 align-middle ${healthy ? 'bg-emerald-500' : 'bg-red-500'}`} />
              {healthy
                ? `Ulangan · oxirgi yangilanish ${formatDateTime(s.lastSuccessAt!)} · har ${s.intervalSeconds} soniyada`
                : s.lastError
                  ? 'Ulanishda xato. Davomat tizimi ishlayotganini tekshiring.'
                  : 'Hali yangilanmagan'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={() => setOpen((v) => !v)}>
            <Link2 className="w-3.5 h-3.5" />
            Xodimlarni bog&apos;lash
            {unlinked.length > 0 && <span className="ml-1 px-1.5 rounded-md bg-amber-100 text-amber-800 tabular-nums">{unlinked.length}</span>}
          </button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => void syncNow()}>
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Hozir yangilash
          </button>
        </div>
      </div>

      {s.lastError && (
        <p role="alert" className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-2.5 break-words">
          {s.lastError}
        </p>
      )}

      {open && (
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <p className="text-xs text-slate-600">
              Har bir Face ID egasini portaldagi xodimga bir marta bog&apos;lang: o&apos;tgan va keyingi o&apos;tishlari shu xodimga yoziladi,
              ish vaqti ham davomat tizimidan olinadi.
            </p>
            {newcomers.length > 0 && (
              <button type="button" className={btnGhost} disabled={busy} onClick={() => void create(newcomers)}>
                <UserPlus className="w-3.5 h-3.5" /> Yangilarini xodim qilib qo&apos;shish ({newcomers.length})
              </button>
            )}
            <label className="flex items-center gap-1.5 text-xs text-slate-700 whitespace-nowrap cursor-pointer">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              Bog&apos;langanlarni ham ko&apos;rsatish
            </label>
          </div>
          {shown.length === 0 ? (
            <p className="text-sm text-slate-500 p-3 border border-slate-200 rounded-xl">Hammasi bog&apos;langan.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[28rem] overflow-y-auto">
              {shown.map((p) => {
                const pick = choice[p.empNo] ?? (p.suggestedEmployeeId ? String(p.suggestedEmployeeId) : '');
                return (
                  <div key={p.empNo} className="p-3 flex flex-col md:flex-row md:items-center gap-2 md:gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {p.name}
                        {!p.active && <span className="ml-2 text-xs font-normal text-slate-500">(faol emas)</span>}
                      </div>
                      <div className="text-xs text-slate-500">
                        ID {p.empNo}
                        {p.workStart && ` · ${p.workStart}–${p.workEnd}`} · {p.events} ta o&apos;tish
                        {p.lastSeen && ` · oxirgisi ${p.lastSeen.slice(0, 16)}`}
                      </div>
                    </div>
                    {p.employeeId ? (
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-emerald-800">→ {p.employeeName}</span>
                        <button type="button" className={btnGhost} disabled={busy} onClick={() => void link(p, null)} aria-label={`${p.name}ni ajratish`}>
                          <Unlink className="w-3.5 h-3.5" /> Ajratish
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row gap-2 md:w-auto">
                        <select
                          className={`${inputCls} sm:w-72`}
                          value={pick}
                          onChange={(e) => setChoice((c) => ({ ...c, [p.empNo]: e.target.value }))}
                          aria-label={`${p.name} uchun xodim`}
                        >
                          <option value="">— Xodimni tanlang —</option>
                          {employees.map((e) => (
                            <option key={e.id} value={e.raw.id} disabled={takenIds.has(Number(e.raw.id))}>
                              {e.fullName}
                            </option>
                          ))}
                        </select>
                        <button type="button" className={btnPrimary} disabled={busy || !pick} onClick={() => void link(p, Number(pick))}>
                          {p.suggestedEmployeeId && pick === String(p.suggestedEmployeeId) && nameOf.has(p.suggestedEmployeeId) ? 'Tasdiqlash' : "Bog'lash"}
                        </button>
                        {!pick && (
                          <button type="button" className={btnGhost} disabled={busy} onClick={() => void create([p])} aria-label={`${p.name}ni xodim qilib qo'shish`}>
                            <UserPlus className="w-3.5 h-3.5" /> Yangi xodim
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {employees.length === 0 && (
            <p className="text-xs text-amber-800">Portalda hali xodim yo&apos;q: &quot;Yangilarini xodim qilib qo&apos;shish&quot; tugmasi bilan ularni yarating.</p>
          )}
        </div>
      )}
    </div>
  );
};

// ---- Check-ins entered by HR ----------------------------------------------------------------

export const ManualCheckinPanel: React.FC<{
  date: string;
  employees: Employee[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}> = ({ date, employees, onChanged, onNotify }) => {
  const [items, setItems] = useState<ManualCheckin[]>([]);
  const [form, setForm] = useState({ employeeId: '', time: '', note: '' });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setItems(await attendanceSyncApi.manual(date));
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }, [date, onNotify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await attendanceSyncApi.addManual({ employeeId: Number(form.employeeId), date, time: form.time, note: form.note });
      setForm({ employeeId: form.employeeId, time: '', note: '' });
      await Promise.all([refresh(), onChanged()]);
      onNotify('Vaqt kiritildi.');
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (m: ManualCheckin) => {
    if (!window.confirm(`${m.fullName}: ${m.at.slice(11)} o'chirilsinmi?`)) return;
    try {
      await attendanceSyncApi.deleteManual(m.id);
      await Promise.all([refresh(), onChanged()]);
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };

  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex items-start gap-2.5">
        <Clock3 className="w-5 h-5 text-blue-600 mt-0.5" />
        <div>
          <h2 className="text-base font-bold text-slate-900">Vaqtni qo&apos;lda kiritish</h2>
          <p className="text-xs text-slate-600">Xodim terminaldan o&apos;ta olmagan bo&apos;lsa (tanlangan sana uchun). Har bir yozuv sababi bilan saqlanadi.</p>
        </div>
      </div>
      <form className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] gap-2" onSubmit={(e) => void add(e)}>
        <select className={inputCls} required value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} aria-label="Xodim">
          <option value="">— Xodim —</option>
          {employees.map((e) => (
            <option key={e.id} value={e.raw.id}>{e.fullName}</option>
          ))}
        </select>
        <input type="time" className={inputCls} required value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} aria-label="Vaqt" />
        <input className={inputCls} required minLength={3} maxLength={300} placeholder="Sababi (masalan: terminal ishlamadi)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} aria-label="Sababi" />
        <button type="submit" className={btnPrimary} disabled={busy}>Qo&apos;shish</button>
      </form>
      {items.length > 0 && (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {items.map((m) => (
            <li key={m.id} className="p-3 flex items-start justify-between gap-3">
              <div className="min-w-0 text-sm">
                <span className="font-mono tabular-nums font-semibold">{m.at.slice(11)}</span> · <span className="font-semibold text-slate-900">{m.fullName}</span>
                <div className="text-xs text-slate-500 break-words">{m.note} · {m.createdBy ?? '—'}</div>
              </div>
              <button type="button" className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer" onClick={() => void remove(m)} aria-label="O'chirish">
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <DayNotes date={date} employees={employees} onChanged={onChanged} onNotify={onNotify} />
    </div>
  );
};

const NOTE_KINDS: { id: AttendanceNoteKind; label: string; cls: string }[] = [
  { id: 'excused', label: 'Sababli kelmadi', cls: 'text-violet-700 bg-violet-50' },
  { id: 'leave', label: "Ta'tilda", cls: 'text-blue-700 bg-blue-50' },
  { id: 'note', label: 'Faqat izoh', cls: 'text-slate-700 bg-slate-100' },
];

/** HR's word on a day: Sababli kelmadi, Ta'tilda or just a comment; one per employee and day. */
const DayNotes: React.FC<{
  date: string;
  employees: Employee[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}> = ({ date, employees, onChanged, onNotify }) => {
  const [items, setItems] = useState<AttendanceNote[]>([]);
  const [form, setForm] = useState<{ employeeId: string; kind: AttendanceNoteKind; note: string; dateTo: string }>({
    employeeId: '',
    kind: 'excused',
    note: '',
    dateTo: '',
  });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setItems(await attendanceSyncApi.notes(date));
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }, [date, onNotify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Picking someone who already has a note for this day loads it for editing.
  const pick = (employeeId: string) => {
    const had = items.find((n) => String(n.employeeId) === employeeId);
    setForm(had ? { employeeId, kind: had.kind, note: had.note, dateTo: '' } : { ...form, employeeId });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await attendanceSyncApi.saveNote({
        employeeId: Number(form.employeeId),
        date,
        dateTo: form.dateTo && form.dateTo !== date ? form.dateTo : null,
        kind: form.kind,
        note: form.note,
      });
      setForm({ employeeId: '', kind: form.kind, note: '', dateTo: '' });
      await Promise.all([refresh(), onChanged()]);
      onNotify(r.days > 1 ? `Saqlandi: ${r.days} ish kuni.` : 'Saqlandi.');
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (n: AttendanceNote) => {
    if (!window.confirm(`${n.fullName}: izoh o'chirilsinmi?`)) return;
    try {
      await attendanceSyncApi.deleteNote(n.id);
      await Promise.all([refresh(), onChanged()]);
      onNotify("O'chirildi.");
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };

  return (
    <div className="pt-4 border-t border-slate-200 space-y-3">
      <div className="flex items-start gap-2.5">
        <MessageSquareText className="w-5 h-5 text-blue-600 mt-0.5" />
        <div>
          <h3 className="text-sm font-bold text-slate-900">Holat va izoh</h3>
          <p className="text-xs text-slate-600">
            Tanlangan sanadan boshlab; bir necha kun uchun «gacha» sanasini tanlang (dam olish kunlari o&apos;tkaziladi). Tasdiqlangan ta&apos;til arizalari bu yerga o&apos;zi tushadi.
          </p>
        </div>
      </div>
      <form className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_1fr_auto] gap-2" onSubmit={(e) => void save(e)}>
        <select className={inputCls} required value={form.employeeId} onChange={(e) => pick(e.target.value)} aria-label="Xodim">
          <option value="">— Xodim —</option>
          {employees.map((e) => (
            <option key={e.id} value={e.raw.id}>{e.fullName}</option>
          ))}
        </select>
        <select className={inputCls} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as AttendanceNoteKind })} aria-label="Holat">
          {NOTE_KINDS.map((k) => (
            <option key={k.id} value={k.id}>{k.label}</option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <span className="whitespace-nowrap">gacha</span>
          <input
            type="date"
            className={inputCls}
            min={date}
            value={form.dateTo}
            onChange={(e) => setForm({ ...form, dateTo: e.target.value })}
            aria-label="Qaysi sanagacha (ixtiyoriy)"
          />
        </label>
        <input
          className={inputCls}
          required={form.kind === 'note'}
          minLength={form.kind === 'note' ? 3 : undefined}
          maxLength={300}
          placeholder={form.kind === 'note' ? 'Izoh' : 'Izoh (ixtiyoriy, masalan: kasal, shifokorda)'}
          value={form.note}
          onChange={(e) => setForm({ ...form, note: e.target.value })}
          aria-label="Izoh"
        />
        <button type="submit" className={btnPrimary} disabled={busy}>Saqlash</button>
      </form>
      {items.length > 0 && (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {items.map((n) => {
            const k = NOTE_KINDS.find((x) => x.id === n.kind)!;
            return (
              <li key={n.id} className="p-3 flex items-start justify-between gap-3">
                <div className="min-w-0 text-sm space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{n.fullName}</span>
                    <span className={`px-2 py-0.5 rounded-md text-xs font-semibold ${k.cls}`}>{k.label}</span>
                  </div>
                  {n.note && <div className="text-xs text-slate-700 break-words">{n.note}</div>}
                  <div className="text-xs text-slate-500">{n.leaveRequestId ? 'Tasdiqlangan ariza' : n.createdBy ?? '—'}</div>
                </div>
                <button type="button" className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer" onClick={() => void remove(n)} aria-label="O'chirish">
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
