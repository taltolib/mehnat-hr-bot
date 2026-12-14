import React, { useCallback, useEffect, useState } from 'react';
import { FileSignature, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { formatDateUz } from '../lib/dates';

type Kind = 'indefinite' | 'fixed';

export interface ApiContract {
  id: number;
  employeeId: number;
  contractNumber: string;
  contractDate: string;
  kind: Kind;
  startDate: string;
  endDate: string | null;
  probationMonths: number;
  salary: number | null;
  rate: number;
  note: string | null;
}

const KIND: Record<Kind, string> = { indefinite: 'Muddatsiz', fixed: 'Muddatli' };

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';

const today = () => new Date().toISOString().slice(0, 10);
const money = (n: number) => `${n.toLocaleString('ru-RU').replace(/,/g, ' ')} so'm`;

type Form = {
  contractNumber: string;
  contractDate: string;
  kind: Kind;
  startDate: string;
  endDate: string;
  probationMonths: string;
  salary: string;
  rate: string;
  note: string;
};

const EMPTY = (hireDate?: string): Form => ({
  contractNumber: '',
  contractDate: hireDate ?? today(),
  kind: 'indefinite',
  startDate: hireDate ?? today(),
  endDate: '',
  probationMonths: '0',
  salary: '',
  rate: '1',
  note: '',
});

const toForm = (c: ApiContract): Form => ({
  contractNumber: c.contractNumber,
  contractDate: c.contractDate,
  kind: c.kind,
  startDate: c.startDate,
  endDate: c.endDate ?? '',
  probationMonths: String(c.probationMonths),
  salary: c.salary === null ? '' : String(c.salary),
  rate: String(c.rate),
  note: c.note ?? '',
});

/** Fixed-term: days left until it ends (negative once ended). */
const daysLeft = (end: string) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 86_400_000);

/**
 * The employment contracts of one employee, newest (in force) first.
 *  - 'hr': HR in the employee card (add, edit, delete)
 *  - 'view': the employee's own cabinet (read-only)
 * The signed scan is uploaded with the documents ("Mehnat shartnomasi").
 */
export const ContractSection: React.FC<{
  employeeId: number;
  mode: 'hr' | 'view';
  /** ISO date; the default start of the first contract. */
  hireDate?: string;
  onNotify: (msg: string) => void;
}> = ({ employeeId, mode, hireDate, onNotify }) => {
  const [items, setItems] = useState<ApiContract[] | null>(null);
  /** null: closed; 0: a new contract; otherwise the id being edited. */
  const [editing, setEditing] = useState<number | null>(null);
  const [form, setForm] = useState<Form>(EMPTY(hireDate));
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await api.get<ApiContract[]>(`/api/contracts?employeeId=${employeeId}`));
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }, [employeeId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setSaving(true);
    try {
      const payload = {
        employeeId,
        contractNumber: form.contractNumber,
        contractDate: form.contractDate,
        kind: form.kind,
        startDate: form.startDate,
        endDate: form.kind === 'fixed' ? form.endDate : null,
        probationMonths: Number(form.probationMonths) || 0,
        salary: form.salary.trim() ? Number(form.salary.replace(/\s/g, '')) : null,
        rate: Number(form.rate) || 1,
        note: form.note || null,
      };
      if (editing) await api.put(`/api/contracts/${editing}`, payload);
      else await api.post('/api/contracts', payload);
      setEditing(null);
      await load();
      onNotify('Shartnoma saqlandi.');
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (c: ApiContract) => {
    if (!window.confirm(`№ ${c.contractNumber} shartnomani o'chirasizmi?`)) return;
    try {
      await api.del(`/api/contracts/${c.id}`);
      await load();
      onNotify("O'chirildi.");
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };

  return (
    <div className="space-y-3">
      {items === null && <p className="text-sm text-slate-500">Yuklanmoqda...</p>}
      {items?.length === 0 && editing === null && (
        <p className="text-sm text-slate-500">
          {mode === 'hr' ? "Mehnat shartnomasi ma'lumotlari kiritilmagan." : "Mehnat shartnomangiz ma'lumotlari hali kiritilmagan."}
        </p>
      )}
      {items?.map((c, i) => {
        const left = c.kind === 'fixed' && c.endDate ? daysLeft(c.endDate) : null;
        return (
          <div key={c.id} className={`border rounded-xl p-4 space-y-2 ${i === 0 ? 'border-slate-200' : 'border-slate-100 bg-slate-50/60'}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <FileSignature className={`w-5 h-5 mt-0.5 shrink-0 ${i === 0 ? 'text-blue-600' : 'text-slate-400'}`} />
                <div className="min-w-0 space-y-0.5">
                  <div className="text-sm font-bold text-slate-900">
                    Shartnoma № {c.contractNumber} <span className="font-normal text-slate-500">· {formatDateUz(c.contractDate)}</span>
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums">
                    {KIND[c.kind]} · {formatDateUz(c.startDate)}
                    {c.kind === 'fixed' && c.endDate ? ` — ${formatDateUz(c.endDate)}` : ' dan'}
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums">
                    {c.probationMonths ? `Sinov muddati: ${c.probationMonths} oy` : 'Sinov muddatisiz'}
                    {` · Stavka: ${c.rate}`}
                    {c.salary !== null ? ` · Maosh: ${money(c.salary)}` : ''}
                  </div>
                  {c.note && <div className="text-xs text-slate-500">{c.note}</div>}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {i === 0 ? (
                  left !== null && left < 0 ? (
                    <span className="px-2 py-0.5 rounded-md text-xs font-semibold text-red-700 bg-red-50">Muddati tugagan</span>
                  ) : left !== null && left <= 30 ? (
                    <span className="px-2 py-0.5 rounded-md text-xs font-semibold text-amber-800 bg-amber-50">{left} kun qoldi</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md text-xs font-semibold text-emerald-700 bg-emerald-50">Amaldagi</span>
                  )
                ) : (
                  <span className="px-2 py-0.5 rounded-md text-xs font-semibold text-slate-600 bg-slate-100">Avvalgi</span>
                )}
                {mode === 'hr' && (
                  <>
                    <button type="button" title="Tahrirlash" className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 cursor-pointer"
                      onClick={() => { setForm(toForm(c)); setEditing(c.id); }}>
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button type="button" title="O'chirish" className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                      onClick={() => void remove(c)}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}

      {mode === 'hr' && editing === null && (
        <button
          type="button"
          onClick={() => {
            setForm(items?.length ? { ...EMPTY(), probationMonths: '0' } : EMPTY(hireDate));
            setEditing(0);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> {items?.length ? 'Yangi shartnoma (uzaytirish) kiritish' : "Shartnoma ma'lumotlarini kiritish"}
        </button>
      )}

      {editing !== null && (
        <form className="border border-blue-200 bg-blue-50/40 rounded-xl p-4 space-y-3" onSubmit={(ev) => void save(ev)}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Shartnoma raqami</span>
              <input className={inputCls} required maxLength={40} value={form.contractNumber} onChange={(e) => set({ contractNumber: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Tuzilgan sana</span>
              <input type="date" className={inputCls} required value={form.contractDate} onChange={(e) => set({ contractDate: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Shartnoma turi</span>
              <select className={inputCls} value={form.kind} onChange={(e) => set({ kind: e.target.value as Kind })}>
                <option value="indefinite">Muddatsiz</option>
                <option value="fixed">Muddatli</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Sinov muddati</span>
              <select className={inputCls} value={form.probationMonths} onChange={(e) => set({ probationMonths: e.target.value })}>
                <option value="0">Sinov muddatisiz</option>
                {[1, 2, 3, 4, 5, 6].map((m) => <option key={m} value={m}>{m} oy</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Ishni boshlash sanasi</span>
              <input type="date" className={inputCls} required value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
            </label>
            {form.kind === 'fixed' ? (
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Tugash sanasi</span>
                <input type="date" className={inputCls} required min={form.startDate} value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} />
              </label>
            ) : (
              <div className="hidden sm:block" />
            )}
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Oylik maosh (so&apos;m)</span>
              <input inputMode="numeric" className={inputCls} placeholder="Masalan: 5000000" value={form.salary}
                onChange={(e) => set({ salary: e.target.value.replace(/[^\d\s.]/g, '') })} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Stavka</span>
              <select className={inputCls} value={form.rate} onChange={(e) => set({ rate: e.target.value })}>
                {['1', '0.75', '0.5', '0.25', '1.25', '1.5'].map((r) => (
                  <option key={r} value={r}>{r === '1' ? "1 (to'liq)" : r}</option>
                ))}
              </select>
            </label>
            <label className="sm:col-span-2 space-y-1">
              <span className="block text-xs font-medium text-slate-700">Izoh</span>
              <input className={inputCls} maxLength={500} placeholder="Masalan: qo'shimcha kelishuv, o'rindoshlik" value={form.note} onChange={(e) => set({ note: e.target.value })} />
            </label>
          </div>
          <p className="text-xs text-slate-500">
            Imzolangan shartnoma nusxasi «Hujjatlar»ga «Shartnoma» turi bilan yuklanadi.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer">Bekor qilish</button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60">
              {saving ? 'Saqlanmoqda...' : 'Saqlash'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
