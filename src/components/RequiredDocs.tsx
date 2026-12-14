import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Upload, XCircle } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { DOC_CATEGORY_LABEL } from '../lib/adapters';
import type { ApiDocCategory, RequiredDocItem, RequiredDocs, RequiredDocsRow } from '../types/api';
import type { DocumentCategory } from '../types/hr';

const STATUS: Record<RequiredDocItem['status'], { label: string; cls: string; Icon: typeof CheckCircle2 }> = {
  missing: { label: 'Topshirilmagan', cls: 'text-red-700 bg-red-50 border-red-200', Icon: AlertTriangle },
  rejected: { label: 'Rad etilgan — qayta yuklang', cls: 'text-red-700 bg-red-50 border-red-200', Icon: XCircle },
  pending: { label: 'HR tekshirmoqda', cls: 'text-amber-800 bg-amber-50 border-amber-200', Icon: Clock3 },
  approved: { label: 'Qabul qilingan', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200', Icon: CheckCircle2 },
  exempt: { label: 'Kerak emas', cls: 'text-slate-600 bg-slate-50 border-slate-200', Icon: CheckCircle2 },
};

const owes = (i: RequiredDocItem) => i.status === 'missing' || i.status === 'rejected';

/**
 * The hiring documents checklist of one employee. The employee uploads what is missing;
 * HR also sees it on the employee card and can mark a document as not needed.
 */
export const RequiredDocsChecklist: React.FC<{
  employeeId: number;
  /** Re-read when this changes (e.g. after a document was uploaded). */
  version?: unknown;
  canExempt?: boolean;
  onUpload?: (category: DocumentCategory) => void;
  onNotify?: (msg: string) => void;
  compact?: boolean;
}> = ({ employeeId, version, canExempt = false, onUpload, onNotify, compact = false }) => {
  const [data, setData] = useState<RequiredDocs | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .get<RequiredDocs>(`/api/required-docs?employeeId=${employeeId}`)
      .then((d) => live && (setData(d), setError(null)))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [employeeId, version]);

  const toggle = async (item: RequiredDocItem) => {
    try {
      setData(
        await api.put<RequiredDocs>('/api/required-docs/exempt', {
          employeeId,
          category: item.category,
          exempt: item.status !== 'exempt',
        })
      );
    } catch (e) {
      onNotify?.(errorMessage(e));
    }
  };

  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Yuklanmoqda…</p>;
  if (!data.items.length) return null;

  return (
    <div className={compact ? 'space-y-2' : 'bg-white border border-slate-200 rounded-2xl p-5 space-y-4'}>
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            Topshirilishi kerak bo&apos;lgan hujjatlar
            {data.missing > 0 && (
              <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold">
                {data.missing}
              </span>
            )}
          </h2>
          <span className="text-xs text-slate-500">
            {data.missing > 0
              ? `${data.missing} ta hujjat yetishmayapti — yuklamaguningizcha eslatma keladi`
              : "Barcha hujjatlar topshirilgan"}
          </span>
        </div>
      )}
      <ul className="divide-y divide-slate-100">
        {data.items.map((item) => {
          const s = STATUS[item.status];
          return (
            <li key={item.category} className="py-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-slate-800 min-w-0">{item.label}</span>
              <span className="flex items-center gap-2 shrink-0">
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold border rounded-full ${s.cls}`}>
                  <s.Icon className="w-3.5 h-3.5" /> {s.label}
                </span>
                {onUpload && owes(item) && (
                  <button
                    type="button"
                    onClick={() => onUpload(DOC_CATEGORY_LABEL[item.category])}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" /> Yuklash
                  </button>
                )}
                {canExempt && (owes(item) || item.status === 'exempt') && (
                  <button
                    type="button"
                    onClick={() => void toggle(item)}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    {item.status === 'exempt' ? 'Kerak' : 'Kerak emas'}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

/** HR: who still owes documents, with the missing ones listed. */
export const RequiredDocsSummary: React.FC<{
  version?: unknown;
  onOpenEmployee: (employeeId: number) => void;
}> = ({ version, onOpenEmployee }) => {
  const [rows, setRows] = useState<RequiredDocsRow[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api
      .get<RequiredDocsRow[]>('/api/required-docs/summary')
      .then(setRows)
      .catch(() => setRows([]));
  }, [version]);

  if (!rows || rows.length === 0) return null;
  const label = (c: ApiDocCategory) => DOC_CATEGORY_LABEL[c];

  return (
    <div className="bg-white border border-red-200 rounded-2xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-red-50/50"
      >
        <span className="text-base font-bold text-slate-900 flex items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-red-600" />
          Hujjatlari to&apos;liq bo&apos;lmagan xodimlar
          <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold">
            {rows.length}
          </span>
        </span>
        <span className="text-xs font-semibold text-blue-700">{open ? 'Yopish' : "Ko'rish"}</span>
      </button>
      {open && (
        <div className="overflow-x-auto border-t border-slate-100">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-xs font-semibold text-slate-500">
                <th className="py-2.5 px-5">Xodim</th>
                <th className="py-2.5 px-4">Bo&apos;lim</th>
                <th className="py-2.5 px-4">Yetishmayotgan hujjatlar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.employeeId}>
                  <td className="py-2.5 px-5">
                    <button
                      type="button"
                      onClick={() => onOpenEmployee(r.employeeId)}
                      className="font-semibold text-slate-900 hover:text-blue-700 text-left cursor-pointer"
                    >
                      {r.fullName}
                    </button>
                  </td>
                  <td className="py-2.5 px-4 text-slate-600">{r.departmentName ?? '—'}</td>
                  <td className="py-2.5 px-4">
                    <div className="flex flex-wrap gap-1">
                      {r.missing.map((c) => (
                        <span key={c} className="px-2 py-0.5 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-full">
                          {label(c)}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
