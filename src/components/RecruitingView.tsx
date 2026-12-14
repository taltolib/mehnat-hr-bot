import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  MapPin,
  MessageSquare,
  Pencil,
  RotateCcw,
  Send,
  Star,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { errorMessage } from '../lib/api';
import { formatDateTime, formatDateUz, todayIso } from '../lib/dates';
import {
  recruitingApi,
  type CandidateCard,
  type CandidateFilter,
  type CandidatePage,
  type CandidateStatus,
  type Direction,
  type Interview,
  type InterviewLocation,
  type InviteInput,
} from '../services/recruitingService';

const card = 'bg-white border border-slate-200 rounded-2xl';
const inputCls = 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';
const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60';
const btnGhost =
  'inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-60';
const btnDanger =
  'inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer disabled:opacity-60';

const STATUS: Record<CandidateStatus, { label: string; cls: string }> = {
  new: { label: 'Yangi', cls: 'bg-blue-50 text-blue-800' },
  invited: { label: 'Suhbatga taklif qilindi', cls: 'bg-violet-50 text-violet-800' },
  reserved: { label: 'Zaxirada', cls: 'bg-slate-100 text-slate-700' },
  accepted: { label: 'Ishga olindi', cls: 'bg-emerald-50 text-emerald-800' },
  rejected: { label: 'Rad etildi', cls: 'bg-red-50 text-red-700' },
  deleted: { label: "O'chirilgan", cls: 'bg-slate-100 text-slate-500' },
};

const FILTERS: { id: CandidateFilter; label: string }[] = [
  { id: 'all', label: 'Barchasi' },
  { id: 'new', label: 'Yangi' },
  { id: 'top', label: 'Yuqori reyting (80+)' },
  { id: 'invited', label: 'Taklif qilingan' },
  { id: 'reserved', label: 'Zaxira' },
  { id: 'accepted', label: 'Ishga olingan' },
  { id: 'rejected', label: 'Rad etilgan' },
  { id: 'deleted', label: "O'chirilgan" },
];

const RECOMMENDATION: Record<string, string> = {
  'SUHBATGA TAKLIF QILISH': 'Suhbatga taklif qilish',
  'QOSHIMCHA TEKSHIRISH': "Qo'shimcha tekshirish",
  'RAD ETISH': 'Rad etish',
};

const StatusBadge: React.FC<{ status: CandidateStatus }> = ({ status }) => (
  <span className={`inline-flex px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap ${STATUS[status]?.cls ?? ''}`}>
    {STATUS[status]?.label ?? status}
  </span>
);

const Score: React.FC<{ value: number | null }> = ({ value }) => (
  <span
    className={`font-mono tabular-nums text-sm font-bold ${
      value === null ? 'text-slate-400' : value >= 80 ? 'text-emerald-700' : value >= 60 ? 'text-amber-700' : 'text-slate-600'
    }`}
  >
    {value ?? '—'}
  </span>
);

const dateOnly = (s: string | null) => (s ? formatDateUz(s.slice(0, 10)) : '—');

function weekRange(): { from: string; to: string } {
  const t = new Date(`${todayIso()}T00:00:00Z`);
  const dow = (t.getUTCDay() + 6) % 7;
  const from = new Date(t);
  from.setUTCDate(t.getUTCDate() - dow);
  const to = new Date(from);
  to.setUTCDate(from.getUTCDate() + 6);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

// ---- Page -----------------------------------------------------------------------------------

export const RecruitingView: React.FC<{
  canManage: boolean;
  onNotify: (msg: string) => void;
  onEmployeesChanged: () => Promise<unknown>;
}> = ({ canManage, onNotify, onEmployeesChanged }) => {
  const [tab, setTab] = useState<'candidates' | 'interviews' | 'settings'>('candidates');
  const [state, setState] = useState<{ configured: boolean; canMessage: boolean } | null>(null);
  const [directions, setDirections] = useState<Direction[]>([]);
  const [locations, setLocations] = useState<InterviewLocation[]>([]);

  const loadRefs = useCallback(async () => {
    try {
      const [d, l] = await Promise.all([recruitingApi.directions(), recruitingApi.locations()]);
      setDirections(d);
      setLocations(l);
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }, [onNotify]);

  useEffect(() => {
    recruitingApi
      .status()
      .then((s) => {
        setState(s);
        if (s.configured) void loadRefs();
      })
      .catch((err) => onNotify(errorMessage(err)));
  }, [loadRefs, onNotify]);

  const tabs = [
    { id: 'candidates' as const, label: 'Nomzodlar' },
    { id: 'interviews' as const, label: 'Suhbatlar' },
    ...(canManage ? [{ id: 'settings' as const, label: "Yo'nalishlar va lokatsiyalar" }] : []),
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Nomzodlar</h1>
        <p className="text-sm text-slate-600">
          Telegram HR bot orqali kelgan arizalar. Bot avvalgidek ishlaydi: bu yerdagi o&apos;zgarishlar uning panelida ham ko&apos;rinadi.
        </p>
      </div>

      {state && !state.configured && (
        <div className={`${card} p-5 text-sm text-slate-700`}>HR bot portalga hali ulanmagan.</div>
      )}

      {state?.configured && (
        <>
          {!state.canMessage && canManage && (
            <p role="status" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Bot tokeni sozlanmagan: nomzodlarga xabar yuborilmaydi, qolgan amallar ishlaydi.
            </p>
          )}
          <div className="flex flex-wrap gap-1.5 border-b border-slate-200" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-2 text-sm font-semibold -mb-px border-b-2 cursor-pointer ${
                  tab === t.id ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab === 'candidates' && (
            <CandidatesTab
              canManage={canManage}
              directions={directions}
              locations={locations}
              onNotify={onNotify}
              onEmployeesChanged={onEmployeesChanged}
            />
          )}
          {tab === 'interviews' && <InterviewsTab directions={directions} onNotify={onNotify} />}
          {tab === 'settings' && canManage && (
            <SettingsTab directions={directions} locations={locations} onChanged={loadRefs} onNotify={onNotify} />
          )}
        </>
      )}
    </div>
  );
};

// ---- Candidates list ------------------------------------------------------------------------

const CandidatesTab: React.FC<{
  canManage: boolean;
  directions: Direction[];
  locations: InterviewLocation[];
  onNotify: (msg: string) => void;
  onEmployeesChanged: () => Promise<unknown>;
}> = ({ canManage, directions, locations, onNotify, onEmployeesChanged }) => {
  const [filter, setFilter] = useState<CandidateFilter>('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CandidatePage | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    try {
      setData(await recruitingApi.candidates({ filter, q: query, page }));
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }, [filter, query, page, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="p-4 border-b border-slate-200 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFilter(f.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
                filter === f.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {f.label} {data && <span className="font-mono tabular-nums">{data.counts[f.id]}</span>}
            </button>
          ))}
        </div>
        <input
          type="search"
          className={`${inputCls} sm:max-w-sm`}
          placeholder="Ism yoki telefon raqami..."
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          aria-label="Nomzodni qidirish"
        />
      </div>

      <ul className="divide-y divide-slate-100">
        {data === null && <li className="p-6 text-center text-sm text-slate-500">Yuklanmoqda...</li>}
        {data && data.items.length === 0 && <li className="p-6 text-center text-sm text-slate-500">Nomzod topilmadi.</li>}
        {data?.items.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setOpenId(c.id)}
              className="w-full text-left p-4 hover:bg-slate-50/70 cursor-pointer grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_12rem_5rem_auto] gap-x-4 gap-y-1 items-center"
            >
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 truncate">{c.fullName}</div>
                <div className="text-xs text-slate-500 truncate">
                  {c.phone ?? '—'} · {dateOnly(c.createdAt)}
                  {c.interviews > 0 && ` · ${c.interviews} ta suhbat`}
                </div>
                {c.lastNote && <div className="text-xs text-amber-800 truncate mt-0.5">📝 {c.lastNote}</div>}
              </div>
              <div className="hidden sm:block text-sm text-slate-700 truncate">{c.desiredPosition ?? '—'}</div>
              <div className="sm:text-right">
                <Score value={c.aiScore} />
                <span className="text-xs text-slate-400">/100</span>
              </div>
              <div className="col-span-2 sm:col-span-1 sm:text-right">
                <StatusBadge status={c.status} />
              </div>
            </button>
          </li>
        ))}
      </ul>

      {data && pages > 1 && (
        <div className="p-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            {data.total} ta · {page}/{pages}-sahifa
          </span>
          <div className="flex gap-1.5">
            <button type="button" className={btnGhost} disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Oldingi sahifa">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" className={btnGhost} disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Keyingi sahifa">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {openId !== null && (
        <CandidatePanel
          id={openId}
          canManage={canManage}
          directions={directions}
          locations={locations}
          onClose={() => setOpenId(null)}
          onChanged={load}
          onNotify={onNotify}
          onEmployeesChanged={onEmployeesChanged}
        />
      )}
    </div>
  );
};

// ---- Candidate card ---------------------------------------------------------------------------

type Mode = 'none' | 'invite' | 'interview' | 'message';

const CandidatePanel: React.FC<{
  id: number;
  canManage: boolean;
  directions: Direction[];
  locations: InterviewLocation[];
  onClose: () => void;
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
  onEmployeesChanged: () => Promise<unknown>;
}> = ({ id, canManage, directions, locations, onClose, onChanged, onNotify, onEmployeesChanged }) => {
  const [c, setC] = useState<CandidateCard | null>(null);
  const [mode, setMode] = useState<Mode>('none');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Interview | null>(null);

  const load = useCallback(async () => {
    try {
      setC(await recruitingApi.candidate(id));
    } catch (err) {
      onNotify(errorMessage(err));
      onClose();
    }
  }, [id, onClose, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    try {
      const msg = await fn();
      await Promise.all([load(), onChanged()]);
      if (msg) onNotify(msg);
      setMode('none');
      setEditing(null);
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const decide = (status: 'accepted' | 'rejected' | 'reserved' | 'deleted' | 'new') => {
    if (!c) return;
    const ask: Record<typeof status, string> = {
      accepted: `${c.fullName}ga «ishga qabul qilindingiz» xabari yuboriladi. Davom etilsinmi?`,
      rejected: `${c.fullName}ga rad javobi yuboriladi va u bilan suhbat yopiladi. Davom etilsinmi?`,
      reserved: 'Nomzod zaxiraga olinsinmi? Unga xabar yuborilmaydi.',
      deleted: "Nomzod o'chirilsinmi? Keyin «O'chirilganlar»dan qaytarish mumkin.",
      new: 'Nomzod «Yangi» holatiga qaytarilsinmi?',
    };
    if (!window.confirm(ask[status])) return;
    const note = window.prompt("Izoh (ixtiyoriy), masalan sababi. Bo'sh qoldirish mumkin:", '') ?? '';
    void run(async () => {
      const r = await recruitingApi.setStatus(c.id, status, note.trim() || undefined);
      if (r.notified === false) return `Holat o'zgardi, lekin nomzodga xabar bormadi: ${r.reason}.`;
      return r.notified ? 'Holat o\'zgardi, nomzodga xabar yuborildi.' : "Holat o'zgardi.";
    });
  };

  const hire = () => {
    if (!c || !window.confirm(`${c.fullName} portalga xodim sifatida qo'shilsinmi?`)) return;
    void run(async () => {
      await recruitingApi.hire(c.id);
      await onEmployeesChanged();
      return "Xodim qo'shildi. Jinsi va ishga kirgan sanasini uning kartasida to'ldiring.";
    });
  };

  const closed = c?.status === 'rejected' || c?.status === 'deleted';

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Nomzod kartasi">
      <button type="button" className="absolute inset-0 bg-slate-900/40 cursor-default" onClick={onClose} aria-label="Yopish" />
      <div className="relative w-full max-w-2xl h-full bg-slate-50 overflow-y-auto shadow-xl">
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 p-4 flex items-start gap-3">
          {c?.hasPhoto ? (
            <img src={recruitingApi.fileUrl(c.id, 'photo')} alt="" className="w-14 h-14 rounded-xl object-cover bg-slate-100 shrink-0" />
          ) : (
            <div className="w-14 h-14 rounded-xl bg-slate-100 shrink-0" />
          )}
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-bold text-slate-900 break-words">{c?.fullName ?? '...'}</h2>
            {c && (
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <StatusBadge status={c.status} />
                <span className="text-xs text-slate-600">
                  AI: <Score value={c.aiScore} />/100
                </span>
                {c.username && <span className="text-xs text-slate-500">@{c.username}</span>}
              </div>
            )}
          </div>
          <button type="button" className="p-2 rounded-lg hover:bg-slate-100 cursor-pointer" onClick={onClose} aria-label="Yopish">
            <X className="w-5 h-5" />
          </button>
        </div>

        {c && (
          <div className="p-4 space-y-4">
            {canManage && (
              <div className={`${card} p-4 space-y-3`}>
                <div className="flex flex-wrap gap-2">
                  {!closed && (
                    <button type="button" className={btnPrimary} disabled={busy} onClick={() => setMode(mode === 'invite' ? 'none' : 'invite')}>
                      <Send className="w-3.5 h-3.5" /> Suhbatga taklif
                    </button>
                  )}
                  {c.status !== 'deleted' && (
                    <button type="button" className={btnGhost} disabled={busy || directions.length === 0} onClick={() => { setEditing(null); setMode(mode === 'interview' ? 'none' : 'interview'); }}
                      title={directions.length === 0 ? "Avval yo'nalish qo'shing" : undefined}>
                      <CalendarPlus className="w-3.5 h-3.5" /> Suhbatni qayd etish
                    </button>
                  )}
                  {!closed && (
                    <button type="button" className={btnGhost} disabled={busy} onClick={() => setMode(mode === 'message' ? 'none' : 'message')}>
                      <MessageSquare className="w-3.5 h-3.5" /> Xabar yozish
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-100">
                  {c.status !== 'accepted' && c.status !== 'deleted' && (
                    <button type="button" className={btnGhost} disabled={busy} onClick={() => decide('accepted')}>
                      <Check className="w-3.5 h-3.5 text-emerald-700" /> Ishga olindi
                    </button>
                  )}
                  {c.status === 'accepted' && !c.employeeId && (
                    <button type="button" className={btnPrimary} disabled={busy} onClick={hire}>
                      <UserPlus className="w-3.5 h-3.5" /> Xodim sifatida qo&apos;shish
                    </button>
                  )}
                  {c.employeeId && <span className="text-xs text-emerald-800 self-center">Portalda xodim sifatida qo&apos;shilgan</span>}
                  {(c.status === 'new' || c.status === 'invited') && (
                    <button type="button" className={btnGhost} disabled={busy} onClick={() => decide('reserved')}>
                      <Archive className="w-3.5 h-3.5" /> Zaxiraga
                    </button>
                  )}
                  {c.status !== 'rejected' && c.status !== 'deleted' && (
                    <button type="button" className={btnDanger} disabled={busy} onClick={() => decide('rejected')}>
                      <X className="w-3.5 h-3.5" /> Rad etish
                    </button>
                  )}
                  {(c.status === 'deleted' || c.status === 'reserved') && (
                    <button type="button" className={btnGhost} disabled={busy} onClick={() => decide('new')}>
                      <RotateCcw className="w-3.5 h-3.5" /> Yangiga qaytarish
                    </button>
                  )}
                  {c.status !== 'deleted' && (
                    <button type="button" className={btnDanger} disabled={busy} onClick={() => decide('deleted')}>
                      <Trash2 className="w-3.5 h-3.5" /> O&apos;chirish
                    </button>
                  )}
                </div>

                {mode === 'invite' && (
                  <InviteForm
                    locations={locations}
                    busy={busy}
                    onSend={(b) =>
                      void run(async () => {
                        const r = await recruitingApi.invite(c.id, b);
                        return r.sent ? 'Taklif yuborildi. Endi suhbat sanasini qayd eting.' : `Taklif yuborilmadi: ${r.reason}.`;
                      })
                    }
                  />
                )}
                {mode === 'interview' && (
                  <InterviewForm
                    directions={directions}
                    initial={editing}
                    busy={busy}
                    onSave={(b) =>
                      void run(async () => {
                        if (editing) await recruitingApi.updateInterview(editing.id, b);
                        else await recruitingApi.addInterview(c.id, b);
                        return editing ? "Suhbat o'zgartirildi." : 'Suhbat qayd etildi.';
                      })
                    }
                  />
                )}
                {mode === 'message' && (
                  <MessageForm
                    busy={busy}
                    onSend={(text) =>
                      void run(async () => {
                        const r = await recruitingApi.message(c.id, text);
                        return r.sent ? 'Xabar yuborildi.' : `Xabar yuborilmadi: ${r.reason}.`;
                      })
                    }
                  />
                )}
                <p className="text-xs text-slate-500">
                  Nomzodning javoblari avvalgidek Telegram&apos;da HR adminlariga keladi.
                  {c.chatActive && ' Botda bu nomzod bilan jonli suhbat ochiq.'}
                </p>
              </div>
            )}

            <NotesSection candidate={c} canManage={canManage} busy={busy} onAdd={(text) => void run(async () => { await recruitingApi.addNote(c.id, text); return "Izoh qo'shildi."; })}
              onDelete={(noteId) => window.confirm("Izoh o'chirilsinmi?") && void run(async () => { await recruitingApi.deleteNote(c.id, noteId); return "Izoh o'chirildi."; })} />

            <Section title="Suhbatlar">
              {c.interviewList.length === 0 ? (
                <p className="text-sm text-slate-500">Qayd yo&apos;q.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {c.interviewList.map((i) => (
                    <li key={i.id} className="py-2 flex items-start justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <span className="font-semibold tabular-nums">{formatDateUz(i.date)}{i.time && ` ${i.time}`}</span> — {i.directionName ?? '—'}
                        <div className="text-xs text-slate-500">
                          {i.headName && `Bo'lim boshlig'i: ${i.headName}${i.headPhone ? `, ${i.headPhone}` : ''} · `}
                          {i.createdByName ?? '—'}
                        </div>
                      </div>
                      {canManage && (
                        <div className="flex gap-1 shrink-0">
                          <button type="button" className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer" aria-label="O'zgartirish"
                            onClick={() => { setEditing(i); setMode('interview'); }}>
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button type="button" className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer" aria-label="O'chirish"
                            onClick={() => window.confirm("Suhbat qaydi o'chirilsinmi?") && void run(async () => { await recruitingApi.deleteInterview(i.id); return "Qayd o'chirildi."; })}>
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="AI baholash">
              <div className="flex items-center gap-3">
                <Star className="w-5 h-5 text-amber-500" />
                <span className="text-2xl font-bold tabular-nums"><Score value={c.aiScore} /></span>
                <span className="text-sm text-slate-700">{c.aiRecommendation ? RECOMMENDATION[c.aiRecommendation] ?? c.aiRecommendation : '—'}</span>
              </div>
              {c.aiSummary && <p className="text-sm text-slate-700 mt-2">{c.aiSummary}</p>}
              {c.aiCriteria && Object.keys(c.aiCriteria).length > 0 && (
                <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
                  {Object.entries(c.aiCriteria).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3 border-b border-slate-100 py-1">
                      <dt className="text-slate-500">{k}</dt>
                      <dd className="font-semibold tabular-nums">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </Section>

            <Section title="Anketa">
              <dl className="text-sm divide-y divide-slate-100">
                {(
                  [
                    ['Telefon', c.phone],
                    ["Tug'ilgan sana", c.birthDate],
                    ['Manzil', c.address],
                    ["Qiziqqan yo'nalish", c.desiredPosition],
                    ["Ta'lim", c.education],
                    ['Ish tajribasi', c.experience],
                    ['Tillar', c.languages],
                    ["Qo'shimcha qobiliyatlar", c.additionalSkills],
                    ['Uzoq muddat ishlash', c.longTerm],
                    ['Qiziqishlar', c.interests],
                    ['Portfolio', c.portfolioText],
                    ['Ariza sanasi', c.createdAt ? formatDateTime(c.createdAt) : null],
                  ] as [string, string | null][]
                ).map(([k, v]) => (
                  <div key={k} className="py-2 grid grid-cols-1 sm:grid-cols-3 gap-1">
                    <dt className="text-slate-500">{k}</dt>
                    <dd className="sm:col-span-2 text-slate-900 whitespace-pre-wrap break-words">{v || '—'}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap gap-2 mt-3">
                {c.hasResume && (
                  <a className={btnGhost} href={recruitingApi.fileUrl(c.id, 'resume')} target="_blank" rel="noopener noreferrer">
                    <FileText className="w-3.5 h-3.5" /> Rezyume (PDF)
                  </a>
                )}
                {c.hasPortfolioFile && (
                  <a className={btnGhost} href={recruitingApi.fileUrl(c.id, 'portfolio')} target="_blank" rel="noopener noreferrer">
                    <Download className="w-3.5 h-3.5" /> Portfolio fayli
                  </a>
                )}
              </div>
            </Section>

            {c.messages.length > 0 && (
              <Section title="Portaldan yuborilgan xabarlar">
                <ul className="space-y-2">
                  {c.messages.map((m) => (
                    <li key={m.id} className="text-sm border border-slate-200 rounded-lg p-2.5">
                      <div className="text-xs text-slate-500 flex flex-wrap gap-x-2">
                        <span>{formatDateTime(m.createdAt)}</span>
                        <span>{m.createdBy ?? '—'}</span>
                        <span className={m.sent ? 'text-emerald-700' : 'text-red-700'}>{m.sent ? 'yetkazildi' : `yetkazilmadi: ${m.error}`}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-slate-800">{m.body.replace(/<[^>]+>/g, '')}</p>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

const NOTE_STATUS: Partial<Record<CandidateStatus, string>> = {
  accepted: 'Ishga olindi',
  rejected: 'Rad etildi',
  reserved: 'Zaxiraga olindi',
  deleted: "O'chirildi",
  new: 'Yangiga qaytarildi',
};

const NotesSection: React.FC<{
  candidate: CandidateCard;
  canManage: boolean;
  busy: boolean;
  onAdd: (text: string) => void;
  onDelete: (noteId: number) => void;
}> = ({ candidate, canManage, busy, onAdd, onDelete }) => {
  const [text, setText] = useState('');
  return (
    <Section title={`Izohlar (${candidate.notes.length})`}>
      {canManage && (
        <form
          className="space-y-2 mb-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            onAdd(text.trim());
            setText('');
          }}
        >
          <textarea
            className={`${inputCls} min-h-20`}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Masalan: suhbatda yaxshi taassurot qoldirdi, Excel'ni bilmaydi"
            aria-label="Yangi izoh"
          />
          <button type="submit" className={btnPrimary} disabled={busy || !text.trim()}>Izoh qo&apos;shish</button>
        </form>
      )}
      {candidate.notes.length === 0 ? (
        <p className="text-sm text-slate-500">Izoh yo&apos;q.</p>
      ) : (
        <ul className="space-y-2">
          {candidate.notes.map((n) => (
            <li key={n.id} className="text-sm border border-slate-200 rounded-lg p-2.5 bg-white">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs text-slate-500 flex flex-wrap gap-x-2">
                  <span>{formatDateTime(n.createdAt)}</span>
                  <span>{n.createdBy ?? '—'}</span>
                  {n.status && NOTE_STATUS[n.status] && <span className="font-semibold text-slate-700">{NOTE_STATUS[n.status]}</span>}
                </div>
                {canManage && (
                  <button type="button" className="p-1 text-slate-400 hover:text-red-700 cursor-pointer shrink-0" aria-label="Izohni o'chirish" onClick={() => onDelete(n.id)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-slate-800">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className={`${card} p-4`}>
    <h3 className="text-sm font-bold text-slate-900 mb-2">{title}</h3>
    {children}
  </section>
);

const InviteForm: React.FC<{ locations: InterviewLocation[]; busy: boolean; onSend: (b: InviteInput) => void }> = ({ locations, busy, onSend }) => {
  const [mode, setMode] = useState<InviteInput['mode']>(locations.length ? 'location' : 'template');
  const [locationId, setLocationId] = useState(locations[0] ? String(locations[0].id) : '');
  const [text, setText] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onSend(mode === 'location' ? { mode, locationId: Number(locationId) } : mode === 'custom' ? { mode, text } : { mode });
  };
  return (
    <form className="space-y-3 pt-3 border-t border-slate-100" onSubmit={submit}>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="sr-only">Taklif turi</legend>
        {[
          { id: 'location' as const, label: 'Lokatsiya bilan', disabled: locations.length === 0 },
          { id: 'template' as const, label: 'Oddiy taklif' },
          { id: 'custom' as const, label: "O'zim yozaman" },
        ].map((o) => (
          <label key={o.id} className={`flex items-center gap-1.5 ${o.disabled ? 'opacity-50' : 'cursor-pointer'}`}>
            <input type="radio" name="invite-mode" checked={mode === o.id} disabled={o.disabled} onChange={() => setMode(o.id)} />
            {o.label}
          </label>
        ))}
      </fieldset>
      {mode === 'location' && (
        <select className={inputCls} value={locationId} onChange={(e) => setLocationId(e.target.value)} aria-label="Lokatsiya" required>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>{[l.title, l.address].filter(Boolean).join(' — ')}</option>
          ))}
        </select>
      )}
      {mode === 'custom' && (
        <textarea className={`${inputCls} min-h-28`} required minLength={5} maxLength={3500} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Nomzodga yuboriladigan taklif matni" aria-label="Taklif matni" />
      )}
      {mode === 'template' && (
        <p className="text-xs text-slate-600">Botning standart taklif matni yuboriladi: sana va vaqt telefon orqali aniqlashtiriladi.</p>
      )}
      <button type="submit" className={btnPrimary} disabled={busy}>
        <Send className="w-3.5 h-3.5" /> Yuborish
      </button>
    </form>
  );
};

const InterviewForm: React.FC<{
  directions: Direction[];
  initial: Interview | null;
  busy: boolean;
  onSave: (b: { directionId: number; date: string; time: string | null }) => void;
}> = ({ directions, initial, busy, onSave }) => {
  const [directionId, setDirectionId] = useState(String(initial?.directionId ?? directions[0]?.id ?? ''));
  const [date, setDate] = useState(initial?.date ?? todayIso());
  const [time, setTime] = useState(initial?.time ?? '');
  return (
    <form
      className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto_auto] gap-2 pt-3 border-t border-slate-100"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ directionId: Number(directionId), date, time: time || null });
      }}
    >
      <select className={inputCls} required value={directionId} onChange={(e) => setDirectionId(e.target.value)} aria-label="Yo'nalish">
        {directions.map((d) => (
          <option key={d.id} value={d.id}>{d.name}{d.headName ? ` — ${d.headName}` : ''}</option>
        ))}
      </select>
      <input type="date" className={inputCls} required value={date} onChange={(e) => setDate(e.target.value)} aria-label="Sana" />
      <input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} aria-label="Vaqt" />
      <button type="submit" className={btnPrimary} disabled={busy}>{initial ? 'Saqlash' : 'Qayd etish'}</button>
    </form>
  );
};

const MessageForm: React.FC<{ busy: boolean; onSend: (text: string) => void }> = ({ busy, onSend }) => {
  const [text, setText] = useState('');
  return (
    <form className="space-y-2 pt-3 border-t border-slate-100" onSubmit={(e) => { e.preventDefault(); onSend(text); }}>
      <textarea className={`${inputCls} min-h-24`} required maxLength={3500} value={text} onChange={(e) => setText(e.target.value)}
        placeholder="Xabar matni (nomzodga bot orqali boradi)" aria-label="Xabar matni" />
      <button type="submit" className={btnPrimary} disabled={busy || !text.trim()}>
        <Send className="w-3.5 h-3.5" /> Yuborish
      </button>
    </form>
  );
};

// ---- Interviews -------------------------------------------------------------------------------

const InterviewsTab: React.FC<{ directions: Direction[]; onNotify: (msg: string) => void }> = ({ directions, onNotify }) => {
  const initial = useMemo(weekRange, []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [directionId, setDirectionId] = useState('');
  const [items, setItems] = useState<Interview[] | null>(null);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    recruitingApi
      .interviews({ from: from || undefined, to: to || undefined, directionId: directionId ? Number(directionId) : undefined, page: 1 })
      .then((r) => {
        setItems(r.items);
        setTotal(r.total);
      })
      .catch((err) => onNotify(errorMessage(err)));
  }, [from, to, directionId, onNotify]);

  const exportLink = (type: 'candidates' | 'interviews', format: 'xlsx' | 'pdf') =>
    recruitingApi.exportUrl({ type, format, from: from || undefined, to: to || undefined });

  return (
    <div className="space-y-4">
      <div className={`${card} p-4 flex flex-col lg:flex-row lg:items-end gap-3`}>
        <label className="text-xs font-semibold text-slate-600 space-y-1">
          <span>Dan</span>
          <input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600 space-y-1">
          <span>Gacha</span>
          <input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600 space-y-1 lg:w-64">
          <span>Yo&apos;nalish</span>
          <select className={inputCls} value={directionId} onChange={(e) => setDirectionId(e.target.value)}>
            <option value="">Barchasi</option>
            {directions.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2 lg:ml-auto">
          <a className={btnGhost} href={exportLink('interviews', 'xlsx')}><Download className="w-3.5 h-3.5" /> Suhbatlar Excel</a>
          <a className={btnGhost} href={exportLink('interviews', 'pdf')}><Download className="w-3.5 h-3.5" /> PDF</a>
          <a className={btnGhost} href={exportLink('candidates', 'xlsx')}><Download className="w-3.5 h-3.5" /> Nomzodlar Excel</a>
        </div>
      </div>
      <div className={`${card} overflow-hidden`}>
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-700">{total} ta suhbat</div>
        <ul className="divide-y divide-slate-100">
          {items === null && <li className="p-6 text-center text-sm text-slate-500">Yuklanmoqda...</li>}
          {items?.length === 0 && <li className="p-6 text-center text-sm text-slate-500">Bu davrda suhbat yo&apos;q.</li>}
          {items?.map((i) => (
            <li key={i.id} className="p-4 grid grid-cols-1 sm:grid-cols-[9rem_1fr_auto] gap-1 sm:gap-4 text-sm">
              <div className="font-semibold tabular-nums">{formatDateUz(i.date)}{i.time && ` ${i.time}`}</div>
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 truncate">{i.candidateName ?? '—'}</div>
                <div className="text-xs text-slate-500">
                  {i.directionName ?? '—'}{i.headName && ` · ${i.headName}`}{i.candidatePhone && ` · ${i.candidatePhone}`}
                </div>
              </div>
              <div>{i.candidateStatus && <StatusBadge status={i.candidateStatus as CandidateStatus} />}</div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

// ---- Directions and locations -------------------------------------------------------------------

const SettingsTab: React.FC<{
  directions: Direction[];
  locations: InterviewLocation[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}> = ({ directions, locations, onChanged, onNotify }) => {
  const [busy, setBusy] = useState(false);
  const [dir, setDir] = useState<{ id: number | null; name: string; headName: string; headPhone: string }>({ id: null, name: '', headName: '', headPhone: '' });
  const [loc, setLoc] = useState({ title: '', address: '', phone: '', interviewer: '', lat: '', lng: '' });

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      await onChanged();
      onNotify(ok);
      return true;
    } catch (err) {
      onNotify(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveDir = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = { name: dir.name, headName: dir.headName || null, headPhone: dir.headPhone || null };
    const ok = await run(() => (dir.id ? recruitingApi.updateDirection(dir.id, b) : recruitingApi.addDirection(b)), dir.id ? "Yo'nalish saqlandi." : "Yo'nalish qo'shildi.");
    if (ok) setDir({ id: null, name: '', headName: '', headPhone: '' });
  };

  const saveLoc = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = loc.lat ? Number(loc.lat) : null;
    const lng = loc.lng ? Number(loc.lng) : null;
    const ok = await run(
      () => recruitingApi.addLocation({ title: loc.title, address: loc.address || null, phone: loc.phone || null, interviewer: loc.interviewer || null, latitude: lat, longitude: lng }),
      "Lokatsiya qo'shildi."
    );
    if (ok) setLoc({ title: '', address: '', phone: '', interviewer: '', lat: '', lng: '' });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <section className={`${card} p-4 space-y-3`}>
        <h3 className="text-sm font-bold text-slate-900">Yo&apos;nalishlar va bo&apos;lim boshliqlari</h3>
        <form className="grid grid-cols-1 sm:grid-cols-2 gap-2" onSubmit={(e) => void saveDir(e)}>
          <input className={`${inputCls} sm:col-span-2`} required minLength={2} maxLength={100} placeholder="Yo'nalish nomi" value={dir.name} onChange={(e) => setDir({ ...dir, name: e.target.value })} aria-label="Yo'nalish nomi" />
          <input className={inputCls} maxLength={100} placeholder="Bo'lim boshlig'i" value={dir.headName} onChange={(e) => setDir({ ...dir, headName: e.target.value })} aria-label="Bo'lim boshlig'i" />
          <input className={inputCls} maxLength={32} placeholder="Telefon" value={dir.headPhone} onChange={(e) => setDir({ ...dir, headPhone: e.target.value })} aria-label="Telefon" />
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" className={btnPrimary} disabled={busy}>{dir.id ? 'Saqlash' : "Qo'shish"}</button>
            {dir.id && <button type="button" className={btnGhost} onClick={() => setDir({ id: null, name: '', headName: '', headPhone: '' })}>Bekor qilish</button>}
          </div>
        </form>
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {directions.length === 0 && <li className="p-3 text-sm text-slate-500">Yo&apos;nalish yo&apos;q.</li>}
          {directions.map((d) => (
            <li key={d.id} className="p-3 flex items-start justify-between gap-3 text-sm">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900">{d.name}</div>
                <div className="text-xs text-slate-500">{[d.headName, d.headPhone].filter(Boolean).join(', ') || '—'} · {d.interviews} ta suhbat</div>
              </div>
              <div className="flex gap-1 shrink-0">
                <button type="button" className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer" aria-label="O'zgartirish"
                  onClick={() => setDir({ id: d.id, name: d.name, headName: d.headName ?? '', headPhone: d.headPhone ?? '' })}>
                  <Pencil className="w-4 h-4" />
                </button>
                <button type="button" className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer" aria-label="O'chirish"
                  onClick={() => window.confirm(`"${d.name}" o'chirilsinmi? Eski suhbat qaydlari saqlanadi.`) && void run(() => recruitingApi.deleteDirection(d.id), "Yo'nalish o'chirildi.")}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className={`${card} p-4 space-y-3`}>
        <h3 className="text-sm font-bold text-slate-900">Suhbat lokatsiyalari</h3>
        <form className="grid grid-cols-1 sm:grid-cols-2 gap-2" onSubmit={(e) => void saveLoc(e)}>
          <input className={inputCls} required minLength={2} maxLength={100} placeholder="Nomi (masalan: Bosh ofis)" value={loc.title} onChange={(e) => setLoc({ ...loc, title: e.target.value })} aria-label="Nomi" />
          <input className={inputCls} maxLength={300} placeholder="Manzil" value={loc.address} onChange={(e) => setLoc({ ...loc, address: e.target.value })} aria-label="Manzil" />
          <input className={inputCls} maxLength={32} placeholder="Telefon" value={loc.phone} onChange={(e) => setLoc({ ...loc, phone: e.target.value })} aria-label="Telefon" />
          <input className={inputCls} maxLength={100} placeholder="Kim bilan suhbat" value={loc.interviewer} onChange={(e) => setLoc({ ...loc, interviewer: e.target.value })} aria-label="Kim bilan suhbat" />
          <input className={inputCls} inputMode="decimal" placeholder="Kenglik (ixtiyoriy)" value={loc.lat} onChange={(e) => setLoc({ ...loc, lat: e.target.value })} aria-label="Kenglik" />
          <input className={inputCls} inputMode="decimal" placeholder="Uzunlik (ixtiyoriy)" value={loc.lng} onChange={(e) => setLoc({ ...loc, lng: e.target.value })} aria-label="Uzunlik" />
          <div className="sm:col-span-2">
            <button type="submit" className={btnPrimary} disabled={busy}>Qo&apos;shish</button>
          </div>
        </form>
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {locations.length === 0 && <li className="p-3 text-sm text-slate-500">Lokatsiya yo&apos;q.</li>}
          {locations.map((l) => (
            <li key={l.id} className="p-3 flex items-start justify-between gap-3 text-sm">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" /> {l.title ?? '—'}
                </div>
                <div className="text-xs text-slate-500 break-words">
                  {[l.address, l.phone, l.interviewer].filter(Boolean).join(' · ') || '—'}
                  {l.latitude !== null && ' · xaritada belgilangan'}
                </div>
              </div>
              <button type="button" className="p-1.5 text-slate-500 hover:text-red-700 cursor-pointer shrink-0" aria-label="O'chirish"
                onClick={() => window.confirm(`"${l.title}" o'chirilsinmi?`) && void run(() => recruitingApi.deleteLocation(l.id), "Lokatsiya o'chirildi.")}>
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
