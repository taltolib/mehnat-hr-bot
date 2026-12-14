import React, { useCallback, useEffect, useState } from 'react';
import { Shuffle, Trash2 } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateUz } from '../lib/dates';

interface FaceAlias {
  alias: string;
  branch: string;
  deviceNo: string;
  createdBy: string | null;
  createdAt: string;
}

interface Info {
  empNo: string | null;
  homeBranch: string | null;
  branches: string[];
  aliases: FaceAlias[];
}

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';

/**
 * «Qo'shimcha Face ID»: the person works for a while at another branch and is enrolled on
 * that branch's terminal under a number of its own; those scans count as theirs. Saved at
 * once (not with the form), in the Face ID system itself, so its bot and panel agree.
 */
export const FaceAliasSection: React.FC<{ employeeId: number }> = ({ employeeId }) => {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [branch, setBranch] = useState('');
  const [deviceNo, setDeviceNo] = useState('');
  const [busy, setBusy] = useState(false);
  const [merge, setMerge] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<Info>(`/api/employees/${employeeId}/face-aliases`)
      .then((r) => {
        setInfo(r);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [employeeId]);
  useEffect(load, [load]);

  const add = async (confirmMerge: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/employees/${employeeId}/face-aliases`, { branch, deviceNo: deviceNo.trim(), merge: confirmMerge });
      setDeviceNo('');
      setMerge(null);
      load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ALIAS_MERGE') setMerge(e.message);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a: FaceAlias) => {
    if (!window.confirm(`${a.branch} qurilmasidagi ${a.deviceNo}-raqam biriktirilishini bekor qilasizmi? O'tgan kunlar saqlanib qoladi.`)) return;
    setBusy(true);
    try {
      await api.del(`/api/employees/${employeeId}/face-aliases/${encodeURIComponent(a.alias)}`);
      load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const others = info ? info.branches.filter((b) => b !== info.homeBranch) : [];
  return (
    <div className="sm:col-span-2 space-y-2 p-3 border border-slate-200 rounded-xl bg-slate-50/70">
      <div className="flex items-center gap-2">
        <Shuffle className="w-4 h-4 text-blue-700" />
        <span className="text-sm font-semibold text-slate-800">Qo&apos;shimcha Face ID (boshqa filial qurilmasi)</span>
      </div>
      <p className="text-xs text-slate-500">
        Xodim vaqtincha boshqa filialda ishlasa: yuzini o&apos;sha filial qurilmasiga qo&apos;shing va qurilmadagi raqamini shu yerga yozing.
        Ikkala qurilmadagi kirish-chiqishi shu xodimga yoziladi. Darhol saqlanadi.
      </p>
      {error && <p className="text-xs text-red-700">{error}</p>}
      {!info && !error && <p className="text-xs text-slate-500">Yuklanmoqda…</p>}
      {info && !info.empNo && <p className="text-xs text-amber-800">Avval yuqorida xodimning asosiy «Face ID raqami»ni kiriting va saqlang.</p>}
      {info?.empNo && (
        <>
          <p className="text-xs text-slate-600">
            Asosiy: <strong>{info.empNo}</strong>
            {info.homeBranch ? ` (${info.homeBranch})` : ''}
          </p>
          {info.aliases.length > 0 && (
            <ul className="space-y-1">
              {info.aliases.map((a) => (
                <li key={a.alias} className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm">
                  <span>
                    🔀 <strong>{a.branch}</strong> · qurilmadagi raqam {a.deviceNo}
                    <span className="block text-xs text-slate-500">
                      {formatDateUz(a.createdAt.slice(0, 10))}
                      {a.createdBy ? ` · ${a.createdBy}` : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void remove(a)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                    title="Bekor qilish"
                    aria-label={`${a.branch} ${a.deviceNo}: bekor qilish`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {merge ? (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
              <p className="text-xs text-amber-900">{merge}</p>
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => void add(true)} className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 cursor-pointer">
                  Ha, shu xodimning o&apos;zi, birlashtirish
                </button>
                <button type="button" onClick={() => setMerge(null)} className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer">
                  Bekor qilish
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
              <select className={inputCls} value={branch} onChange={(x) => setBranch(x.target.value)} aria-label="Filial">
                <option value="">Filialni tanlang</option>
                {others.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <input
                className={inputCls}
                maxLength={32}
                placeholder="Qurilmadagi raqami, masalan 57"
                value={deviceNo}
                onChange={(x) => setDeviceNo(x.target.value)}
                aria-label="Qurilmadagi raqami"
              />
              <button
                type="button"
                disabled={busy || !branch || !deviceNo.trim()}
                onClick={() => void add(false)}
                className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                Biriktirish
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
