import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, FileSpreadsheet, Link2, Settings2, Upload } from 'lucide-react';
import { LEAVE_LABEL } from '../lib/adapters';
import { errorMessage } from '../lib/api';
import { formatDateTime, formatDateUz, todayIso } from '../lib/dates';
import { attendanceApi } from '../services/hrService';
import { DavomatSyncPanel, ManualCheckinPanel } from './AttendanceSyncPanels';
import type {
  AttendanceDaily,
  AttendanceDay,
  AttendanceImportEntry,
  AttendanceImportResult,
  AttendanceMonth,
  AttendanceSettings,
  AttendanceStatus,
  AttendanceUnmatched,
} from '../types/api';
import type { Employee } from '../types/hr';

const STATUS: Record<AttendanceStatus, { label: string; cls: string }> = {
  present: { label: 'Keldi', cls: 'text-emerald-700 bg-emerald-50' },
  late: { label: 'Kechikdi', cls: 'text-amber-800 bg-amber-50' },
  absent: { label: 'Kelmadi', cls: 'text-red-700 bg-red-50' },
  excused: { label: 'Sababli kelmadi', cls: 'text-violet-700 bg-violet-50' },
  leave: { label: "Ta'tilda", cls: 'text-blue-700 bg-blue-50' },
  weekend: { label: 'Dam olish', cls: 'text-slate-500 bg-slate-100' },
  not_yet: { label: 'Hali kelmagan', cls: 'text-slate-600 bg-slate-100' },
  future: { label: '—', cls: 'text-slate-400' },
};

const WEEKDAYS = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];

const card = 'bg-white border border-slate-200 rounded-2xl';
const inputCls = 'px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';
const btnPrimary =
  'inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60';

function shiftDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

const StatusBadge: React.FC<{ day: AttendanceDay }> = ({ day }) => {
  const s = STATUS[day.status];
  const extra =
    day.status === 'late'
      ? ` ${day.lateMinutes} daq.`
      : day.status === 'leave' && day.leaveType
        ? ` (${LEAVE_LABEL[day.leaveType]})`
        : '';
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span className={`inline-flex px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap ${s.cls}`}>{s.label}{extra}</span>
      {day.note && <span className="text-xs text-slate-600 break-words max-w-xs">{day.note}</span>}
    </span>
  );
};

// ---- Management view ----------------------------------------------------------------

export const AttendanceAdminView: React.FC<{
  employees: Employee[];
  isHr: boolean;
  onNotify: (msg: string) => void;
  /** Reloads the employee list after employees are created from the Face ID system. */
  onEmployeesChanged?: () => Promise<unknown>;
}> = ({ employees, isHr, onNotify, onEmployeesChanged }) => {
  const [date, setDate] = useState(todayIso());
  const [data, setData] = useState<AttendanceDaily | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<AttendanceStatus | 'all'>('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await attendanceApi.daily(date));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (i) => (filter === 'all' || i.status === filter) && (!q || i.fullName.toLowerCase().includes(q))
    );
  }, [data, filter, search]);

  const chips: { id: AttendanceStatus | 'all'; label: string; n: number }[] = data
    ? [
        { id: 'all', label: 'Barchasi', n: data.items.length },
        { id: 'present', label: 'Keldi', n: data.summary.present },
        { id: 'late', label: 'Kechikdi', n: data.summary.late },
        { id: 'absent', label: 'Kelmadi', n: data.summary.absent },
        ...(data.summary.excused ? [{ id: 'excused' as const, label: 'Sababli', n: data.summary.excused }] : []),
        { id: 'leave', label: "Ta'tilda", n: data.summary.leave },
        ...(data.summary.not_yet ? [{ id: 'not_yet' as const, label: 'Hali kelmagan', n: data.summary.not_yet }] : []),
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Davomat</h1>
          <p className="text-sm text-slate-600">
            Face ID apparati ma&apos;lumotlari asosida
            {data && ` · ish vaqti ${data.settings.workStart}–${data.settings.workEnd}`}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer" onClick={() => setDate((d) => shiftDate(d, -1))} aria-label="Oldingi kun">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input type="date" className={inputCls} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Sana" />
          <button type="button" className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer" onClick={() => setDate((d) => shiftDate(d, 1))} aria-label="Keyingi kun">
            <ChevronRight className="w-4 h-4" />
          </button>
          {date !== todayIso() && (
            <button type="button" className="px-3 py-2 text-xs font-semibold text-blue-700 hover:underline cursor-pointer" onClick={() => setDate(todayIso())}>
              Bugun
            </button>
          )}
        </div>
      </div>

      {isHr && (
        <DavomatSyncPanel
          employees={employees}
          onChanged={load}
          onEmployeesChanged={async () => {
            await onEmployeesChanged?.();
            await load();
          }}
          onNotify={onNotify}
        />
      )}

      {isHr && <ImportPanel employees={employees} onImported={load} onNotify={onNotify} />}

      {error && <div role="alert" className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}

      <div className={`${card} overflow-hidden`}>
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setFilter(c.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
                  filter === c.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {c.label} <span className="font-mono tabular-nums">{c.n}</span>
              </button>
            ))}
          </div>
          <input type="search" className={`${inputCls} lg:w-64`} placeholder="Xodimni qidirish..." value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Xodimni qidirish" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <th className="py-3 px-5">Xodim</th>
                <th className="py-3 px-4">Bo&apos;lim</th>
                <th className="py-3 px-4">Keldi</th>
                <th className="py-3 px-4">Ketdi</th>
                <th className="py-3 px-5">Holati</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data === null && !error && (
                <tr><td colSpan={5} className="p-6 text-center text-slate-500">Yuklanmoqda...</td></tr>
              )}
              {data && items.length === 0 && (
                <tr><td colSpan={5} className="p-6 text-center text-slate-500">Ma&apos;lumot yo&apos;q.</td></tr>
              )}
              {items.map((i) => (
                <tr key={i.employeeId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-5">
                    <div className="font-semibold text-slate-900">{i.fullName}</div>
                    <div className="text-xs text-slate-500">{i.positionTitle ?? ''}</div>
                  </td>
                  <td className="py-3 px-4 text-slate-600">{i.departmentName ?? '—'}</td>
                  <td className="py-3 px-4 font-mono tabular-nums">{i.firstIn ?? '—'}</td>
                  <td className="py-3 px-4 font-mono tabular-nums">
                    {i.lastOut ?? '—'}
                    {i.earlyLeaveMinutes > 0 && <span className="ml-1.5 text-xs text-amber-700">(−{i.earlyLeaveMinutes} daq.)</span>}
                  </td>
                  <td className="py-3 px-5"><StatusBadge day={i} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {isHr && <ManualCheckinPanel date={date} employees={employees} onChanged={load} onNotify={onNotify} />}

      {isHr && <SettingsPanel onSaved={load} onNotify={onNotify} />}
    </div>
  );
};

// ---- HR: import + unmatched names ------------------------------------------------------

const ImportPanel: React.FC<{ employees: Employee[]; onImported: () => Promise<void>; onNotify: (msg: string) => void }> = ({
  employees,
  onImported,
  onNotify,
}) => {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AttendanceImportResult | null>(null);
  const [unmatched, setUnmatched] = useState<AttendanceUnmatched[]>([]);
  const [history, setHistory] = useState<AttendanceImportEntry[]>([]);
  const [showHelp, setShowHelp] = useState(false);
  const [choice, setChoice] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    try {
      const [u, h] = await Promise.all([attendanceApi.unmatched(), attendanceApi.imports()]);
      setUnmatched(u);
      setHistory(h);
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }, [onNotify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const upload = async (file: File) => {
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      onNotify("Faqat .xlsx yoki .csv fayl. Eski .xls bo'lsa, Excel'da ochib .xlsx qilib saqlang.");
      return;
    }
    setBusy(true);
    try {
      const r = await attendanceApi.importFile(file);
      setResult(r);
      await Promise.all([onImported(), refresh()]);
      onNotify(`Import tugadi: ${r.matched} ta yozuv xodimlarga bog'landi.`);
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const link = async (u: AttendanceUnmatched) => {
    const empId = Number(choice[u.nameKey]);
    if (!empId) return;
    try {
      const r = await attendanceApi.linkName(u.nameKey, empId);
      await Promise.all([onImported(), refresh()]);
      onNotify(`"${u.name}" xodimga bog'landi (${r.linked} ta yozuv).`);
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };

  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <FileSpreadsheet className="w-5 h-5 text-blue-600" />
          <div>
            <h2 className="text-base font-bold text-slate-900">Face ID ma&apos;lumotlarini yuklash</h2>
            <p className="text-xs text-slate-500">iVMS-4200 dan eksport qilingan .xlsx yoki .csv fayl. Bir faylni qayta yuklash xavfsiz.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer" onClick={() => setShowHelp((v) => !v)}>
            Qanday olinadi?
          </button>
          <input
            ref={ref}
            type="file"
            accept=".xlsx,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void upload(f);
            }}
          />
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => ref.current?.click()}>
            <Upload className="w-3.5 h-3.5" />
            {busy ? 'Yuklanmoqda...' : 'Fayl yuklash'}
          </button>
        </div>
      </div>

      {showHelp && (
        <ol className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 list-decimal list-inside">
          <li>Kompyuterda iVMS-4200 dasturini oching.</li>
          <li>&quot;Time &amp; Attendance&quot; (yoki &quot;Access Control → Search Event&quot;) bo&apos;limiga kiring.</li>
          <li>Kerakli sanalarni tanlab, kelib-ketish yozuvlarini (Original records / Transaction) qidiring.</li>
          <li>&quot;Export&quot; tugmasi bilan Excel (.xlsx) yoki CSV faylga saqlang va shu yerga yuklang.</li>
          <li>Faylda kamida xodim ismi (Name) va vaqt (Time yoki Date + Time) ustunlari bo&apos;lishi kerak.</li>
        </ol>
      )}

      {result && (
        <div className="text-sm bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-emerald-900">
          <strong>{result.total}</strong> ta yozuv o&apos;qildi ({result.periodFrom.slice(0, 16)} — {result.periodTo.slice(0, 16)}):{' '}
          {result.matched} ta bog&apos;landi, {result.duplicate} ta avval yuklangan
          {result.unmatched > 0 && <>, <strong className="text-amber-800">{result.unmatched} ta ism topilmadi</strong></>}
          {result.skipped > 0 && <>, {result.skipped} ta qator o&apos;tkazib yuborildi</>}.
        </div>
      )}

      {unmatched.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Link2 className="w-4 h-4 text-amber-600" /> Topilmagan ismlar — xodimga bog&apos;lang (bir marta)
          </h3>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {unmatched.map((u) => (
              <div key={u.nameKey} className="p-3 flex flex-col md:flex-row md:items-center gap-2 md:gap-4">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">{u.name}</div>
                  <div className="text-xs text-slate-500">
                    {u.count} ta yozuv · oxirgisi {u.lastSeen.slice(0, 16)}
                    {u.devicePersonId && ` · ID: ${u.devicePersonId}`}
                  </div>
                </div>
                <select
                  className={`${inputCls} md:w-72`}
                  value={choice[u.nameKey] ?? ''}
                  onChange={(e) => setChoice((c) => ({ ...c, [u.nameKey]: e.target.value }))}
                  aria-label={`${u.name} uchun xodim`}
                >
                  <option value="">— Xodimni tanlang —</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.raw.id}>{e.fullName}</option>
                  ))}
                </select>
                <button type="button" className={btnPrimary} disabled={!choice[u.nameKey]} onClick={() => void link(u)}>
                  Bog&apos;lash
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-semibold text-slate-700">Importlar tarixi ({history.length})</summary>
          <ul className="mt-2 divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {history.map((h) => (
              <li key={h.id} className="p-2.5 flex flex-wrap justify-between gap-2">
                <span>{formatDateTime(h.createdAt)} · {h.fileName} · {h.uploadedBy ?? '—'}</span>
                <span className="tabular-nums">{h.total} ta: {h.matched} bog&apos;landi, {h.unmatched} topilmadi, {h.duplicate} takror</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
};

// ---- HR: work schedule ------------------------------------------------------------------

const SettingsPanel: React.FC<{ onSaved: () => Promise<void>; onNotify: (msg: string) => void }> = ({ onSaved, onNotify }) => {
  const [s, setS] = useState<AttendanceSettings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    attendanceApi.settings().then(setS).catch((e) => onNotify(errorMessage(e)));
  }, [onNotify]);
  if (!s) return null;
  return (
    <form
      className={`${card} p-5 space-y-4`}
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
          setS(await attendanceApi.saveSettings(s));
          await onSaved();
          onNotify('Ish vaqti saqlandi.');
        } catch (err) {
          onNotify(errorMessage(err));
        } finally {
          setSaving(false);
        }
      }}
    >
      <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
        <Settings2 className="w-5 h-5 text-blue-600" /> Ish vaqti
      </h2>
      <div className="flex flex-wrap items-end gap-4">
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Boshlanishi</span>
          <input type="time" className={inputCls} required value={s.workStart} onChange={(e) => setS({ ...s, workStart: e.target.value })} />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Tugashi</span>
          <input type="time" className={inputCls} required value={s.workEnd} onChange={(e) => setS({ ...s, workEnd: e.target.value })} />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Kechikishga ruxsat (daq.)</span>
          <input type="number" min={0} max={180} className={`${inputCls} w-28`} value={s.lateGraceMinutes} onChange={(e) => setS({ ...s, lateGraceMinutes: Number(e.target.value) })} />
        </label>
        <fieldset className="space-y-1">
          <legend className="block text-xs font-medium text-slate-700 mb-1">Ish kunlari</legend>
          <div className="flex gap-1">
            {WEEKDAYS.map((w, i) => {
              const day = i + 1;
              const on = s.workDays.includes(day);
              return (
                <button
                  key={w}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setS({ ...s, workDays: on ? s.workDays.filter((d) => d !== day) : [...s.workDays, day].sort() })}
                  className={`w-9 h-9 text-xs font-semibold rounded-lg cursor-pointer ${on ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  {w}
                </button>
              );
            })}
          </div>
        </fieldset>
        <button type="submit" className={btnPrimary} disabled={saving || s.workDays.length === 0}>
          {saving ? 'Saqlanmoqda...' : 'Saqlash'}
        </button>
      </div>
    </form>
  );
};

// ---- Employee cabinet -------------------------------------------------------------------

export const AttendanceCabinetView: React.FC<{ employee: Employee }> = ({ employee }) => {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [data, setData] = useState<AttendanceMonth | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    attendanceApi
      .month(employee.raw.id, month)
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [employee.raw.id, month]);

  const t = data?.totals;
  const [y, m] = month.split('-').map(Number);
  const monthLabel = formatDateUz(`${month}-01`).replace(/^1-/, '').replace(` ${y}-yil`, ` ${y}`);

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Davomat</h1>
          <p className="text-sm text-slate-600">
            Face ID apparati bo&apos;yicha kelib-ketishlaringiz
            {data && ` · ish vaqti ${data.settings.workStart}–${data.settings.workEnd}`}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer" onClick={() => setMonth((v) => shiftMonth(v, -1))} aria-label="Oldingi oy">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-3 text-sm font-semibold text-slate-900 min-w-32 text-center capitalize">{monthLabel}</span>
          <button
            type="button"
            className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer disabled:opacity-40"
            disabled={month >= todayIso().slice(0, 7)}
            onClick={() => setMonth((v) => shiftMonth(v, 1))}
            aria-label="Keyingi oy"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {error && <div role="alert" className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        {[
          ['Ish kunlari', t?.workdays],
          ['Keldi', t?.present],
          ['Kechikdi', t ? `${t.late}${t.lateMinutes ? ` (${t.lateMinutes} daq.)` : ''}` : undefined],
          ['Kelmadi', t?.absent],
          ['Sababli kelmadi', t?.excused],
          ["Ta'tilda", t?.leave],
        ].map(([label, v]) => (
          <div key={String(label)} className={`${card} p-4 space-y-1`}>
            <div className="text-xs text-slate-500">{label}</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums">{v ?? '…'}</div>
          </div>
        ))}
      </div>

      <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <th className="py-3 px-5">Sana</th>
                <th className="py-3 px-4">Keldi</th>
                <th className="py-3 px-4">Ketdi</th>
                <th className="py-3 px-5">Holati</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!data && !error && <tr><td colSpan={4} className="p-6 text-center text-slate-500">Yuklanmoqda...</td></tr>}
              {data?.days.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-slate-500">Bu oy uchun ma&apos;lumot yo&apos;q.</td></tr>}
              {data?.days
                .filter((d) => d.status !== 'future')
                .map((d) => {
                  const wd = WEEKDAYS[(new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7];
                  return (
                    <tr key={d.date} className={d.status === 'weekend' ? 'bg-slate-50/60' : ''}>
                      <td className="py-2.5 px-5 tabular-nums">
                        <span className="font-medium text-slate-900">{d.date.slice(8)}.{String(m).padStart(2, '0')}</span>
                        <span className="ml-2 text-xs text-slate-500">{wd}</span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums">{d.firstIn ?? '—'}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums">
                        {d.lastOut ?? '—'}
                        {d.earlyLeaveMinutes > 0 && <span className="ml-1.5 text-xs text-amber-700">(−{d.earlyLeaveMinutes} daq.)</span>}
                      </td>
                      <td className="py-2.5 px-5"><StatusBadge day={d} /></td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-xs text-slate-500 flex items-center gap-1.5">
        <CalendarClock className="w-3.5 h-3.5" />
        Ma&apos;lumot HR bo&apos;limi Face ID apparatidan yuklaganda yangilanadi. Xato bo&apos;lsa, HR bo&apos;limiga murojaat qiling.
      </p>
    </div>
  );
};

// ---- Dashboard card --------------------------------------------------------------------

export const TodayAttendanceCard: React.FC<{ onOpen: () => void }> = ({ onOpen }) => {
  const [data, setData] = useState<AttendanceDaily | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    attendanceApi.daily(todayIso()).then(setData).catch(() => setFailed(true));
  }, []);
  if (failed) return null;
  const s = data?.summary;
  const cells: [string, number | undefined, string][] = [
    ['Keldi', s ? s.present : undefined, 'text-emerald-700'],
    ['Kechikdi', s?.late, 'text-amber-700'],
    ['Kelmadi', s?.absent, 'text-red-700'],
    ["Ta'tilda", s?.leave, 'text-blue-700'],
  ];
  return (
    <button type="button" onClick={onOpen} className={`${card} w-full p-5 space-y-3 text-left hover:border-blue-300 transition-colors cursor-pointer`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <CalendarClock className="w-5 h-5 text-blue-600 shrink-0" />
          <h3 className="text-base font-bold text-slate-900">Bugungi davomat</h3>
        </div>
        {s && s.not_yet > 0 && <span className="text-xs text-slate-500">{s.not_yet} nafar hali kelmagan</span>}
      </div>
      {data && data.summary.weekend === data.items.length && data.items.length > 0 ? (
        <p className="text-sm text-slate-500">Bugun dam olish kuni.</p>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          {cells.map(([label, v, cls]) => (
            <div key={label}>
              <div className={`text-xl font-bold font-mono tabular-nums ${cls}`}>{v ?? '…'}</div>
              <div className="text-[11px] text-slate-500">{label}</div>
            </div>
          ))}
        </div>
      )}
    </button>
  );
};

/** Compact attendance summary for one employee and month (used in the evaluation form). */
export const AttendanceHint: React.FC<{ employeeId: number; month: string }> = ({ employeeId, month }) => {
  const [t, setT] = useState<AttendanceMonth['totals'] | null>(null);
  useEffect(() => {
    let alive = true;
    setT(null);
    attendanceApi
      .month(employeeId, month)
      .then((d) => alive && setT(d.totals))
      .catch(() => alive && setT(null));
    return () => {
      alive = false;
    };
  }, [employeeId, month]);
  if (!t || t.workdays === 0) return null;
  return (
    <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
      Davomat ({month}): {t.workdays} ish kunidan {t.present + t.late} kun kelgan, {t.late} marta kechikkan
      {t.lateMinutes ? ` (${t.lateMinutes} daq.)` : ''}, {t.absent} kun kelmagan{t.excused ? `, ${t.excused} kun sababli` : ''}
      {t.leave ? `, ${t.leave} kun ta'tilda` : ''}.
    </p>
  );
};
