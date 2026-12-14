import React, { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { ApiBranch, ApiDepartment, ApiUserScope } from '../types/api';

export type ScopeInput = { branchId: number | null; departmentId: number | null };

const key = (s: ScopeInput) => `${s.branchId ?? 0}:${s.departmentId ?? 0}`;

/** What a scope covers, in words: "Urgut → Kassa", "Urgut (hamma bo'limlar)", "Kassa (hamma filiallar)". */
export const scopeLabel = (s: Pick<ApiUserScope, 'branchName' | 'departmentName'>) =>
  s.branchName && s.departmentName
    ? `${s.branchName} → ${s.departmentName}`
    : s.branchName
      ? `${s.branchName} (hamma bo'limlar)`
      : `${s.departmentName} (hamma filiallar)`;

/** The rows to save: the chips plus a branch/department still chosen in the selects. */
export function scopesToSave(rows: ApiUserScope[], pending: ScopeInput | null): ScopeInput[] {
  const all = [...rows.map((r) => ({ branchId: r.branchId, departmentId: r.departmentId })), ...(pending ? [pending] : [])];
  const seen = new Set<string>();
  return all.filter((s) => !seen.has(key(s)) && seen.add(key(s)));
}

/**
 * The branches and departments a department head looks after, as removable chips with
 * a branch + department picker. Controlled: the parent keeps the rows and saves them.
 */
export const ScopeChips: React.FC<{
  rows: ApiUserScope[];
  onRowsChange: (rows: ApiUserScope[]) => void;
  branches: ApiBranch[];
  departments: ApiDepartment[];
  /** Tells the parent what is chosen but not yet added, so saving does not lose it. */
  onPendingChange?: (pending: ScopeInput | null) => void;
  selectCls: string;
}> = ({ rows, onRowsChange, branches, departments, onPendingChange, selectCls }) => {
  const [branchId, setBranchId] = useState('');
  const [departmentId, setDepartmentId] = useState('');

  useEffect(() => {
    onPendingChange?.(
      branchId || departmentId ? { branchId: branchId ? Number(branchId) : null, departmentId: departmentId ? Number(departmentId) : null } : null
    );
  }, [branchId, departmentId, onPendingChange]);

  const add = () => {
    if (!branchId && !departmentId) return;
    const b = branches.find((x) => String(x.id) === branchId) ?? null;
    const d = departments.find((x) => String(x.id) === departmentId) ?? null;
    const next: ApiUserScope = { branchId: b?.id ?? null, branchName: b?.name ?? null, departmentId: d?.id ?? null, departmentName: d?.name ?? null };
    if (!rows.some((r) => key(r) === key(next))) onRowsChange([...rows, next]);
    setBranchId('');
    setDepartmentId('');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {rows.length === 0 && <span className="text-sm text-slate-500">Hozircha biriktirilmagan.</span>}
        {rows.map((r) => (
          <span key={key(r)} className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 text-xs font-semibold text-blue-800 bg-white border border-blue-200 rounded-full">
            {scopeLabel(r)}
            <button
              type="button"
              onClick={() => onRowsChange(rows.filter((x) => key(x) !== key(r)))}
              className="p-0.5 rounded-full hover:bg-blue-100 cursor-pointer"
              aria-label={`${scopeLabel(r)}: olib tashlash`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Filial</span>
          <select className={selectCls} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">— Hamma filiallar —</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Bo&apos;lim</span>
          <select className={selectCls} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">— Hamma bo&apos;limlar —</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={add}
          disabled={!branchId && !departmentId}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60"
        >
          <Plus className="w-3.5 h-3.5" /> Qo&apos;shish
        </button>
      </div>
    </div>
  );
};
