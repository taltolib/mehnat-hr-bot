import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { todayIso } from '../lib/dates';

interface ReportInfo {
  type: string;
  title: string;
}

const DESCRIPTIONS: Record<string, string> = {
  employees: "F.I.Sh., tug'ilgan sana, lavozim, bo'lim, ish staji, sertifikatlar, reyting va holat.",
  by_department: "Har bir bo'limdagi xodimlar soni, lavozim toifalari kesimida.",
  hires_dismissals: "Tanlangan davrda ishga qabul qilingan va ishdan bo'shagan xodimlar.",
  ratings: "Ball reytingi: jami ball, shu oy ballari, jarimalar va daraja.",
  certificates: 'Barcha sertifikatlar: tashkilot, sanalar va tasdiqlash holati.',
  missing_documents: "Diplom, sudlanmaganlik yoki narkologiya ma'lumotnomasi yetishmaydigan xodimlar.",
  expiring: "Muddati yaqinlashayotgan va o'tgan hujjatlar va sertifikatlar.",
  timesheet: "Oy bo'yicha davomat tabeli: har kun uchun belgi va jami ko'rsatkichlar.",
};

const inputCls = 'px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white';
const linkCls =
  'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer';

export const ReportsView: React.FC = () => {
  const [reports, setReports] = useState<ReportInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayIso();
  const [opts, setOpts] = useState({
    status: 'active',
    from: `${today.slice(0, 4)}-01-01`,
    to: today,
    days: 30,
    month: today.slice(0, 7),
  });

  useEffect(() => {
    api.get<ReportInfo[]>('/api/reports').then(setReports).catch((e) => setError(errorMessage(e)));
  }, []);

  const query = (type: string) => {
    const q = new URLSearchParams();
    if (type === 'employees') q.set('status', opts.status);
    if (type === 'hires_dismissals') {
      q.set('from', opts.from);
      q.set('to', opts.to);
    }
    if (type === 'expiring') q.set('days', String(opts.days));
    if (type === 'timesheet') q.set('month', opts.month);
    return q.toString();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Hisobotlar</h1>
        <p className="text-sm text-slate-600">Excel yoki PDF formatida yuklab olish. Har bir yuklab olish jurnalga yoziladi.</p>
      </div>
      {error && <div role="alert" className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}
      {!reports && !error && <p className="text-sm text-slate-500">Yuklanmoqda...</p>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {reports?.map((r) => (
          <div key={r.type} className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-slate-900">{r.title}</h2>
              <p className="text-sm text-slate-600">{DESCRIPTIONS[r.type]}</p>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2 text-xs text-slate-600">
                {r.type === 'employees' && (
                  <select className={inputCls} value={opts.status} onChange={(e) => setOpts({ ...opts, status: e.target.value })} aria-label="Xodimlar">
                    <option value="active">Faol xodimlar</option>
                    <option value="all">Arxiv bilan</option>
                  </select>
                )}
                {r.type === 'hires_dismissals' && (
                  <>
                    <label className="space-y-1"><span className="block">Dan</span><input type="date" className={inputCls} value={opts.from} onChange={(e) => setOpts({ ...opts, from: e.target.value })} /></label>
                    <label className="space-y-1"><span className="block">Gacha</span><input type="date" className={inputCls} value={opts.to} onChange={(e) => setOpts({ ...opts, to: e.target.value })} /></label>
                  </>
                )}
                {r.type === 'expiring' && (
                  <label className="space-y-1">
                    <span className="block">Necha kun ichida</span>
                    <select className={inputCls} value={opts.days} onChange={(e) => setOpts({ ...opts, days: Number(e.target.value) })}>
                      {[7, 30, 60, 90, 180, 365].map((n) => <option key={n} value={n}>{n} kun</option>)}
                    </select>
                  </label>
                )}
                {r.type === 'timesheet' && (
                  <label className="space-y-1"><span className="block">Oy</span><input type="month" className={inputCls} value={opts.month} onChange={(e) => setOpts({ ...opts, month: e.target.value })} /></label>
                )}
              </div>
              <div className="flex gap-2">
                <a href={`/api/reports/${r.type}?format=xlsx&${query(r.type)}`} className={`${linkCls} text-white bg-emerald-600 hover:bg-emerald-700`}>
                  <FileSpreadsheet className="w-4 h-4" /> Excel
                </a>
                <a href={`/api/reports/${r.type}?format=pdf&${query(r.type)}`} className={`${linkCls} text-white bg-red-600 hover:bg-red-700`}>
                  <FileText className="w-4 h-4" /> PDF
                </a>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
