import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScopeChips, scopeLabel, scopesToSave, type ScopeInput } from './ScopeChips';
import { Ban, Building2, CircleUser, Download, History, KeyRound, ListChecks, MapPin, Pencil, Plus, Trash2, Unlock, UserCog, Users, X } from 'lucide-react';
import { ChangePasswordCard } from './EmployeePortalView';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/dates';
import { adminApi } from '../services/hrService';
import {
  POSITION_LEVEL_LABELS,
  ROLE_LABELS,
  type ApiAuditEntry,
  type ApiBranch,
  type ApiDepartment,
  type ApiLoginEntry,
  type ApiPosition,
  type ApiUser,
  type ApiUserScope,
  type PositionLevel,
  type Role,
} from '../types/api';
import type { Employee } from '../types/hr';

type Tab = 'account' | 'users' | 'branches' | 'departments' | 'positions' | 'logins' | 'audit';

const inputCls =
  'px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white';
const btnPrimary =
  'inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60';
const btnGhost = 'p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer';

const ACTION_LABELS: Record<string, string> = {
  create: "Qo'shildi",
  update: "O'zgartirildi",
  delete: "O'chirildi",
  archive: 'Arxivga o\'tkazildi',
  restore: 'Arxivdan qaytarildi',
  review: "Ko'rib chiqildi",
  reset_password: 'Parol tiklandi',
  change_password: "Parol o'zgartirildi",
  view_confidential: "Maxfiy ma'lumot ko'rildi",
};

const ENTITY_LABELS: Record<string, string> = {
  employee: 'Xodim',
  user: 'Foydalanuvchi',
  department: "Bo'lim",
  branch: 'Filial',
  user_scopes: "Admin biriktirish",
  position: 'Lavozim',
  document: 'Hujjat',
  certificate: 'Sertifikat',
  leave_request: 'Ariza',
  course: 'Kurs',
  announcement: "E'lon",
  evaluation: 'Baholash',
};

export const AdminSettingsView: React.FC<{
  employees: Employee[];
  branches: ApiBranch[];
  departments: ApiDepartment[];
  positions: ApiPosition[];
  currentUserId: number;
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
  /** The director sees everything here; only HR changes it. */
  readOnly?: boolean;
}> = ({ employees, branches, departments, positions, currentUserId, onChanged, onNotify, readOnly = false }) => {
  const [tab, setTab] = useState<Tab>('users');
  const [error, setError] = useState<string | null>(null);

  const guard = async (fn: () => Promise<void>, success?: string) => {
    setError(null);
    try {
      await fn();
      if (success) onNotify(success);
    } catch (err) {
      // Also as a toast: the error box is at the top and the form may be far below it.
      setError(errorMessage(err));
      onNotify(errorMessage(err));
    }
  };

  const tabs: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'users', label: 'Foydalanuvchilar', icon: UserCog },
    { id: 'account', label: 'Mening akkauntim', icon: CircleUser },
    { id: 'branches', label: 'Filiallar', icon: MapPin },
    { id: 'departments', label: "Bo'limlar", icon: Building2 },
    { id: 'positions', label: 'Lavozimlar', icon: ListChecks },
    { id: 'logins', label: 'Kirishlar tarixi', icon: History },
    { id: 'audit', label: 'Amallar jurnali', icon: History },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Sozlamalar</h1>
        <p className="text-sm text-slate-600">Foydalanuvchilar, tashkiliy tuzilma va xavfsizlik jurnallari</p>
      </div>

      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg w-fit max-w-full">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                tab === t.id ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {readOnly && (
        <p role="status" className="p-3 text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg">
          Faqat ko&apos;rish rejimi: bu yerdagi o&apos;zgarishlarni HR administrator kiritadi.
        </p>
      )}

      {/* A disabled fieldset turns every form control and button inside it off at once. */}
      <fieldset disabled={readOnly} className="min-w-0 space-y-5">
        {tab === 'users' && (
          <UsersTab employees={employees} branches={branches} departments={departments} currentUserId={currentUserId} guard={guard} />
        )}
        {tab === 'branches' && <BranchesTab branches={branches} guard={guard} onChanged={onChanged} />}
        {tab === 'departments' && (
          <DepartmentsTab departments={departments} employees={employees} guard={guard} onChanged={onChanged} />
        )}
        {tab === 'positions' && (
          <PositionsTab positions={positions} departments={departments} guard={guard} onChanged={onChanged} />
        )}
        {tab === 'logins' && <LoginsTab />}
        {tab === 'account' && (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
            <h2 className="text-base font-bold text-slate-900">Mening akkauntim</h2>
            <p className="text-sm text-slate-600">
              O&apos;z parolingizni shu yerda almashtirasiz. Yangi parolda kamida 8 belgi, harf va raqam bo&apos;lsin.
              Boshqa xodimning parolini &quot;Foydalanuvchilar&quot; yorlig&apos;idagi 🔑 tugma bilan tiklaysiz.
            </p>
            <ChangePasswordCard onNotify={onNotify} />
          </div>
        )}
        {tab === 'audit' && <AuditTab />}
      </fieldset>
    </div>
  );
};

type Guard = (fn: () => Promise<void>, success?: string) => Promise<void>;

// ---- Users ------------------------------------------------------------------------

/** One starting password for every employee without an account; each changes it at first login. */
const BulkAccounts: React.FC<{ count: number; guard: Guard; onDone: () => Promise<void> }> = ({ count, guard, onDone }) => {
  const [password, setPassword] = useState('');
  const [created, setCreated] = useState<{ employeeId: number; fullName: string; username: string }[] | null>(null);

  const download = () => {
    if (!created) return;
    const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = '\ufeff' + [['F.I.Sh.', 'Login'], ...created.map((c) => [c.fullName, c.username])].map((r) => r.map(cell).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'xodimlar_loginlari.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (count === 0 && !created) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
      <div className="flex items-start gap-2.5">
        <Users className="w-5 h-5 text-blue-600 mt-0.5" />
        <div>
          <h2 className="text-base font-bold text-slate-900">Barcha xodimlarga login ochish</h2>
          <p className="text-xs text-slate-600">
            Loginsiz {count} ta xodimga bir xil boshlang&apos;ich parol bilan login ochiladi. Login ism-familiyadan
            yasaladi (familiya + ism, masalan: amonovjahongir). Har bir xodim birinchi kirishda parolini o&apos;zgartirishi shart.
          </p>
        </div>
      </div>
      {count > 0 && (
        <form
          className="flex flex-col sm:flex-row gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (!window.confirm(`${count} ta xodimga bir xil parol bilan login ochilsinmi?`)) return;
            void guard(async () => {
              const r = await api.post<{ created: { employeeId: number; fullName: string; username: string }[] }>(
                '/api/users/bulk-employee-accounts',
                { password }
              );
              setCreated(r.created);
              setPassword('');
              await onDone();
            }, 'Loginlar ochildi.');
          }}
        >
          <input
            type="text"
            className={`${inputCls} sm:w-72`}
            required
            minLength={8}
            autoComplete="off"
            placeholder="Boshlang'ich parol (kamida 8 belgi)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-label="Boshlang'ich parol"
          />
          <button type="submit" className={btnPrimary}>
            <KeyRound className="w-3.5 h-3.5" /> {count} ta xodimga login ochish
          </button>
        </form>
      )}
      {created && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-emerald-800">{created.length} ta login ochildi.</p>
            <button type="button" className={btnPrimary} onClick={download}>
              <Download className="w-3.5 h-3.5" /> Ro&apos;yxatni yuklab olish (CSV)
            </button>
          </div>
          <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-sm">
              <tbody className="divide-y divide-slate-100">
                {created.map((c) => (
                  <tr key={c.employeeId}>
                    <td className="py-2 px-3">{c.fullName}</td>
                    <td className="py-2 px-3 font-mono">{c.username}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-amber-800">
            Parolni xodimlarga shaxsan yetkazing. Ular birinchi kirishgacha bir-birining akkauntiga shu parol bilan kira oladi,
            shuning uchun tezroq kirib parolni almashtirishlarini so&apos;rang.
          </p>
        </div>
      )}
    </div>
  );
};

/**
 * HR gives a department head the branches and departments to look after. Each row is a
 * branch, a department, or a department inside a branch.
 */
const ScopeEditor: React.FC<{
  user: ApiUser;
  branches: ApiBranch[];
  departments: ApiDepartment[];
  guard: Guard;
  onClose: () => void;
  onSaved: () => Promise<void>;
}> = ({ user, branches, departments, guard, onClose, onSaved }) => {
  const [rows, setRows] = useState<ApiUserScope[]>(user.scopes);
  const pending = useRef<ScopeInput | null>(null);
  const onPending = useCallback((p: ScopeInput | null) => {
    pending.current = p;
  }, []);

  return (
    <div className="bg-blue-50/60 border border-blue-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {user.employeeName ?? user.username}: biriktirilgan filial va bo&apos;limlar
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Faqat filial tanlansa, o&apos;sha filialning hamma xodimlari; faqat bo&apos;lim tanlansa, shu bo&apos;limning hamma filiallardagi
            xodimlari; ikkalasi tanlansa, o&apos;sha filialning o&apos;sha bo&apos;limi. Hech narsa biriktirilmasa, o&apos;z kartochkasidagi filial va
            bo&apos;limni ko&apos;radi (faqat filial tanlangan bo&apos;lsa, butun filialni).
          </p>
        </div>
        <button type="button" className={btnGhost} onClick={onClose} aria-label="Yopish">
          <X className="w-4 h-4" />
        </button>
      </div>

      <ScopeChips rows={rows} onRowsChange={setRows} branches={branches} departments={departments} onPendingChange={onPending} selectCls={inputCls} />

      <div className="flex justify-end gap-2">
        <button type="button" className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer" onClick={onClose}>
          Bekor qilish
        </button>
        <button
          type="button"
          className={btnPrimary}
          onClick={() =>
            void guard(async () => {
              // A choice left in the selects without pressing "Qo'shish" counts too.
              await adminApi.setScopes(user.id, scopesToSave(rows, pending.current));
              await onSaved();
              onClose();
            }, 'Biriktirish saqlandi.')
          }
        >
          Saqlash
        </button>
      </div>
    </div>
  );
};

const UsersTab: React.FC<{
  employees: Employee[];
  branches: ApiBranch[];
  departments: ApiDepartment[];
  currentUserId: number;
  guard: Guard;
}> = ({ employees, branches, departments, currentUserId, guard }) => {
  const [users, setUsers] = useState<ApiUser[] | null>(null);
  const [scopeFor, setScopeFor] = useState<ApiUser | null>(null);
  const [form, setForm] = useState({ username: '', password: '', role: 'employee' as Role, employeeId: '' });
  const [resetFor, setResetFor] = useState<ApiUser | null>(null);
  const [resetPw, setResetPw] = useState('');

  const load = useCallback(() => guard(async () => setUsers(await adminApi.users())), [guard]);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const linked = new Set((users ?? []).map((u) => u.employeeId).filter(Boolean));
  const unlinked = employees.filter((e) => !linked.has(e.raw.id));
  const withoutAccount = users === null ? 0 : unlinked.filter((e) => e.raw.status !== 'dismissed').length;

  return (
    <div className="space-y-5">
      <BulkAccounts count={withoutAccount} guard={guard} onDone={load} />
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void guard(async () => {
            await adminApi.createUser({
              username: form.username.trim().toLowerCase(),
              password: form.password,
              role: form.role,
              employeeId: form.employeeId ? Number(form.employeeId) : null,
            });
            setForm({ username: '', password: '', role: 'employee', employeeId: '' });
            await load();
          }, 'Yangi akkaunt ochildi.');
        }}
        className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
      >
        <h2 className="text-base font-bold text-slate-900">Yangi akkaunt ochish</h2>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <select className={inputCls} value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} aria-label="Xodim">
            <option value="">— Xodimsiz (direktor/HR) —</option>
            {unlinked.map((e) => (
              <option key={e.id} value={e.raw.id}>{e.fullName}</option>
            ))}
          </select>
          <input className={inputCls} required placeholder="Login" pattern="[a-zA-Z0-9._\-]{3,32}" autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} aria-label="Login" />
          <input className={inputCls} required minLength={8} placeholder="Vaqtinchalik parol" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} aria-label="Vaqtinchalik parol" />
          <select className={inputCls} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })} aria-label="Rol">
            {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </select>
          <button type="submit" className={`${btnPrimary} justify-center`}>
            <Plus className="w-3.5 h-3.5" /> Ochish
          </button>
        </div>
        <p className="text-xs text-slate-500">
          Foydalanuvchi birinchi kirishda parolini o&apos;zgartiradi. &quot;Bo&apos;lim boshlig&apos;i&quot; va &quot;Xodim&quot; rollari xodimga bog&apos;lanishi shart.
        </p>
      </form>

      {scopeFor && (
        <ScopeEditor
          key={scopeFor.id}
          user={scopeFor}
          branches={branches}
          departments={departments}
          guard={guard}
          onClose={() => setScopeFor(null)}
          onSaved={load}
        />
      )}

      {/* A dialog in the middle of the screen: the key button is far down a long list. */}
      {resetFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Parolni tiklash">
          <button
            type="button"
            className="absolute inset-0 bg-slate-900/50 cursor-default"
            onClick={() => {
              setResetFor(null);
              setResetPw('');
            }}
            aria-label="Yopish"
          />
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              void guard(async () => {
                await adminApi.resetPassword(resetFor.id, resetPw);
                setResetFor(null);
                setResetPw('');
                await load();
              }, `${resetFor.username} uchun vaqtinchalik parol o'rnatildi.`);
            }}
            className="relative w-full max-w-md bg-white rounded-2xl shadow-xl p-6 space-y-4"
          >
            <div>
              <h2 className="text-base font-bold text-slate-900">Parolni tiklash</h2>
              <p className="text-sm text-slate-600 mt-1">
                <strong>{resetFor.username}</strong>
                {resetFor.employeeName ? ` (${resetFor.employeeName})` : ''} uchun yangi vaqtinchalik parol. Xodim birinchi kirishda
                uni o&apos;z paroliga almashtiradi.
              </p>
            </div>
            <input
              className={`${inputCls} w-full`}
              required
              minLength={8}
              maxLength={128}
              autoFocus
              autoComplete="new-password"
              placeholder="Kamida 8 ta belgi"
              value={resetPw}
              onChange={(e) => setResetPw(e.target.value)}
              aria-label="Yangi parol"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 cursor-pointer"
                onClick={() => {
                  setResetFor(null);
                  setResetPw('');
                }}
              >
                Bekor qilish
              </button>
              <button type="submit" className={btnPrimary}>Saqlash</button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <th className="py-3 px-5">Login</th>
                <th className="py-3 px-4">Xodim</th>
                <th className="py-3 px-4">Rol</th>
                <th className="py-3 px-4">Biriktirilgan</th>
                <th className="py-3 px-4">Oxirgi kirish</th>
                <th className="py-3 px-4">Holati</th>
                <th className="py-3 px-5 text-right">Amallar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users === null ? (
                <tr><td colSpan={7} className="p-6 text-center text-slate-500">Yuklanmoqda...</td></tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-5 font-mono text-slate-900">{u.username}</td>
                    <td className="py-3 px-4 text-slate-700">{u.employeeName ?? '—'}</td>
                    <td className="py-3 px-4">
                      <select
                        className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white"
                        value={u.role}
                        disabled={u.id === currentUserId}
                        onChange={(e) =>
                          void guard(async () => {
                            await adminApi.updateUser(u.id, { role: e.target.value as Role });
                            await load();
                          }, 'Rol yangilandi.')
                        }
                        aria-label={`${u.username} roli`}
                      >
                        {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                          <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {u.role === 'dept_head' ? (
                        <div className="flex flex-wrap items-center gap-1 max-w-72">
                          {u.scopes.length === 0 ? (
                            <span className="text-slate-500">Kartochkasidagi filial/bo&apos;lim</span>
                          ) : (
                            u.scopes.map((s) => (
                              <span key={`${s.branchId}:${s.departmentId}`} className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 font-semibold">
                                {scopeLabel(s)}
                              </span>
                            ))
                          )}
                          <button
                            type="button"
                            onClick={() => setScopeFor(u)}
                            className="px-2 py-0.5 rounded-md border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                          >
                            Biriktirish
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">{formatDateTime(u.lastLoginAt)}</td>
                    <td className="py-3 px-4 text-xs">
                      {u.isBlocked ? (
                        <span className="text-red-700 font-medium">Bloklangan</span>
                      ) : u.mustChangePassword ? (
                        <span className="text-amber-700 font-medium">Parol almashtirilishi kerak</span>
                      ) : (
                        <span className="text-emerald-700 font-medium">Faol</span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button type="button" className={btnGhost} title="Parolni tiklash" aria-label={`${u.username}: parolni tiklash`} onClick={() => setResetFor(u)}>
                        <KeyRound className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        className={btnGhost}
                        title="Loginni o'zgartirish"
                        aria-label={`${u.username}: loginni o'zgartirish`}
                        onClick={() => {
                          const next = window.prompt(`${u.username} uchun yangi login (3–32 belgi: a-z, 0-9, . _ -):`, u.username);
                          if (!next || next.trim().toLowerCase() === u.username) return;
                          void guard(async () => {
                            await adminApi.updateUser(u.id, { username: next.trim().toLowerCase() });
                            await load();
                          }, `Login o'zgartirildi: ${next.trim().toLowerCase()}`);
                        }}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      {u.id !== currentUserId && (
                        <button
                          type="button"
                          className={btnGhost}
                          title={u.isBlocked ? 'Blokdan chiqarish' : 'Bloklash'}
                          onClick={() =>
                            void guard(async () => {
                              await adminApi.updateUser(u.id, { isBlocked: !u.isBlocked });
                              await load();
                            }, u.isBlocked ? 'Akkaunt blokdan chiqarildi.' : 'Akkaunt bloklandi.')
                          }
                        >
                          {u.isBlocked ? <Unlock className="w-4 h-4" /> : <Ban className="w-4 h-4" />}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

// ---- Branches (filiallar) --------------------------------------------------------------

const BranchesTab: React.FC<{ branches: ApiBranch[]; guard: Guard; onChanged: () => Promise<void> }> = ({ branches, guard, onChanged }) => {
  const [name, setName] = useState('');
  return (
    <div className="space-y-5">
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void guard(async () => {
            await adminApi.createBranch(name.trim());
            setName('');
            await onChanged();
          }, "Filial qo'shildi.");
        }}
        className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-end gap-3"
      >
        <label className="flex-1 min-w-48 space-y-1">
          <span className="block text-xs font-medium text-slate-700">Yangi filial nomi</span>
          <input className={`${inputCls} w-full`} required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className={btnPrimary}><Plus className="w-3.5 h-3.5" /> Qo&apos;shish</button>
      </form>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
              <th className="py-3 px-5">Filial</th>
              <th className="py-3 px-4 text-right">Xodimlar</th>
              <th className="py-3 px-5 text-right">Amallar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {branches.map((b) => (
              <tr key={b.id}>
                <td className="py-3 px-5 font-semibold text-slate-900">{b.name}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">{b.employeeCount}</td>
                <td className="py-3 px-5 text-right whitespace-nowrap">
                  <button
                    type="button"
                    className={btnGhost}
                    title="Nomini o'zgartirish"
                    aria-label={`${b.name}: nomini o'zgartirish`}
                    onClick={() => {
                      const next = window.prompt('Filialning yangi nomi:', b.name);
                      if (!next || next.trim() === b.name) return;
                      void guard(async () => {
                        await adminApi.renameBranch(b.id, next.trim());
                        await onChanged();
                      }, "Filial nomi o'zgartirildi.");
                    }}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    className={btnGhost}
                    title="O'chirish"
                    aria-label={`${b.name}: o'chirish`}
                    onClick={() => {
                      if (!window.confirm(`"${b.name}" filialini o'chirasizmi?`)) return;
                      void guard(async () => {
                        await adminApi.deleteBranch(b.id);
                        await onChanged();
                      }, "Filial o'chirildi.");
                    }}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---- Departments ---------------------------------------------------------------------

const DepartmentsTab: React.FC<{
  departments: ApiDepartment[];
  employees: Employee[];
  guard: Guard;
  onChanged: () => Promise<void>;
}> = ({ departments, employees, guard, onChanged }) => {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');

  return (
    <div className="space-y-5">
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void guard(async () => {
            await adminApi.createDepartment({ name: name.trim(), parentId: parentId ? Number(parentId) : null, headEmployeeId: null });
            setName('');
            setParentId('');
            await onChanged();
          }, "Bo'lim qo'shildi.");
        }}
        className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-end gap-3"
      >
        <label className="flex-1 min-w-48 space-y-1">
          <span className="block text-xs font-medium text-slate-700">Yangi bo&apos;lim nomi</span>
          <input className={`${inputCls} w-full`} required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="min-w-48 space-y-1">
          <span className="block text-xs font-medium text-slate-700">Yuqori bo&apos;lim</span>
          <select className={`${inputCls} w-full`} value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">— Yo&apos;q (to&apos;g&apos;ridan-to&apos;g&apos;ri direktorga) —</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
        <button type="submit" className={btnPrimary}><Plus className="w-3.5 h-3.5" /> Qo&apos;shish</button>
        <p className="basis-full text-xs text-slate-500">
          Bo&apos;lim bu ish yo&apos;nalishi (Buxgalteriya, Kassa, Ofline...). Shahar va ofislarni (Samarqand, Urgut, Pastdarg&apos;om)
          bu yerga emas, «Filiallar» yorlig&apos;iga qo&apos;shing.
        </p>
      </form>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <th className="py-3 px-5">Bo&apos;lim</th>
                <th className="py-3 px-4">Bo&apos;lim boshlig&apos;i</th>
                <th className="py-3 px-4 text-right">Xodimlar</th>
                <th className="py-3 px-5 text-right">Amallar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {departments.length === 0 && (
                <tr><td colSpan={4} className="p-6 text-center text-slate-500">Hozircha bo&apos;limlar yo&apos;q.</td></tr>
              )}
              {departments.map((d) => (
                <tr key={d.id}>
                  <td className="py-3 px-5 font-semibold text-slate-900">
                    {d.name}
                    {d.parentId && (
                      <span className="block text-xs font-normal text-slate-500">
                        ↳ {departments.find((p) => p.id === d.parentId)?.name}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <select
                      className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white max-w-56"
                      value={d.headEmployeeId ?? ''}
                      onChange={(e) =>
                        void guard(async () => {
                          await adminApi.updateDepartment(d.id, { headEmployeeId: e.target.value ? Number(e.target.value) : null });
                          await onChanged();
                        }, "Bo'lim boshlig'i tayinlandi.")
                      }
                      aria-label={`${d.name} boshlig'i`}
                    >
                      <option value="">— Tayinlanmagan —</option>
                      {employees.map((e) => (
                        <option key={e.id} value={e.raw.id}>{e.fullName}</option>
                      ))}
                    </select>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{d.employeeCount}</td>
                  <td className="py-3 px-5 text-right">
                    <button
                      type="button"
                      className={btnGhost}
                      title="O'chirish"
                      onClick={() => {
                        if (!window.confirm(`"${d.name}" bo'limini o'chirasizmi?`)) return;
                        void guard(async () => {
                          await adminApi.deleteDepartment(d.id);
                          await onChanged();
                        }, "Bo'lim o'chirildi.");
                      }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

// ---- Positions -----------------------------------------------------------------------

const PositionsTab: React.FC<{
  positions: ApiPosition[];
  departments: ApiDepartment[];
  guard: Guard;
  onChanged: () => Promise<void>;
}> = ({ positions, departments, guard, onChanged }) => {
  const [title, setTitle] = useState('');
  const [level, setLevel] = useState<PositionLevel>('specialist');
  const [departmentId, setDepartmentId] = useState('');

  return (
    <div className="space-y-5">
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void guard(async () => {
            await adminApi.createPosition({ title: title.trim(), level, departmentId: departmentId ? Number(departmentId) : null });
            setTitle('');
            await onChanged();
          }, "Lavozim qo'shildi.");
        }}
        className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-end gap-3"
      >
        <label className="flex-1 min-w-48 space-y-1">
          <span className="block text-xs font-medium text-slate-700">Lavozim nomi</span>
          <input className={`${inputCls} w-full`} required minLength={2} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Toifa (tuzilmadagi daraja)</span>
          <select className={inputCls} value={level} onChange={(e) => setLevel(e.target.value as PositionLevel)}>
            {(Object.keys(POSITION_LEVEL_LABELS) as PositionLevel[]).map((l) => (
              <option key={l} value={l}>{POSITION_LEVEL_LABELS[l]}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Bo&apos;lim</span>
          <select className={inputCls} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">Barcha bo&apos;limlar uchun</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
        <button type="submit" className={btnPrimary}><Plus className="w-3.5 h-3.5" /> Qo&apos;shish</button>
      </form>

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {positions.map((p) => (
          <div key={p.id} className="px-5 py-3 flex items-center justify-between gap-3 text-sm">
            <div>
              <span className="font-semibold text-slate-900">{p.title}</span>
              <span className="ml-2 text-xs text-slate-500">
                {POSITION_LEVEL_LABELS[p.level]} · {p.departmentName ?? "Barcha bo'limlar"}
              </span>
            </div>
            <button
              type="button"
              className={btnGhost}
              title="O'chirish"
              onClick={() => {
                if (!window.confirm(`"${p.title}" lavozimini o'chirasizmi?`)) return;
                void guard(async () => {
                  await adminApi.deletePosition(p.id);
                  await onChanged();
                }, "Lavozim o'chirildi.");
              }}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

// ---- Logs ----------------------------------------------------------------------------

function useLoader<T>(fn: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fn().then(setData).catch((e) => setError(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { data, error };
}

const LoginsTab: React.FC = () => {
  const { data, error } = useLoader<ApiLoginEntry[]>(adminApi.loginHistory);
  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {error && <p className="p-4 text-sm text-red-700">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
              <th className="py-3 px-5">Vaqt</th>
              <th className="py-3 px-4">Login</th>
              <th className="py-3 px-4">Natija</th>
              <th className="py-3 px-4">IP</th>
              <th className="py-3 px-5">Qurilma</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(data ?? []).map((l) => (
              <tr key={l.id}>
                <td className="py-2.5 px-5 text-xs tabular-nums text-slate-600 whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                <td className="py-2.5 px-4 font-mono">{l.username}</td>
                <td className="py-2.5 px-4 text-xs">
                  {l.success ? (
                    <span className="text-emerald-700 font-medium">Muvaffaqiyatli</span>
                  ) : (
                    <span className="text-red-700 font-medium">{l.reason === 'blocked' ? 'Bloklangan' : "Noto'g'ri parol"}</span>
                  )}
                </td>
                <td className="py-2.5 px-4 text-xs font-mono text-slate-600">{l.ip}</td>
                <td className="py-2.5 px-5 text-xs text-slate-500 max-w-xs truncate" title={l.userAgent ?? ''}>{l.userAgent}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const AuditTab: React.FC = () => {
  const { data, error } = useLoader<ApiAuditEntry[]>(adminApi.auditLog);
  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {error && <p className="p-4 text-sm text-red-700">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
              <th className="py-3 px-5">Vaqt</th>
              <th className="py-3 px-4">Kim</th>
              <th className="py-3 px-4">Amal</th>
              <th className="py-3 px-4">Obyekt</th>
              <th className="py-3 px-5">Tafsilotlar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(data ?? []).map((a) => (
              <tr key={a.id}>
                <td className="py-2.5 px-5 text-xs tabular-nums text-slate-600 whitespace-nowrap">{formatDateTime(a.createdAt)}</td>
                <td className="py-2.5 px-4 font-mono text-xs">{a.username ?? '—'}</td>
                <td className="py-2.5 px-4 text-xs">{ACTION_LABELS[a.action] ?? a.action}</td>
                <td className="py-2.5 px-4 text-xs">{ENTITY_LABELS[a.entity] ?? a.entity} #{a.entityId}</td>
                <td className="py-2.5 px-5 text-xs text-slate-600 max-w-md">
                  <code className="break-all">{a.details ? JSON.stringify(a.details) : ''}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
