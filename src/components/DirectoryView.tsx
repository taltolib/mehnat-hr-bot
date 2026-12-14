import React, { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { EmployeeAvatar } from './VisualAssets';

interface Colleague {
  employeeId: number;
  fullName: string;
  departmentName: string | null;
  positionTitle: string | null;
  office: string | null;
  monthPoints: number;
  totalPoints: number;
  rank: { level: number; title: string; badge: string };
  photoUrl: string | null;
  /** Place in the company by points (equal points: by name; every place is different). */
  place: number;
}

const inputCls = 'px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';
const MEDAL: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };

const Place: React.FC<{ place: number }> = ({ place }) =>
  MEDAL[place] ? (
    <span className="inline-flex items-center gap-0.5 font-bold text-slate-900 tabular-nums" title={`${place}-o'rin`}>
      <span className="text-base leading-none" aria-hidden="true">{MEDAL[place]}</span>
      {place}
    </span>
  ) : (
    <span className="text-slate-500 tabular-nums" title={`${place}-o'rin`}>{place}</span>
  );

/**
 * Colleagues ranked by points with their place, for every employee (the same order as
 * HR's staff list; the director and the founder are not ranked). No personal data.
 * A table on wide screens, compact rows on phones: never wider than the screen.
 */
export const DirectoryView: React.FC<{ selfEmployeeId: number | null }> = ({ selfEmployeeId }) => {
  const [rows, setRows] = useState<Colleague[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');

  useEffect(() => {
    api
      .get<Colleague[]>('/api/directory')
      .then(setRows)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const departments = useMemo(
    () => [...new Set((rows ?? []).map((r) => r.departmentName).filter((d): d is string => Boolean(d)))].sort(),
    [rows]
  );
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => (!s || r.fullName.toLowerCase().includes(s)) && (!dept || r.departmentName === dept));
  }, [rows, q, dept]);
  const me = (r: Colleague) => r.employeeId === selfEmployeeId;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Xodimlar</h1>
        <p className="text-sm text-slate-600">Hamkasblaringiz ball bo&apos;yicha: o&apos;rni, unvoni va to&apos;plagan ballari.</p>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input type="search" className={`${inputCls} w-full pl-9`} placeholder="Ism bo'yicha qidirish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Ism bo'yicha qidirish" />
        </div>
        <select className={inputCls} value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Bo'lim">
          <option value="">Barcha bo&apos;limlar</option>
          {departments.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
      </div>

      {error && <p role="alert" className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</p>}
      {rows === null && !error && <p className="text-sm text-slate-500">Yuklanmoqda...</p>}
      {rows && shown.length === 0 && <p className="text-sm text-slate-500">Hech kim topilmadi.</p>}

      {shown.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {/* Wide screens: a table that fits the width */}
          <table className="hidden md:table w-full table-fixed text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 text-left">
                <th className="py-3 pl-5 pr-2 w-20">O&apos;rin</th>
                <th className="py-3 px-2.5">F.I.Sh.</th>
                <th className="py-3 px-2.5 w-[18%]">Lavozimi</th>
                <th className="py-3 px-2.5 w-[18%]">Bo&apos;limi</th>
                <th className="py-3 px-2.5 w-32">Unvon</th>
                <th className="py-3 pl-2.5 pr-5 w-32 text-right">Ball</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((r) => (
                <tr key={r.employeeId} className={me(r) ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'}>
                  <td className="py-3 pl-5 pr-2"><Place place={r.place} /></td>
                  <td className="py-3 px-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <EmployeeAvatar fullName={r.fullName} photoUrl={r.photoUrl} size="sm" />
                      <span className="font-semibold text-slate-900 truncate">
                        {r.fullName}
                        {me(r) && <span className="ml-1.5 text-xs font-normal text-blue-700">(siz)</span>}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-2.5 text-slate-700 truncate">{r.positionTitle ?? '—'}</td>
                  <td className="py-3 px-2.5 text-slate-600 truncate">{r.departmentName ?? '—'}</td>
                  <td className="py-3 px-2.5">
                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 text-xs font-semibold whitespace-nowrap">
                      <span aria-hidden="true">{r.rank.badge}</span> {r.rank.title}
                    </span>
                  </td>
                  <td className="py-3 pl-2.5 pr-5 text-right tabular-nums">
                    <div className="font-bold text-slate-900">{r.totalPoints} ball</div>
                    {r.monthPoints ? <div className="text-xs text-emerald-700">bu oy +{r.monthPoints}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Phones: one compact row per person */}
          <ul className="md:hidden divide-y divide-slate-100">
            {shown.map((r) => (
              <li key={r.employeeId} className={`flex items-center gap-3 px-4 py-3 ${me(r) ? 'bg-blue-50/70' : ''}`}>
                <span className="w-10 shrink-0 text-sm"><Place place={r.place} /></span>
                <EmployeeAvatar fullName={r.fullName} photoUrl={r.photoUrl} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {r.fullName}
                    {me(r) && <span className="ml-1 text-xs font-normal text-blue-700">(siz)</span>}
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    <span aria-hidden="true">{r.rank.badge}</span> {r.rank.title} · {[r.positionTitle, r.departmentName].filter(Boolean).join(' · ') || '—'}
                  </div>
                </div>
                <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900">{r.totalPoints}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
