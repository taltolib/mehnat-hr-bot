import React, { useCallback, useEffect, useState } from 'react';
import { GraduationCap, Plus, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { RecordFileActions } from './FileControls';
import type { RecordFile } from '../types/hr';

type Degree = 'bachelor' | 'master' | 'phd' | 'specialist' | 'vocational' | 'other';
type Approval = 'pending' | 'approved' | 'rejected';

interface ApiEducation {
  id: number;
  employeeId: number;
  institution: string;
  degree: Degree;
  specialty: string;
  field: string | null;
  diplomaNumber: string | null;
  graduationYear: number;
  status: Approval;
  reviewComment: string | null;
  fileId: number | null;
  fileName: string | null;
}

const DEGREE: Record<Degree, string> = {
  bachelor: 'Bakalavr',
  master: 'Magistr',
  phd: 'Fan doktori (PhD/DSc)',
  specialist: 'Mutaxassis',
  vocational: "O'rta maxsus / kasb-hunar",
  other: 'Boshqa',
};
const STATUS: Record<Approval, [string, string]> = {
  pending: ['Tekshirilmoqda', 'text-amber-800 bg-amber-50'],
  approved: ['Tasdiqlangan', 'text-emerald-700 bg-emerald-50'],
  rejected: ['Rad etilgan', 'text-red-700 bg-red-50'],
};

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';

function asRecordFile(e: ApiEducation): RecordFile {
  return {
    fileUrl: e.fileId ? `/api/education/${e.id}/file?f=${e.fileId}` : null,
    fileName: e.fileName,
    uploadUrl: `/api/education/${e.id}/file`,
    rawStatus: e.status,
    reviewComment: e.reviewComment,
  };
}

/**
 * Higher-education records of one employee. `mode`:
 *  - 'self': the employee's own cabinet (add, upload diploma, delete until approved)
 *  - 'hr': HR in the employee card (add, approve/reject, delete)
 *  - 'view': read-only (director, department head)
 */
export const EducationSection: React.FC<{
  employeeId: number;
  mode: 'self' | 'hr' | 'view';
  onNotify: (msg: string) => void;
}> = ({ employeeId, mode, onNotify }) => {
  const [items, setItems] = useState<ApiEducation[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ institution: '', degree: 'bachelor' as Degree, specialty: '', field: '', diplomaNumber: '', graduationYear: '' });

  const load = useCallback(async () => {
    try {
      setItems(await api.get<ApiEducation[]>(`/api/education?employeeId=${employeeId}`));
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }, [employeeId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      await load();
      onNotify(msg);
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };

  const canEdit = mode !== 'view';

  return (
    <div className="space-y-3">
      {items === null && <p className="text-sm text-slate-500">Yuklanmoqda...</p>}
      {items?.length === 0 && !adding && <p className="text-sm text-slate-500">Ta&apos;lim ma&apos;lumotlari kiritilmagan.</p>}
      {items?.map((e) => (
        <div key={e.id} className="border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <GraduationCap className="w-5 h-5 text-blue-600 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">{e.institution}</div>
                <div className="text-xs text-slate-600">
                  {DEGREE[e.degree]} · {e.specialty}
                  {e.field ? ` · ${e.field}` : ''}
                </div>
                <div className="text-xs text-slate-500 tabular-nums">
                  Bitirgan yili: {e.graduationYear}
                  {e.diplomaNumber ? ` · Diplom № ${e.diplomaNumber}` : ''}
                </div>
                {e.status === 'rejected' && e.reviewComment && <div className="text-xs text-red-700">Rad etish sababi: {e.reviewComment}</div>}
              </div>
            </div>
            <span className={`px-2 py-0.5 rounded-md text-xs font-semibold ${STATUS[e.status][1]}`}>{STATUS[e.status][0]}</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RecordFileActions
              record={asRecordFile(e)}
              canUpload={mode === 'hr' || (mode === 'self' && e.status !== 'approved')}
              onChanged={load}
              onNotify={onNotify}
              compact
            />
            <div className="flex items-center gap-1.5">
              {mode === 'hr' && e.status === 'pending' && (
                <>
                  <button type="button" className="px-3 py-1 text-xs font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700 cursor-pointer"
                    onClick={() => void act(() => api.post(`/api/education/${e.id}/review`, { status: 'approved' }), 'Tasdiqlandi.')}>
                    Tasdiqlash
                  </button>
                  <button type="button" className="px-3 py-1 text-xs font-medium text-red-700 bg-red-50 rounded-md hover:bg-red-100 cursor-pointer"
                    onClick={() => {
                      const comment = window.prompt('Rad etish sababi (ixtiyoriy):') ?? null;
                      void act(() => api.post(`/api/education/${e.id}/review`, { status: 'rejected', comment }), 'Rad etildi.');
                    }}>
                    Rad etish
                  </button>
                </>
              )}
              {(mode === 'hr' || (mode === 'self' && e.status !== 'approved')) && (
                <button type="button" title="O'chirish" className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                  onClick={() => window.confirm("Bu yozuvni o'chirasizmi?") && void act(() => api.del(`/api/education/${e.id}`), "O'chirildi.")}>
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      ))}

      {canEdit && !adding && (
        <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 cursor-pointer">
          <Plus className="w-3.5 h-3.5" /> Ta&apos;lim ma&apos;lumotini qo&apos;shish
        </button>
      )}
      {adding && (
        <form
          className="border border-blue-200 bg-blue-50/40 rounded-xl p-4 space-y-3"
          onSubmit={async (ev) => {
            ev.preventDefault();
            setSaving(true);
            try {
              await api.post('/api/education', {
                employeeId,
                institution: form.institution,
                degree: form.degree,
                specialty: form.specialty,
                field: form.field || null,
                diplomaNumber: form.diplomaNumber || null,
                graduationYear: Number(form.graduationYear),
              });
              setAdding(false);
              setForm({ institution: '', degree: 'bachelor', specialty: '', field: '', diplomaNumber: '', graduationYear: '' });
              await load();
              onNotify(mode === 'hr' ? 'Saqlandi.' : "Saqlandi. Endi diplom skanini yuklang — HR bo'limi tekshiradi.");
            } catch (err) {
              onNotify(errorMessage(err));
            } finally {
              setSaving(false);
            }
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="sm:col-span-2 space-y-1">
              <span className="block text-xs font-medium text-slate-700">Oliy ta&apos;lim muassasasi</span>
              <input className={inputCls} required minLength={2} maxLength={200} value={form.institution} onChange={(e) => setForm({ ...form, institution: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Daraja</span>
              <select className={inputCls} value={form.degree} onChange={(e) => setForm({ ...form, degree: e.target.value as Degree })}>
                {(Object.keys(DEGREE) as Degree[]).map((d) => <option key={d} value={d}>{DEGREE[d]}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Bitirgan yili</span>
              <input type="number" className={inputCls} required min={1950} max={2100} value={form.graduationYear} onChange={(e) => setForm({ ...form, graduationYear: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Mutaxassislik</span>
              <input className={inputCls} required minLength={2} maxLength={200} value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Ta&apos;lim yo&apos;nalishi</span>
              <input className={inputCls} maxLength={200} value={form.field} onChange={(e) => setForm({ ...form, field: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Diplom raqami</span>
              <input className={inputCls} maxLength={40} value={form.diplomaNumber} onChange={(e) => setForm({ ...form, diplomaNumber: e.target.value })} />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer">Bekor qilish</button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60">
              {saving ? 'Saqlanmoqda...' : 'Saqlash'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
