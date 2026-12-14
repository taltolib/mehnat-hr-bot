import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Settings2, Trophy, X } from 'lucide-react';
import { errorMessage } from '../lib/api';
import {
  ratingApi,
  type Leaderboard,
  type RatingCard,
  type RatingCriterion,
  type RatingEntry,
  type RatingMeta,
  type RatingStatus,
} from '../services/ratingService';

interface Props {
  /** Cabinet shows the employee's own card; management shows the review tools. */
  mode: 'admin' | 'cabinet';
  /** HR: awards take effect at once, reviews requests, sets starting points. */
  canManage: boolean;
  /** Department heads and direct managers: their entries wait for HR. */
  canPropose: boolean;
  selfEmployeeId: number | null;
  /** Employees the caller may open and award (already scoped by the server). */
  employees: { id: number; name: string }[];
  onNotify: (msg: string) => void;
}

const CARD = 'bg-white border border-slate-200 rounded-2xl';
const INPUT = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const BUTTON = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

const STATUS: Record<RatingStatus, { label: string; className: string }> = {
  pending: { label: 'Kutilmoqda', className: 'text-amber-700' },
  approved: { label: 'Tasdiqlangan', className: 'text-emerald-700' },
  rejected: { label: 'Rad etilgan', className: 'text-rose-700' },
  revoked: { label: 'Bekor qilingan', className: 'text-slate-500' },
};

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const pointsClass = (n: number) => (n < 0 ? 'text-rose-700' : 'text-emerald-700');

function RankCard({ card }: { card: RatingCard }) {
  const { rank, nextRank, totalPoints } = card;
  const progress = nextRank
    ? Math.min(100, Math.max(0, ((totalPoints - rank.from) / (nextRank.from - rank.from)) * 100))
    : 100;
  return (
    <section className={`${CARD} p-5 space-y-4`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500">{card.fullName}</p>
          <h2 className="text-xl font-bold text-slate-900">
            <span aria-hidden="true">{rank.badge}</span> {rank.title}
          </h2>
          <p className="text-sm text-slate-600">{rank.subtitle}</p>
        </div>
        <dl className="flex gap-6 text-right">
          <div>
            <dt className="text-xs text-slate-500">Jami ball</dt>
            <dd className="text-2xl font-bold tabular-nums text-slate-900">{totalPoints}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Shu oy</dt>
            <dd className={`text-2xl font-bold tabular-nums ${pointsClass(card.monthPoints)}`}>{signed(card.monthPoints)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Yulduz</dt>
            <dd className="text-2xl font-bold tabular-nums text-slate-900">{card.stars}</dd>
          </div>
        </dl>
      </div>
      <div>
        <div
          className="h-2 rounded-full bg-slate-100 overflow-hidden"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Keyingi unvongacha"
        >
          <div className="h-full bg-blue-600" style={{ width: `${progress}%` }} />
        </div>
        <p className="mt-1.5 text-xs text-slate-500">
          {nextRank ? `${nextRank.title} unvonigacha ${nextRank.missing} ball qoldi` : 'Eng yuqori unvon'}
        </p>
      </div>
    </section>
  );
}

function EntryHistory({
  entries,
  labelOf,
  onRevoke,
}: {
  entries: RatingEntry[];
  labelOf: (key: string) => string;
  onRevoke?: (entry: RatingEntry) => void;
}) {
  if (!entries.length) return <p className="p-5 text-sm text-slate-500">Hozircha ball yozuvlari yo&apos;q.</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {entries.map((e) => (
        <li key={e.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-sm">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-slate-900">{labelOf(e.criterion)}</p>
            <p className="text-xs text-slate-500">
              {e.period} · {e.submittedByName} · <span className={STATUS[e.status].className}>{STATUS[e.status].label}</span>
            </p>
            {e.comment && <p className="mt-1 text-slate-600 break-words">{e.comment}</p>}
            {e.reviewNote && <p className="mt-1 text-xs text-slate-500 break-words">Izoh: {e.reviewNote}</p>}
          </div>
          <div className="flex items-center gap-3">
            <span className={`font-bold tabular-nums ${e.status === 'approved' ? pointsClass(e.points) : e.status === 'pending' ? 'text-slate-500' : 'text-slate-400 line-through'}`}>
              {signed(e.points)}
            </span>
            {onRevoke && e.status === 'approved' && (
              <button type="button" onClick={() => onRevoke(e)} className="text-xs font-semibold text-slate-500 hover:text-rose-700 cursor-pointer">
                Bekor qilish
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function EntryForm({
  title,
  submitLabel,
  criteria,
  employees,
  fixedEmployeeId,
  period,
  requireComment,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  criteria: RatingCriterion[];
  employees: { id: number; name: string }[];
  fixedEmployeeId: number | null;
  period: string;
  requireComment: boolean;
  onSubmit: (body: { employeeId: number; period: string; criterion: string; points: number; comment: string }) => Promise<void>;
}) {
  const [employeeId, setEmployeeId] = useState('');
  const [criterionKey, setCriterionKey] = useState(criteria[0]?.key ?? '');
  const [points, setPoints] = useState(criteria[0]?.defaultPoints ?? 0);
  const [entryPeriod, setEntryPeriod] = useState(period);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const criterion = criteria.find((c) => c.key === criterionKey);
  const commentNeeded = requireComment || criterionKey === 'penalty';

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const target = fixedEmployeeId ?? Number(employeeId);
    if (!target) return;
    setBusy(true);
    try {
      await onSubmit({ employeeId: target, period: entryPeriod, criterion: criterionKey, points, comment });
      setComment('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className={`${CARD} p-5 space-y-3`}>
      <h2 className="font-bold text-slate-900">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {fixedEmployeeId === null && (
          <label className="block text-sm font-medium text-slate-700">
            Xodim
            <select required value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={`${INPUT} mt-1`}>
              <option value="">Tanlang</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-sm font-medium text-slate-700">
          Mezon
          <select
            value={criterionKey}
            onChange={(e) => {
              setCriterionKey(e.target.value);
              setPoints(criteria.find((c) => c.key === e.target.value)?.defaultPoints ?? 0);
            }}
            className={`${INPUT} mt-1`}
          >
            {criteria.map((c) => (
              <option key={c.key} value={c.key}>{c.label}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-700">
          Ball
          {criterion?.options ? (
            <select value={points} onChange={(e) => setPoints(Number(e.target.value))} disabled={criterion.options.length === 1} className={`${INPUT} mt-1`}>
              {criterion.options.map((o) => (
                <option key={o} value={o}>{signed(o)}</option>
              ))}
            </select>
          ) : (
            <input
              type="number"
              required
              min={criterion?.min}
              max={criterion?.max}
              value={points}
              onChange={(e) => setPoints(Number(e.target.value))}
              className={`${INPUT} mt-1`}
            />
          )}
        </label>
        <label className="block text-sm font-medium text-slate-700">
          Oy
          <input type="month" required max={period} value={entryPeriod} onChange={(e) => setEntryPeriod(e.target.value)} className={`${INPUT} mt-1`} />
        </label>
      </div>
      <label className="block text-sm font-medium text-slate-700">
        {criterionKey === 'penalty' ? 'Jarima sababi' : commentNeeded ? 'Nima qildingiz?' : 'Izoh (ixtiyoriy)'}
        <textarea required={commentNeeded} maxLength={1000} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <button type="submit" disabled={busy} className={`${BUTTON} bg-blue-600 text-white hover:bg-blue-700`}>
        {submitLabel}
      </button>
    </form>
  );
}

function ProfileEditor({
  row,
  offices,
  ranks,
  onSave,
  onClose,
}: {
  row: { employeeId: number; fullName: string; basePoints: number; office: string | null; assignedRank: number | null };
  offices: string[];
  ranks: { level: number; title: string; badge: string; from: number }[];
  onSave: (basePoints: number, office: string | null, assignedRank: number | null) => Promise<void>;
  onClose: () => void;
}) {
  const [base, setBase] = useState(row.basePoints);
  const [rank, setRank] = useState(row.assignedRank ? String(row.assignedRank) : '');
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(ev) => {
        ev.preventDefault();
        void onSave(base, row.office, rank ? Number(rank) : null);
      }}
    >
      <label className="block text-xs font-medium text-slate-700">
        Boshlang&apos;ich ball
        <input type="number" autoFocus min={0} max={1000000} required value={base} onChange={(e) => setBase(Number(e.target.value))} className={`${INPUT} mt-1 w-28`} />
      </label>
      <div className="block text-xs font-medium text-slate-700">
        Filial
        <div className="mt-1 px-3 py-2 text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg w-40 truncate" title="Xodim ma'lumotlarida o'zgartiriladi">
          {row.office ?? 'Belgilanmagan'}
        </div>
      </div>
      <label className="block text-xs font-medium text-slate-700">
        Unvon
        <select value={rank} onChange={(e) => setRank(e.target.value)} className={`${INPUT} mt-1 w-56`}>
          <option value="">Ball bo&apos;yicha (avtomatik)</option>
          {ranks.map((r) => (
            <option key={r.level} value={r.level}>{r.badge} {r.title} (kamida)</option>
          ))}
        </select>
      </label>
      <button type="submit" className={`${BUTTON} bg-blue-600 text-white hover:bg-blue-700`}>Saqlash</button>
      <button type="button" onClick={onClose} className={`${BUTTON} border border-slate-300 text-slate-700 hover:bg-slate-50`}>Yopish</button>
    </form>
  );
}

export const RatingPointsView: React.FC<Props> = ({ mode, canManage, canPropose, selfEmployeeId, employees, onNotify }) => {
  const [meta, setMeta] = useState<RatingMeta | null>(null);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [period, setPeriod] = useState('');
  const [office, setOffice] = useState('');
  const [pending, setPending] = useState<RatingEntry[]>([]);
  const [card, setCard] = useState<RatingCard | null>(null);
  const [openId, setOpenId] = useState<number | null>(mode === 'cabinet' ? selfEmployeeId : null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const showTools = mode === 'admin' && (canManage || canPropose);
  const openable = useMemo(() => new Set(employees.map((e) => e.id)), [employees]);

  const refresh = useCallback(async () => {
    if (!period) return;
    try {
      const [b, p] = await Promise.all([
        ratingApi.leaderboard(period, office, mode === 'admin' && !canManage),
        mode === 'admin' && canManage ? ratingApi.pending() : Promise.resolve([]),
      ]);
      setBoard(b);
      setPending(p);
      setCard(openId !== null ? await ratingApi.card(openId) : null);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [period, office, mode, canManage, openId]);

  // Live updates: someone gave points or approved a certificate.
  useEffect(() => {
    const onChanged = () => void refresh();
    window.addEventListener('hr:changed', onChanged);
    return () => window.removeEventListener('hr:changed', onChanged);
  }, [refresh]);

  useEffect(() => {
    ratingApi
      .meta()
      .then((m) => {
        setMeta(m);
        setPeriod(m.currentPeriod);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      onNotify(done);
      await refresh();
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };

  const labelOf = (key: string) => meta?.criteria.find((c) => c.key === key)?.label ?? key;

  const revoke = (entry: RatingEntry) => {
    const note = window.prompt('Bekor qilish sababi:');
    if (note === null) return;
    void run(() => ratingApi.review(entry.id, 'revoke', note), 'Ball bekor qilindi');
  };
  const reject = (entry: RatingEntry) => {
    const note = window.prompt('Rad etish sababi:');
    if (note === null) return;
    void run(() => ratingApi.review(entry.id, 'reject', note), 'Ariza rad etildi');
  };

  if (error && !board) return <div className={`${CARD} p-6 text-sm text-rose-700`} role="alert">{error}</div>;
  if (!meta || !board) return <div className={`${CARD} p-6 text-sm text-slate-500`}>Yuklanmoqda...</div>;

  const editing = board.rows.find((r) => r.employeeId === editingId);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-slate-900">Ball reytingi</h1>
        <p className="text-sm text-slate-600">
          Oylik ballar, unvonlar va nominatsiyalar. Jami ball boshlang&apos;ich ball va barcha tasdiqlangan oylik ballardan iborat.
        </p>
      </header>

      {error && <div className={`${CARD} p-4 text-sm text-rose-700`} role="alert">{error}</div>}

      {mode === 'cabinet' && card && <RankCard card={card} />}

      {mode === 'cabinet' && selfEmployeeId !== null && (
        <EntryForm
          title="Ball uchun ariza"
          submitLabel="HR'ga yuborish"
          criteria={meta.criteria.filter((c) => c.selfSubmit)}
          employees={[]}
          fixedEmployeeId={selfEmployeeId}
          period={meta.currentPeriod}
          requireComment
          onSubmit={(body) => run(() => ratingApi.submit(body), 'Ariza HR ga yuborildi')}
        />
      )}

      {mode === 'admin' && canManage && pending.length > 0 && (
        <section className={CARD}>
          <h2 className="px-5 pt-5 pb-3 font-bold text-slate-900">Tasdiqlash kutilmoqda ({pending.length})</h2>
          <ul className="divide-y divide-slate-100">
            {pending.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-slate-900">
                    {e.employeeName}: {labelOf(e.criterion)} <span className={`tabular-nums ${pointsClass(e.points)}`}>{signed(e.points)}</span>
                  </p>
                  <p className="text-xs text-slate-500">{e.period} · {e.submittedByName}</p>
                  {e.comment && <p className="mt-1 text-slate-600 break-words">{e.comment}</p>}
                </div>
                <div className="flex gap-2">
                  {e.employeeId !== selfEmployeeId && (
                    <>
                      <button type="button" onClick={() => void run(() => ratingApi.review(e.id, 'approve'), 'Ball tasdiqlandi')} className={`${BUTTON} bg-emerald-700 text-white hover:bg-emerald-800`}>
                        <Check className="w-4 h-4" /> Tasdiqlash
                      </button>
                      <button type="button" onClick={() => reject(e)} className={`${BUTTON} border border-slate-300 text-slate-700 hover:bg-slate-50`}>
                        <X className="w-4 h-4" /> Rad etish
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {showTools && (
        <EntryForm
          title={canManage ? 'Ball yozish' : "HR'ga ball taklif qilish"}
          submitLabel={canManage ? 'Yozish' : 'Taklif yuborish'}
          criteria={meta.criteria.filter((c) => !c.auto)}
          employees={employees.filter((e) => e.id !== selfEmployeeId)}
          fixedEmployeeId={null}
          period={meta.currentPeriod}
          requireComment={false}
          onSubmit={(body) => run(() => ratingApi.submit(body), canManage ? 'Ball yozildi' : 'Taklif HR ga yuborildi')}
        />
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm font-medium text-slate-700">
          Oy
          <input type="month" max={meta.currentPeriod} value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} className={`${INPUT} mt-1 w-44`} />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          Filial
          <select value={office} onChange={(e) => setOffice(e.target.value)} className={`${INPUT} mt-1 w-44`}>
            <option value="">Barcha filiallar</option>
            {meta.offices.map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        </label>
      </div>

      {/* Bilim Sherifi has its own table below, so it is not repeated as a small card. */}
      <section aria-label="Oylik nominatsiyalar" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {board.nominations.filter((n) => n.key !== 'reader').map((n) => (
          <article key={n.key} className={`${CARD} p-4`}>
            <p className="font-bold text-slate-900"><span aria-hidden="true">{n.icon}</span> {n.title}</p>
            <p className="text-xs text-slate-500">{n.meaning}</p>
            <p className="mt-2 text-sm text-slate-800 break-words">
              {n.winners.length === 0
                ? 'Hali yo\'q'
                : n.winners.slice(0, 3).map((w) => w.fullName).join(', ')}
              {n.winners.length > 3 && ` va yana ${n.winners.length - 3} kishi`}
            </p>
          </article>
        ))}
      </section>

      <section aria-label="Bilim Sherifi reytingi" className={`${CARD} overflow-hidden`}>
        <div className="px-5 pt-5 pb-3">
          <h2 className="font-bold text-slate-900"><span aria-hidden="true">📚</span> Bilim Sherifi reytingi: {board.period}</h2>
          <p className="text-xs text-slate-500">Kitobxonlik va malaka oshirish ballari hamda bilim testidan olingan ballar. Ball teng bo&apos;lsa, test natijasi yaxshirog&apos;i yuqorida.</p>
        </div>
        {board.knowledge.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-slate-500">Bu oyda hali ball yoki test natijasi yo&apos;q.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-5 w-14">O&apos;rin</th>
                  <th className="py-3 px-4">Xodim</th>
                  <th className="py-3 px-4 text-right">Kitob va malaka</th>
                  <th className="py-3 px-4 text-right">Bilim testi</th>
                  <th className="py-3 px-4 text-right">Test natijasi</th>
                  <th className="py-3 px-5 text-right">Jami</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {board.knowledge.map((k) => (
                  <tr key={k.employeeId}>
                    <td className="py-3 px-5 font-bold tabular-nums text-slate-700">
                      {k.place <= 3 && k.points > 0 ? ['🥇', '🥈', '🥉'][k.place - 1] : ''} {k.place}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{k.fullName}</div>
                      {k.departmentName && <div className="text-xs text-slate-500">{k.departmentName}</div>}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums">{k.readingPoints}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{k.testPoints}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{k.testPercent === null ? '—' : `${k.testPercent}%`}</td>
                    <td className="py-3 px-5 text-right font-bold tabular-nums text-slate-900">{k.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={`${CARD} overflow-hidden`}>
        <h2 className="flex items-center gap-2 px-5 pt-5 pb-3 font-bold text-slate-900">
          <Trophy className="w-4 h-4 text-amber-600" /> Reyting taxtasi: {board.period}
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <th className="py-3 px-5 w-14">O&apos;rin</th>
                <th className="py-3 px-4">Xodim</th>
                <th className="py-3 px-4">Filial</th>
                <th className="py-3 px-4">Unvon</th>
                <th className="py-3 px-4 text-right">Shu oy</th>
                <th className="py-3 px-4 text-right">Jami</th>
                {canManage && mode === 'admin' && <th className="py-3 px-5 text-right">Amal</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {board.rows.map((r) => {
                const canOpen = mode === 'admin' && openable.has(r.employeeId);
                return (
                  <tr key={r.employeeId} className={r.employeeId === selfEmployeeId ? 'bg-blue-50/60' : 'hover:bg-slate-50/70'}>
                    <td className="py-3 px-5 font-mono tabular-nums font-bold text-slate-600">#{r.place}</td>
                    <td className="py-3 px-4">
                      {canOpen ? (
                        <button type="button" onClick={() => setOpenId(r.employeeId === openId ? null : r.employeeId)} className="font-semibold text-blue-600 hover:underline text-left cursor-pointer">
                          {r.fullName}
                        </button>
                      ) : (
                        <span className="font-semibold text-slate-900">{r.fullName}</span>
                      )}
                      <p className="text-xs text-slate-500">{r.departmentName ?? '—'}</p>
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{r.office ?? '—'}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span aria-hidden="true">{r.rank.badge}</span> {r.rank.title}
                    </td>
                    <td className={`py-3 px-4 text-right font-bold tabular-nums ${pointsClass(r.monthPoints)}`}>{signed(r.monthPoints)}</td>
                    <td className="py-3 px-4 text-right font-bold tabular-nums text-slate-900">{r.totalPoints}</td>
                    {canManage && mode === 'admin' && (
                      <td className="py-3 px-5 text-right">
                        <button type="button" onClick={() => setEditingId(r.employeeId)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-blue-600 cursor-pointer">
                          <Settings2 className="w-3.5 h-3.5" /> Sozlash
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {board.rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 px-5 text-center text-slate-500">Xodimlar topilmadi.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {editing && (
        // A dialog over the page: the table can be long, so a panel under it would open out of sight.
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rating-profile-title"
          onMouseDown={(e) => e.target === e.currentTarget && setEditingId(null)}
          onKeyDown={(e) => e.key === 'Escape' && setEditingId(null)}
        >
        <section className={`${CARD} w-full max-w-2xl p-6 space-y-4 shadow-lg`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="rating-profile-title" className="font-bold text-slate-900">Sozlash: {editing.fullName}</h2>
              <p className="text-xs text-slate-500">
                Hozir: <span aria-hidden="true">{editing.rank.badge}</span> {editing.rank.title} · jami {editing.totalPoints} ball
              </p>
            </div>
            <button type="button" onClick={() => setEditingId(null)} aria-label="Yopish" className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
          <ProfileEditor
            key={editing.employeeId}
            row={editing}
            offices={meta.offices}
            ranks={meta.ranks}
            onClose={() => setEditingId(null)}
            onSave={async (base, off, rank) => {
              await run(() => ratingApi.saveProfile(editing.employeeId, base, off, rank), 'Saqlandi');
              setEditingId(null);
            }}
          />
        </section>
        </div>
      )}

      {mode === 'admin' && card && <RankCard card={card} />}

      {card && (
        <section className={CARD}>
          <h2 className="px-5 pt-5 pb-3 font-bold text-slate-900">Ballar tarixi</h2>
          <EntryHistory entries={card.entries} labelOf={labelOf} onRevoke={mode === 'admin' && canManage ? revoke : undefined} />
        </section>
      )}

      <section className={`${CARD} p-5`}>
        <h2 className="font-bold text-slate-900 mb-3">Unvonlar</h2>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5 text-sm">
          {meta.ranks.map((rank, i) => {
            const next = meta.ranks[i + 1];
            return (
              <li key={rank.level} className="rounded-lg bg-slate-50 p-3">
                <p className="font-semibold text-slate-900"><span aria-hidden="true">{rank.badge}</span> {rank.title}</p>
                <p className="text-xs text-slate-500">{rank.subtitle}</p>
                <p className="text-xs tabular-nums text-slate-600 mt-1">{next ? `${rank.from} – ${next.from - 1} ball` : `${rank.from}+ ball`}</p>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs text-slate-500">Har 100 ball uchun 1 ta yulduz beriladi.</p>
      </section>
    </div>
  );
};
