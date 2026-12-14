import React, { useEffect, useState } from 'react';
import { BarChart3, Building2, Calendar, CalendarDays, CalendarRange, Edit3, Infinity as InfinityIcon, KeyRound, MapPin, Phone, Settings, Sun } from 'lucide-react';
import type { Employee } from '../types/hr';
import { errorMessage } from '../lib/api';
import { formatDateUz } from '../lib/dates';
import { ratingApi, type Standings, type StandingsRange } from '../services/ratingService';
import { EmployeeAvatar } from './VisualAssets';

/**
 * Admin «Bosh sahifa»: the signed-in person's profile as a slim strip, then the points
 * standings as a bar chart (2/3) over a day, a month or a year, with the daily sheet beside it (1/3).
 */

const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];

const RANGES: { id: StandingsRange; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'day', label: 'Kunlik', icon: Sun },
  { id: 'month', label: 'Oylik', icon: CalendarDays },
  { id: 'year', label: 'Yillik', icon: CalendarRange },
  { id: 'total', label: 'Umumiy', icon: InfinityIcon },
];

/** Bar colour by place: one green, the bottom row lightest, each row up a shade darker. */
const GREENS = ['bg-emerald-100', 'bg-emerald-200', 'bg-emerald-300', 'bg-emerald-400', 'bg-emerald-500', 'bg-emerald-600', 'bg-emerald-700', 'bg-emerald-800', 'bg-emerald-900'];
function barColor(index: number, count: number): string {
  if (count === 1) return GREENS[GREENS.length - 1];
  const fromBottom = count - 1 - index; // 0 = the bottom row
  return GREENS[Math.round((fromBottom * (GREENS.length - 1)) / Math.max(1, count - 1))];
}

function periodLabel(s: Standings): string {
  if (s.range === 'day') return formatDateUz(s.period);
  if (s.range === 'year') return `${s.period}-yil`;
  if (s.range === 'total') return 'Umumiy ball';
  const [y, m] = s.period.split('-').map(Number);
  return `${MONTHS[m - 1] ?? s.period} ${y}`;
}

export interface AccountInfo {
  username: string;
  fullName: string | null;
  roleLabel: string;
}

const editBtn = 'inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer whitespace-nowrap';

/**
 * Everyone signed in sees their profile here. An account without an employee card (an
 * administrator, say) shows its own name, role and login, and opens the settings.
 */
export const ProfileStrip: React.FC<{
  employee: Employee | null;
  account: AccountInfo;
  onEdit: (emp: Employee) => void;
  onOpenSettings?: () => void;
}> = ({ employee, account, onEdit, onOpenSettings }) => {
  if (!employee) {
    const name = account.fullName?.trim() || account.username;
    return (
      <section className="bg-white border border-slate-200 rounded-2xl px-5 py-4 flex flex-col md:flex-row md:items-center gap-4">
        <div className="flex items-center gap-4 min-w-0 flex-1">
          <EmployeeAvatar fullName={name} size="lg" zoomable={false} />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h1 className="text-lg font-bold text-slate-900 truncate">{name}</h1>
              <span className="text-sm text-slate-500">{account.roleLabel}</span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" />
                Login: {account.username}
              </span>
            </div>
          </div>
        </div>
        {onOpenSettings && (
          <button type="button" onClick={onOpenSettings} className={`${editBtn} shrink-0`}>
            <Settings className="w-4 h-4" />
            Profil sozlamalari
          </button>
        )}
      </section>
    );
  }
  const e = employee;
  const facts: { icon: React.ReactNode; text: string }[] = [{ icon: <KeyRound className="w-3.5 h-3.5" />, text: account.roleLabel }];
  if (e.department) facts.push({ icon: <Building2 className="w-3.5 h-3.5" />, text: e.department });
  if (e.branch) facts.push({ icon: <MapPin className="w-3.5 h-3.5" />, text: e.branch });
  if (e.raw.phone) facts.push({ icon: <Phone className="w-3.5 h-3.5" />, text: e.raw.phone });
  if (e.hireDate) facts.push({ icon: <Calendar className="w-3.5 h-3.5" />, text: `Ishda: ${e.tenureLabel}` });
  return (
    <section className="bg-white border border-slate-200 rounded-2xl px-5 py-4 flex flex-col md:flex-row md:items-center gap-4">
      <div className="flex items-center gap-4 min-w-0 flex-1">
        <EmployeeAvatar fullName={e.fullName} gender={e.gender} tone={e.avatarTone} photoUrl={e.photoUrl} size="lg" zoomable />
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h1 className="text-lg font-bold text-slate-900 truncate">{e.fullName}</h1>
            {e.position && <span className="text-sm text-slate-500 truncate">{e.position}</span>}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            {facts.map((f) => (
              <span key={f.text} className="inline-flex items-center gap-1.5">
                {f.icon}
                {f.text}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        {e.rank && (
          <div className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 tabular-nums">
            <span className="mr-1">{e.rank.badge}</span>
            <strong>{e.rank.title}</strong>
            {e.points !== null && <span className="ml-1.5 text-amber-800">· {e.points} ball</span>}
          </div>
        )}
        <button type="button" onClick={() => onEdit(e)} className={editBtn}>
          <Edit3 className="w-4 h-4" />
          Profilni tahrirlash
        </button>
      </div>
    </section>
  );
};

const RangeTabs: React.FC<{ value: StandingsRange; onChange: (r: StandingsRange) => void }> = ({ value, onChange }) => (
  <div role="tablist" aria-label="Reyting davri" className="inline-flex p-0.5 bg-slate-100 rounded-lg">
    {RANGES.map((r) => (
      <button
        key={r.id}
        type="button"
        role="tab"
        aria-selected={value === r.id}
        onClick={() => onChange(r.id)}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
          value === r.id ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <r.icon className="w-3.5 h-3.5" />
        {r.label}
      </button>
    ))}
  </div>
);

const CHART_ROWS = 6;

/** Same standings for everyone signed in (admin home and the employee's own home). */
export const RatingOverview: React.FC<{ onOpenEmployee?: (employeeId: number) => void; side: React.ReactNode }> = ({
  onOpenEmployee,
  side,
}) => {
  const [range, setRange] = useState<StandingsRange>('month');
  const [data, setData] = useState<Standings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    ratingApi
      .standings(range)
      .then((s) => live && setData(s))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [range]);

  // While another range loads, the old one stays in place, faded: the boxes keep their shape.
  const current = data;
  const loading = !data || data.range !== range;
  const fade = `transition-opacity duration-300 ${loading ? 'opacity-40' : 'opacity-100'}`;
  const positive = current ? current.rows.filter((r) => r.points > 0) : [];
  const chart = positive.slice(0, CHART_ROWS);
  const max = Math.max(1, ...chart.map((r) => r.points));

  const empty = (
    <p className="py-10 text-center text-sm text-slate-500">
      {range === 'day' ? 'Bugun hali ball yo\'q.' : range === 'total' ? 'Hali ball yo\'q.' : 'Bu davrda hali ball yo\'q.'}
    </p>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <section className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="w-5 h-5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900" title={current ? periodLabel(current) : undefined}>
              Xodimlar reytingi
            </h2>
          </div>
          <RangeTabs value={range} onChange={setRange} />
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className={`min-h-[18rem] ${fade}`} aria-busy={loading}>
        {!loading && chart.length === 0 && empty}
        {chart.length > 0 && (
          <>
            <ul className="space-y-3">
              {chart.map((r, i) => (
                <li key={r.employeeId}>
                  <button
                    type="button"
                    onClick={() => onOpenEmployee?.(r.employeeId)}
                    className="w-full grid grid-cols-[minmax(0,12rem)_1fr_3rem] sm:grid-cols-[minmax(0,16rem)_1fr_3.5rem] items-center gap-3 text-left cursor-pointer group"
                    title={`${r.fullName}: ${r.points} ball · ${r.rank.title}`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 text-center text-base tabular-nums shrink-0">
                        {r.place <= 3 ? ['🥇', '🥈', '🥉'][r.place - 1] : <span className="text-xs font-semibold text-slate-400">{r.place}</span>}
                      </span>
                      <EmployeeAvatar fullName={r.fullName} photoUrl={r.photoUrl} size="sm" zoomable={false} />
                      <span className="text-sm font-bold text-slate-900 truncate group-hover:text-blue-700">{r.fullName}</span>
                    </span>
                    <span className="h-6 bg-slate-50 rounded-md overflow-hidden">
                      <span
                        className={`block h-full rounded-md ${barColor(i, chart.length)} transition-[width] duration-500`}
                        style={{ width: `${Math.max(3, (r.points / max) * 100)}%` }}
                      />
                    </span>
                    <span className="text-sm font-bold text-slate-900 text-right tabular-nums">{r.points}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        </div>
      </section>

      {/* The right third: the daily sheet (or HR's overview of them), as tall as the chart. */}
      <div className="relative min-h-[22rem] lg:min-h-0">
        <div className="h-full lg:absolute lg:inset-0">{side}</div>
      </div>
    </div>
  );
};
