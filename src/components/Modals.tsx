import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { daysUntil, formatDateUz, todayIso } from '../lib/dates';
import type { AccountInput, EmployeeInput } from '../services/hrService';
import {
  ROLE_LABELS,
  type ApiBranch,
  type ApiDepartment,
  type ApiUserScope,
  type ApiEmployee,
  type ApiPosition,
  type PositionLevel,
  type Role,
} from '../types/api';
import type { Announcement, DocumentCategory, Employee, HrDocument, LeaveType } from '../types/hr';
import { FormFileInput, PhotoControls, RecordFileActions } from './FileControls';
import { PositionHistory } from './Notifications';
import { EducationSection } from './EducationSection';
import { ContractSection } from './ContractSection';
import { FaceAliasSection } from './FaceAliasSection';
import { RequiredDocsChecklist } from './RequiredDocs';
import { scopeLabel } from './ScopeChips';
import { adminApi } from '../services/hrService';
import { CONFIDENTIAL_DOC_CATEGORIES } from '../lib/adapters';
import { EmployeeAvatar } from './VisualAssets';

const INCOMPLETE_LABEL: Record<string, string> = {
  birth_date: "tug'ilgan sana",
  gender: 'jinsi',
  hire_date: 'ishga kirgan sana (birinchi Face ID o\'tishidan taxminan olingan)',
  name: 'familiya va ism (tartibini tekshiring)',
};

// ---- Shared building blocks ------------------------------------------------------

const inputCls =
  'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white disabled:bg-slate-100 disabled:text-slate-500';

const ModalShell: React.FC<{
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}> = ({ title, onClose, children, wide }) => (
  <div
    className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto"
    role="dialog"
    aria-modal="true"
  >
    <div
      className={`bg-white border border-slate-200 rounded-2xl w-full ${wide ? 'max-w-3xl' : 'max-w-2xl'} shadow-lg overflow-hidden my-8`}
    >
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
        <h3 className="text-base font-bold text-slate-900">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
          aria-label="Yopish"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
      <div className="p-6 max-h-[80vh] overflow-y-auto">{children}</div>
    </div>
  </div>
);

const Field: React.FC<{ label: string; children: React.ReactNode; className?: string; hint?: string }> = ({
  label,
  children,
  className,
  hint,
}) => (
  <div className={className}>
    <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
    {children}
    {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
  </div>
);

const ErrorBox: React.FC<{ error: string | null }> = ({ error }) =>
  error ? (
    <div role="alert" className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
      {error}
    </div>
  ) : null;

const FormActions: React.FC<{ onClose: () => void; saving: boolean; label: string; savingLabel?: string }> = ({
  onClose,
  saving,
  label,
  savingLabel = 'Saqlanmoqda...',
}) => (
  <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
    <button
      type="button"
      onClick={onClose}
      className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
    >
      Bekor qilish
    </button>
    <button
      type="submit"
      disabled={saving}
      className="px-5 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60"
    >
      {saving ? savingLabel : label}
    </button>
  </div>
);

/** Runs an async submit, keeps the modal open and shows the server's message on failure. */
function useSubmit(onClose: () => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await fn();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return { saving, error, setError, run };
}

const blank = (v: string) => (v.trim() ? v.trim() : null);

/** Suggested access role for a position title (HR can change it). */
function defaultRoleForPosition(title: string | undefined, level: PositionLevel | undefined): Role {
  const t = (title ?? '').trim().toLowerCase();
  if (t === 'hr') return 'hr_admin';
  if (/^(ta.?sischi|muassis)/.test(t)) return 'founder';
  if (/^kassir/.test(t)) return 'cashier';
  if (level === 'director') return 'director';
  if (level === 'head') return 'dept_head';
  if (level === 'intern') return 'intern';
  return 'employee';
}

// ---- Employee create / edit -----------------------------------------------------

type EmployeeFormMode = 'create' | 'edit' | 'self';

export const EmployeeFormModal: React.FC<{
  mode: EmployeeFormMode;
  employee: ApiEmployee | null;
  branches: ApiBranch[];
  departments: ApiDepartment[];
  positions: ApiPosition[];
  managers: Employee[];
  /** A department head editing their staff: work details only, no personal data. */
  headMode?: boolean;
  onClose: () => void;
  onSubmit: (input: Partial<EmployeeInput>, account: AccountInput | null) => Promise<void>;
}> = ({ mode, employee, branches, departments, positions, managers, headMode = false, onClose, onSubmit }) => {
  const e = employee;
  const self = mode === 'self';
  // HR editing someone with a login: the role, and for a department head the several
  // departments they look after (ticked in "Bo'limi"; saved as their scope).
  const login = !self && !headMode && mode === 'edit' ? (e?.account ?? null) : null;
  const [role, setRole] = useState<Role | ''>(login?.role ?? '');
  const isHeadRole = login !== null && role === 'dept_head';
  const [scopes, setScopes] = useState<ApiUserScope[] | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  useEffect(() => {
    if (!login) return;
    adminApi
      .scopes(login.userId)
      .then((r) => setScopes(r.scopes))
      .catch(() => setScopes([]));
  }, [login?.userId]);
  // A scope fits the ticks when it is a department in this branch (or in every branch).
  const fitsTicks = (s: ApiUserScope, branchId: number | null) =>
    s.departmentId !== null && (s.branchId === null || s.branchId === branchId);
  useEffect(() => {
    if (!scopes) return;
    const ids = scopes.filter((s) => fitsTicks(s, e?.branchId ?? null)).map((s) => s.departmentId!);
    if (e?.departmentId) ids.push(e.departmentId);
    setTicked(new Set(ids));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopes]);
  const [form, setForm] = useState({
    lastName: e?.lastName ?? '',
    firstName: e?.firstName ?? '',
    middleName: e?.middleName ?? '',
    birthDate: e?.birthDate ?? '',
    // An imported profile may have no gender yet: never fill it in silently.
    gender: e ? (e.gender ?? '') : 'male',
    phone: e?.phone ?? '',
    email: e?.email ?? '',
    address: e?.address ?? '',
    passportSeries: e?.passport?.series ?? '',
    passportNumber: e?.passport?.number ?? '',
    passportIssuedBy: e?.passport?.issuedBy ?? '',
    passportIssuedDate: e?.passport?.issuedDate ?? '',
    branchId: e?.branchId ? String(e.branchId) : '',
    departmentId: e?.departmentId ? String(e.departmentId) : '',
    positionId: e?.positionId ? String(e.positionId) : '',
    managerId: e?.managerId ? String(e.managerId) : '',
    hireDate: e?.hireDate ?? todayIso(),
    status: (e?.status === 'dismissed' ? 'active' : e?.status) ?? 'active',
    familyStatus: e?.familyStatus ?? '',
    previousExperience: e?.previousExperience ?? '',
    vacationDaysLeft: e?.vacationDaysLeft ?? 21,
    devicePersonId: e?.devicePersonId ?? '',
  });
  const [createAccount, setCreateAccount] = useState(mode === 'create');
  const [account, setAccount] = useState<AccountInput>({ username: '', password: '', role: 'employee' });
  const [roleTouched, setRoleTouched] = useState(false);
  const { saving, error, run } = useSubmit(onClose);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const visiblePositions = useMemo(
    () => positions.filter((p) => p.departmentId === null || String(p.departmentId) === form.departmentId),
    [positions, form.departmentId]
  );

  const onPositionChange = (id: string) => {
    set('positionId', id);
    if (!roleTouched) {
      const p = positions.find((x) => String(x.id) === id);
      setAccount((a) => ({ ...a, role: defaultRoleForPosition(p?.title, p?.level) }));
    }
  };

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    void run(async () => {
      if (self) {
        const mine: Partial<EmployeeInput> = {
          middleName: blank(form.middleName),
          phone: blank(form.phone),
          email: blank(form.email),
          address: blank(form.address),
          passportSeries: blank(form.passportSeries.toUpperCase()),
          passportNumber: blank(form.passportNumber),
          passportIssuedBy: blank(form.passportIssuedBy),
          passportIssuedDate: form.passportIssuedDate || null,
          familyStatus: blank(form.familyStatus),
          previousExperience: blank(form.previousExperience),
        };
        if (form.birthDate) mine.birthDate = form.birthDate;
        if (form.gender) mine.gender = form.gender as 'male' | 'female';
        if (nameEditable) {
          mine.lastName = form.lastName.trim();
          mine.firstName = form.firstName.trim();
        }
        await onSubmit(mine, null);
        return;
      }
      const input: EmployeeInput = {
        lastName: form.lastName.trim(),
        firstName: form.firstName.trim(),
        middleName: blank(form.middleName),
        birthDate: form.birthDate,
        gender: form.gender as 'male' | 'female',
        phone: blank(form.phone),
        email: blank(form.email),
        address: blank(form.address),
        passportSeries: blank(form.passportSeries.toUpperCase()),
        passportNumber: blank(form.passportNumber),
        passportIssuedBy: blank(form.passportIssuedBy),
        passportIssuedDate: form.passportIssuedDate || null,
        branchId: form.branchId ? Number(form.branchId) : null,
        departmentId: form.departmentId ? Number(form.departmentId) : null,
        positionId: form.positionId ? Number(form.positionId) : null,
        managerId: form.managerId ? Number(form.managerId) : null,
        hireDate: form.hireDate,
        status: form.status as EmployeeInput['status'],
        familyStatus: blank(form.familyStatus),
        previousExperience: blank(form.previousExperience),
        vacationDaysLeft: Number(form.vacationDaysLeft),
        devicePersonId: blank(form.devicePersonId),
      };
      // Archived employees keep their status; restoring is a separate action.
      const payload: Partial<EmployeeInput> = { ...input };
      // Imported profiles: birth date and gender stay empty until HR knows them.
      if (!payload.birthDate) delete payload.birthDate;
      if (!payload.gender) delete payload.gender;
      if (e?.status === 'dismissed') delete payload.status;
      if (login) {
        if (role && role !== login.role) await adminApi.updateUser(login.userId, { role });
        if (isHeadRole && scopes) {
          const branchId = form.branchId ? Number(form.branchId) : null;
          // Other scopes set in Settings (whole branches, other branches) stay as they are.
          const others = scopes.filter((s) => !fitsTicks(s, e?.branchId ?? null));
          const kept = [...ticked].map(
            (d) => scopes.find((s) => s.departmentId === d && fitsTicks(s, e?.branchId ?? null)) ?? { branchId, departmentId: d }
          );
          await adminApi.setScopes(
            login.userId,
            [...others, ...kept].map((s) => ({ branchId: s.branchId, departmentId: s.departmentId }))
          );
          // The main department: the one chosen before if still ticked, else the first ticked.
          if (!ticked.has(Number(payload.departmentId))) {
            payload.departmentId = departments.find((d) => ticked.has(d.id))?.id ?? null;
          }
        } else if (login.role === 'dept_head' && role !== 'dept_head') {
          await adminApi.setScopes(login.userId, []);
        }
      }
      // A department head does not see (so must not overwrite) personal data.
      if (headMode) {
        for (const k of ['phone', 'email', 'address', 'passportSeries', 'passportNumber', 'passportIssuedBy', 'passportIssuedDate', 'familyStatus', 'devicePersonId'] as const) {
          delete payload[k];
        }
      }
      await onSubmit(payload, mode === 'create' && createAccount ? { ...account, username: account.username.trim().toLowerCase() } : null);
    });
  };

  const title = mode === 'create' ? "Yangi xodim qo'shish" : self ? "Ma'lumotlarimni to'ldirish" : "Xodim ma'lumotlarini tahrirlash";
  const locked = self; // work details stay with HR
  // Employees correct their own name too (HR is told).
  const nameEditable = true;

  return (
    <ModalShell title={title} onClose={onClose} wide>
      <form onSubmit={handleSubmit} className="space-y-5">
        <ErrorBox error={error} />
        {self && (
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
            Shaxsiy ma&apos;lumotlaringizni, pasport va aloqa ma&apos;lumotlarini o&apos;zingiz to&apos;ldiring. Lavozim, bo&apos;lim
            va boshqa ish ma&apos;lumotlarini faqat HR bo&apos;limi o&apos;zgartiradi. Hujjat, diplom va sertifikatlarni
            kabinetdagi &quot;Hujjatlar&quot; va &quot;Sertifikatlar&quot; bo&apos;limlaridan qo&apos;shasiz.
          </p>
        )}

        {(
          <section className="space-y-3">
            <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Shaxsiy ma&apos;lumotlar</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Familiyasi">
                <input className={inputCls} required maxLength={60} disabled={!nameEditable} value={form.lastName} onChange={(x) => set('lastName', x.target.value)} />
              </Field>
              <Field label="Ismi">
                <input className={inputCls} required maxLength={60} disabled={!nameEditable} value={form.firstName} onChange={(x) => set('firstName', x.target.value)} />
              </Field>
              <Field label="Otasining ismi">
                <input className={inputCls} maxLength={60} value={form.middleName} onChange={(x) => set('middleName', x.target.value)} />
              </Field>
              <Field label="Tug'ilgan sana">
                <input type="date" className={inputCls} required={!e || self || Boolean(e.birthDate)} max={todayIso()} value={form.birthDate} onChange={(x) => set('birthDate', x.target.value)} />
              </Field>
              <Field label="Jinsi">
                <select className={inputCls} required={self} value={form.gender} onChange={(x) => set('gender', x.target.value as 'male' | 'female')}>
                  {form.gender === '' && <option value="">— Ko&apos;rsatilmagan —</option>}
                  <option value="male">Erkak</option>
                  <option value="female">Ayol</option>
                </select>
              </Field>
              {!headMode && (
                <Field label="Oilaviy holati">
                  <input className={inputCls} maxLength={60} value={form.familyStatus} onChange={(x) => set('familyStatus', x.target.value)} />
                </Field>
              )}
              {self && (
                <Field label="Oldingi ish tajribasi" className="sm:col-span-3">
                  <textarea rows={2} className={inputCls} maxLength={1000} value={form.previousExperience} onChange={(x) => set('previousExperience', x.target.value)} />
                </Field>
              )}
            </div>
          </section>
        )}

        {!headMode && (<>
        <section className="space-y-3">
          <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Aloqa</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Telefon raqami">
              <input className={inputCls} maxLength={32} placeholder="+998 90 123 45 67" value={form.phone} onChange={(x) => set('phone', x.target.value)} />
            </Field>
            <Field label="Elektron pochta">
              <input type="email" className={inputCls} maxLength={120} value={form.email} onChange={(x) => set('email', x.target.value)} />
            </Field>
            <Field label="Yashash manzili" className="sm:col-span-2">
              <input className={inputCls} maxLength={300} value={form.address} onChange={(x) => set('address', x.target.value)} />
            </Field>
          </div>
        </section>

        <section className="space-y-3">
          <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
            Pasport ma&apos;lumotlari <span className="normal-case font-normal text-slate-500">(faqat HR va xodimning o&apos;ziga ko&apos;rinadi)</span>
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <Field label="Seriya">
              <input className={inputCls} maxLength={4} placeholder="AA" value={form.passportSeries} onChange={(x) => set('passportSeries', x.target.value)} />
            </Field>
            <Field label="Raqam">
              <input className={inputCls} maxLength={16} value={form.passportNumber} onChange={(x) => set('passportNumber', x.target.value)} />
            </Field>
            <Field label="Berilgan sana">
              <input type="date" className={inputCls} value={form.passportIssuedDate} onChange={(x) => set('passportIssuedDate', x.target.value)} />
            </Field>
            <Field label="Kim tomonidan berilgan">
              <input className={inputCls} maxLength={200} value={form.passportIssuedBy} onChange={(x) => set('passportIssuedBy', x.target.value)} />
            </Field>
          </div>
        </section>

        </>)}

        {!locked && (
          <>
            <section className="space-y-3">
              <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Ish faoliyati</h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field label="Filiali" hint="Avval filial, keyin uning ichidagi bo'lim">
                  <select className={inputCls} value={form.branchId} onChange={(x) => set('branchId', x.target.value)}>
                    <option value="">Barcha filiallar</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </Field>
                {isHeadRole ? (
                  <Field label="Bo'limi">
                    {scopes === null ? (
                      <p className="text-sm text-slate-500 py-2">Yuklanmoqda…</p>
                    ) : (
                      <div className="max-h-44 overflow-y-auto border border-slate-300 rounded-lg bg-white p-2 space-y-0.5">
                        {departments.map((d) => (
                          <label key={d.id} className="flex items-center gap-2 px-1.5 py-1 text-sm text-slate-800 rounded hover:bg-slate-50 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={ticked.has(d.id)}
                              onChange={(x) => {
                                const next = new Set(ticked);
                                if (x.target.checked) next.add(d.id);
                                else next.delete(d.id);
                                setTicked(next);
                              }}
                            />
                            {d.name}
                          </label>
                        ))}
                      </div>
                    )}
                    {scopes && scopes.some((s) => !fitsTicks(s, e?.branchId ?? null)) && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Sozlamalardagi boshqa biriktirishlar ham saqlanadi:{' '}
                        {scopes.filter((s) => !fitsTicks(s, e?.branchId ?? null)).map(scopeLabel).join(', ')}
                      </p>
                    )}
                  </Field>
                ) : (
                  <Field label="Bo'limi" hint={login ? "Bir nechta bo'lim uchun rolini «Bo'lim boshlig'i» qiling" : undefined}>
                    <select className={inputCls} value={form.departmentId} onChange={(x) => set('departmentId', x.target.value)}>
                      <option value="">— Tanlanmagan —</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  </Field>
                )}
                {login && (
                  <Field label="Tizimdagi roli">
                    <select className={inputCls} value={role} onChange={(x) => setRole(x.target.value as Role)}>
                      {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                        <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label="Lavozimi">
                  <select className={inputCls} value={form.positionId} onChange={(x) => onPositionChange(x.target.value)}>
                    <option value="">— Tanlanmagan —</option>
                    {visiblePositions.map((p) => (
                      <option key={p.id} value={p.id}>{p.title}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Bevosita rahbari">
                  <select className={inputCls} value={form.managerId} onChange={(x) => set('managerId', x.target.value)}>
                    <option value="">Avtomatik (bo&apos;lim boshlig&apos;i yoki ta&apos;sischi)</option>
                    {managers
                      .filter((m) => m.raw.id !== e?.id)
                      .map((m) => (
                        <option key={m.id} value={m.raw.id}>{m.fullName} — {m.position}</option>
                      ))}
                  </select>
                </Field>
                <Field label="Ishga qabul qilingan sana">
                  <input type="date" className={inputCls} required value={form.hireDate} onChange={(x) => set('hireDate', x.target.value)} />
                </Field>
                <Field label="Holati">
                  <select className={inputCls} value={form.status} onChange={(x) => set('status', x.target.value as typeof form.status)}>
                    <option value="active">Faol</option>
                    <option value="on_leave">Ta&apos;tilda</option>
                    <option value="probation">Sinov muddatida</option>
                  </select>
                </Field>
                <Field label="Ta'til qoldig'i (kun)">
                  <input type="number" min={0} max={365} className={inputCls} value={form.vacationDaysLeft} onChange={(x) => set('vacationDaysLeft', Number(x.target.value))} />
                </Field>
                {!headMode && (
                  <Field label="Face ID raqami" hint="Apparatdagi xodim raqami (Person ID). Davomatni aniq bog'lash uchun.">
                    <input className={inputCls} maxLength={64} value={form.devicePersonId} onChange={(x) => set('devicePersonId', x.target.value)} />
                  </Field>
                )}
                {!headMode && mode === 'edit' && e && <FaceAliasSection employeeId={e.id} />}
                <Field label="Oldingi ish tajribasi" className="sm:col-span-2">
                  <textarea rows={2} className={inputCls} maxLength={1000} value={form.previousExperience} onChange={(x) => set('previousExperience', x.target.value)} />
                </Field>
              </div>
            </section>


          </>
        )}

        {mode === 'create' && (
          <section className="space-y-3 p-4 bg-blue-50/60 border border-blue-200 rounded-xl">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-900 cursor-pointer">
              <input type="checkbox" checked={createAccount} onChange={(x) => setCreateAccount(x.target.checked)} />
              Tizimga kirish uchun login va parol berish
            </label>
            {createAccount && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field label="Login" hint="3–32 belgi: a-z, 0-9, nuqta, _ yoki -">
                  <input
                    className={inputCls}
                    required
                    pattern="[a-zA-Z0-9._\-]{3,32}"
                    autoComplete="off"
                    placeholder="a.karimov"
                    value={account.username}
                    onChange={(x) => setAccount((a) => ({ ...a, username: x.target.value }))}
                  />
                </Field>
                <Field label="Vaqtinchalik parol" hint="Kamida 8 belgi. Birinchi kirishda xodim o'z parolini qo'yadi.">
                  <input
                    className={inputCls}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={account.password}
                    onChange={(x) => setAccount((a) => ({ ...a, password: x.target.value }))}
                  />
                </Field>
                <Field label="Tizimdagi roli">
                  <select
                    className={inputCls}
                    value={account.role}
                    onChange={(x) => {
                      setRoleTouched(true);
                      setAccount((a) => ({ ...a, role: x.target.value as Role }));
                    }}
                  >
                    {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                      <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
          </section>
        )}

        <FormActions onClose={onClose} saving={saving} label="Saqlash" />
      </form>
    </ModalShell>
  );
};

// ---- Archive (dismissal) --------------------------------------------------------

export const ArchiveEmployeeModal: React.FC<{
  employee: Employee;
  onClose: () => void;
  onSubmit: (dismissalDate: string, reason: string | null, file: File) => Promise<void>;
}> = ({ employee, onClose, onSubmit }) => {
  const [date, setDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const { saving, error, setError, run } = useSubmit(onClose);
  return (
    <ModalShell title="Xodimni arxivga o'tkazish" onClose={onClose}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!file) {
            setError("Ishdan bo'shatish buyrug'ini yuklang.");
            return;
          }
          void run(() => onSubmit(date, blank(reason), file));
        }}
        className="space-y-4"
      >
        <ErrorBox error={error} />
        <p className="text-sm text-slate-700">
          <strong>{employee.fullName}</strong> ishdan bo&apos;shagan deb belgilanadi. Uning tizimga kirish akkaunti
          darhol bloklanadi. Ma&apos;lumotlari o&apos;chirilmaydi, arxivda saqlanadi.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Ishdan bo'shagan sana">
            <input type="date" className={inputCls} required value={date} onChange={(x) => setDate(x.target.value)} />
          </Field>
          <Field label="Sababi">
            <input className={inputCls} maxLength={300} value={reason} onChange={(x) => setReason(x.target.value)} placeholder="O'z xohishiga ko'ra" />
          </Field>
          <Field label="Ishdan bo'shatish buyrug'i (skan) — majburiy" className="sm:col-span-2">
            <FormFileInput file={file} onChange={setFile} required onError={setError} />
          </Field>
        </div>
        <FormActions onClose={onClose} saving={saving} label="Arxivga o'tkazish" />
      </form>
    </ModalShell>
  );
};

// ---- Documents & certificates ---------------------------------------------------

const DOC_TITLES: Record<DocumentCategory, string> = {
  Pasport: 'Pasport (ID karta) nusxasi',
  Diplom: "Oliy ma'lumot diplomi",
  'my.mehnat': "my.mehnat.uz ma'lumotnomasi (elektron mehnat daftarchasi)",
  Sudlanmaganlik: "Sudlanmaganlik haqida ma'lumotnoma",
  Narkologiya: "Narkologik hisobda turmaganlik haqida ma'lumotnoma",
  'Ruhiy salomatlik': "Psixonevrologik dispanserdan ma'lumotnoma",
  'Yashash joyi': "Yashash joyidan ma'lumotnoma",
  Tibbiy: "Tibbiy ma'lumotnoma (086-shakl)",
  Harbiy: 'Harbiy hisob hujjati (harbiy bilet)',
  Shartnoma: 'Mehnat shartnomasi',
  'Ishga qabul arizasi': "Ishga qabul qilish to'g'risidagi ariza",
  'Ishga qabul buyrug\'i': "Ishga qabul qilish to'g'risidagi buyruq",
  "Ishdan bo'shatish buyrug'i": "Ishdan bo'shatish to'g'risidagi buyruq",
  Boshqa: '',
};

export const DocumentFormModal: React.FC<{
  employees: Employee[];
  defaultEmployeeId?: string;
  canChooseEmployee: boolean;
  isHr: boolean;
  /** Opened from the checklist: that document type is chosen already. */
  defaultCategory?: DocumentCategory;
  onClose: () => void;
  onSubmit: (payload: {
    employeeId: string;
    category: DocumentCategory;
    title: string;
    issuer: string;
    issuedDate: string;
    expiryDate: string;
    file: File | null;
  }) => Promise<void>;
}> = ({ employees, defaultEmployeeId, canChooseEmployee, isHr, defaultCategory, onClose, onSubmit }) => {
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId || employees[0]?.id || '');
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState<DocumentCategory>(defaultCategory ?? 'Diplom');
  const [title, setTitle] = useState(DOC_TITLES[defaultCategory ?? 'Diplom']);
  const [issuer, setIssuer] = useState('');
  const [issuedDate, setIssuedDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const { saving, error, setError, run } = useSubmit(onClose);

  return (
    <ModalShell title="Hujjat qo'shish" onClose={onClose}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void run(() => onSubmit({ employeeId, category, title, issuer, issuedDate, expiryDate, file }));
        }}
        className="space-y-4"
      >
        <ErrorBox error={error} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Xodim">
            <select className={inputCls} value={employeeId} onChange={(x) => setEmployeeId(x.target.value)} disabled={!canChooseEmployee}>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.department})</option>
              ))}
            </select>
          </Field>
          <Field label="Hujjat turi">
            <select
              className={inputCls}
              value={category}
              onChange={(x) => {
                const next = x.target.value as DocumentCategory;
                setCategory(next);
                setTitle(DOC_TITLES[next]);
              }}
            >
              {(Object.keys(DOC_TITLES) as DocumentCategory[]).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </Field>
          {CONFIDENTIAL_DOC_CATEGORIES.includes(category) && (
            <p className="sm:col-span-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              Maxfiy hujjat: uni faqat HR bo&apos;limi, bo&apos;lim boshlig&apos;i va xodimning o&apos;zi ko&apos;radi.
            </p>
          )}
          <Field label="Hujjat nomi" className="sm:col-span-2">
            <input className={inputCls} required minLength={2} maxLength={160} value={title} onChange={(x) => setTitle(x.target.value)} />
          </Field>
          <Field label="Beruvchi muassasa" className="sm:col-span-2">
            <input className={inputCls} maxLength={160} value={issuer} onChange={(x) => setIssuer(x.target.value)} />
          </Field>
          <Field label="Berilgan sana">
            <input type="date" className={inputCls} max={todayIso()} value={issuedDate} onChange={(x) => setIssuedDate(x.target.value)} />
          </Field>
          <Field label="Amal qilish muddati" hint="Muddatsiz bo'lsa bo'sh qoldiring">
            <input type="date" className={inputCls} min={issuedDate || undefined} value={expiryDate} onChange={(x) => setExpiryDate(x.target.value)} />
          </Field>
          <Field label={isHr ? 'Hujjat nusxasi (skan)' : 'Hujjat nusxasi (skan) — majburiy'} className="sm:col-span-2">
            <FormFileInput file={file} onChange={setFile} required={!isHr} onError={setError} />
          </Field>
        </div>
        <FormActions onClose={onClose} saving={saving} label={isHr ? 'Saqlash' : "HR bo'limiga yuborish"} />
      </form>
    </ModalShell>
  );
};

export const CertificateFormModal: React.FC<{
  employees: Employee[];
  defaultEmployeeId?: string;
  canChooseEmployee: boolean;
  isHr: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    employeeId: string;
    title: string;
    provider: string;
    issuedDate: string;
    expiryDate: string;
    scorePoints: number;
    file: File | null;
  }) => Promise<void>;
}> = ({ employees, defaultEmployeeId, canChooseEmployee, isHr, onClose, onSubmit }) => {
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId || employees[0]?.id || '');
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [provider, setProvider] = useState('');
  const [issuedDate, setIssuedDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [scorePoints, setScorePoints] = useState(5);
  const { saving, error, setError, run } = useSubmit(onClose);

  return (
    <ModalShell title="Sertifikat qo'shish" onClose={onClose}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void run(() => onSubmit({ employeeId, title, provider, issuedDate, expiryDate, scorePoints, file }));
        }}
        className="space-y-4"
      >
        <ErrorBox error={error} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Xodim" className="sm:col-span-2">
            <select className={inputCls} value={employeeId} onChange={(x) => setEmployeeId(x.target.value)} disabled={!canChooseEmployee}>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.department})</option>
              ))}
            </select>
          </Field>
          <Field label="Sertifikat nomi" className="sm:col-span-2">
            <input className={inputCls} required minLength={2} maxLength={160} placeholder="Masalan: IELTS C1 / ACCA F7" value={title} onChange={(x) => setTitle(x.target.value)} />
          </Field>
          <Field label="Bergan tashkilot" className="sm:col-span-2">
            <input className={inputCls} required minLength={2} maxLength={160} value={provider} onChange={(x) => setProvider(x.target.value)} />
          </Field>
          <Field label="Olingan sana">
            <input type="date" className={inputCls} required max={todayIso()} value={issuedDate} onChange={(x) => setIssuedDate(x.target.value)} />
          </Field>
          <Field label="Amal qilish muddati" hint="Muddatsiz bo'lsa bo'sh qoldiring">
            <input type="date" className={inputCls} min={issuedDate || undefined} value={expiryDate} onChange={(x) => setExpiryDate(x.target.value)} />
          </Field>
          {isHr && (
            <Field label="Ball (2–5)" hint="Darhol tasdiqlanadi; ball reytingga qo'shiladi va hammaga xabar boradi">
              <select className={inputCls} value={scorePoints} onChange={(x) => setScorePoints(Number(x.target.value))}>
                {[2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n} ball</option>
                ))}
              </select>
            </Field>
          )}
          <Field label={isHr ? 'Sertifikat nusxasi' : 'Sertifikat nusxasi — majburiy'} className="sm:col-span-2">
            <FormFileInput file={file} onChange={setFile} required={!isHr} onError={setError} />
          </Field>
        </div>
        <FormActions onClose={onClose} saving={saving} label={isHr ? 'Saqlash' : 'Tasdiqlashga yuborish'} />
      </form>
    </ModalShell>
  );
};

// ---- Requests (leave and other applications) ----------------------------------------

const ABSENCE_TYPES: LeaveType[] = ["Mehnat ta'tili", "O'z hisobidan ta'til", 'Kasallik varaqasi', 'Xizmat safari'];
const OTHER_TYPES: LeaveType[] = ["Ishdan bo'shash", 'Moddiy yordam', "Lavozimga o'tkazish", "Ma'lumotnoma olish", 'Boshqa ariza'];

export const LeaveRequestModal: React.FC<{
  employee: Employee;
  onClose: () => void;
  onSubmit: (payload: {
    employeeId: string;
    leaveType: LeaveType;
    startDate: string;
    endDate: string;
    subject: string;
    reason: string;
    file: File | null;
  }) => Promise<void>;
}> = ({ employee, onClose, onSubmit }) => {
  const [leaveType, setLeaveType] = useState<LeaveType>("Mehnat ta'tili");
  const [file, setFile] = useState<File | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [subject, setSubject] = useState('');
  const [reason, setReason] = useState('');
  const { saving, error, setError, run } = useSubmit(onClose);
  const absence = ABSENCE_TYPES.includes(leaveType);
  const days = absence && startDate && endDate ? daysUntil(endDate, startDate) + 1 : 0;

  return (
    <ModalShell title="Ariza yuborish" onClose={onClose}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void run(() =>
            onSubmit({
              employeeId: employee.id,
              leaveType,
              startDate: absence ? startDate : '',
              endDate: absence ? endDate : '',
              subject: leaveType === 'Boshqa ariza' ? subject : '',
              reason,
              file,
            })
          );
        }}
        className="space-y-4"
      >
        <ErrorBox error={error} />
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex flex-wrap gap-2 items-center justify-between">
          <span>Xodim: <strong className="text-slate-900">{employee.fullName}</strong></span>
          <span className="tabular-nums">Ta&apos;til qoldig&apos;i: <strong className="text-blue-700">{employee.vacationDaysLeft} kun</strong></span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Ariza turi" className="sm:col-span-2">
            <select className={inputCls} value={leaveType} onChange={(x) => setLeaveType(x.target.value as LeaveType)}>
              <optgroup label="Ta'til va safar">
                {ABSENCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </optgroup>
              <optgroup label="Boshqa arizalar">
                {OTHER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </optgroup>
            </select>
          </Field>
          {leaveType === 'Boshqa ariza' && (
            <Field label="Ariza mavzusi" className="sm:col-span-2">
              <input className={inputCls} required minLength={2} maxLength={160} value={subject} onChange={(x) => setSubject(x.target.value)} />
            </Field>
          )}
          {absence && (
            <>
              <Field label="Boshlanish sanasi">
                <input type="date" className={inputCls} required value={startDate} onChange={(x) => setStartDate(x.target.value)} />
              </Field>
              <Field label="Tugash sanasi" hint={days > 0 ? `Jami: ${days} kun` : undefined}>
                <input type="date" className={inputCls} required min={startDate || undefined} value={endDate} onChange={(x) => setEndDate(x.target.value)} />
              </Field>
            </>
          )}
          <Field label={absence ? 'Asos / izoh' : 'Ariza matni'} className="sm:col-span-2">
            <textarea rows={absence ? 3 : 6} className={inputCls} required minLength={2} maxLength={3000} value={reason} onChange={(x) => setReason(x.target.value)} />
          </Field>
          <Field
            label={leaveType === 'Kasallik varaqasi' ? 'Kasallik varaqasi nusxasi' : 'Asoslovchi hujjat (ixtiyoriy)'}
            className="sm:col-span-2"
          >
            <FormFileInput file={file} onChange={setFile} onError={setError} />
          </Field>
        </div>
        <FormActions onClose={onClose} saving={saving} label="HR bo'limiga yuborish" savingLabel="Yuborilmoqda..." />
      </form>
    </ModalShell>
  );
};

// ---- Courses & announcements --------------------------------------------------------

/** Search + checkbox list for picking one or more employees, grouped by department. */
export const EmployeeMultiPicker: React.FC<{
  employees: Employee[];
  value: string[];
  onChange: (ids: string[]) => void;
}> = ({ employees, value, onChange }) => {
  const [q, setQ] = useState('');
  const selected = useMemo(() => new Set(value), [value]);
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = employees
      .filter((e) => e.status !== "Ishdan bo'shagan")
      .filter((e) => !needle || `${e.fullName} ${e.position} ${e.department}`.toLowerCase().includes(needle));
    const by = new Map<string, Employee[]>();
    for (const e of list) {
      const k = e.department || "Bo'limsiz";
      by.set(k, [...(by.get(k) ?? []), e]);
    }
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [employees, q]);
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    onChange([...next]);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <input className={inputCls} placeholder="Xodim, lavozim yoki bo'lim bo'yicha qidirish" value={q} onChange={(x) => setQ(x.target.value)} />
        <span className="text-xs text-slate-500 whitespace-nowrap tabular-nums">Tanlangan: {value.length}</span>
      </div>
      <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
        {groups.length === 0 && <div className="p-3 text-xs text-slate-500">Xodim topilmadi.</div>}
        {groups.map(([dept, list]) => {
          const ids = list.map((e) => e.id);
          const all = ids.every((id) => selected.has(id));
          return (
            <div key={dept}>
              <label className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer">
                <input type="checkbox" checked={all} onChange={(x) => toggle(ids, x.target.checked)} />
                {dept} <span className="font-normal text-slate-400">({list.length})</span>
              </label>
              {list.map((e) => (
                <label key={e.id} className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer hover:bg-slate-50">
                  <input type="checkbox" checked={selected.has(e.id)} onChange={(x) => toggle([e.id], x.target.checked)} />
                  <span className="text-slate-900">{e.fullName}</span>
                  <span className="text-xs text-slate-500 truncate">· {e.position}</span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const CourseFormModal: React.FC<{
  employees: Employee[];
  onClose: () => void;
  onSubmit: (payload: { title: string; category: string; instructor: string; durationHours: number; deadlineDate: string; employeeIds: string[] }) => Promise<void>;
}> = ({ employees, onClose, onSubmit }) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Kasbiy rivojlanish');
  const [instructor, setInstructor] = useState('');
  const [durationHours, setDurationHours] = useState(16);
  const [deadlineDate, setDeadlineDate] = useState('');
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const { saving, error, run } = useSubmit(onClose);

  return (
    <ModalShell title="Yangi o'quv kursi" onClose={onClose}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void run(() => onSubmit({ title, category, instructor, durationHours, deadlineDate, employeeIds }));
        }}
        className="space-y-4"
      >
        <ErrorBox error={error} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Kurs nomi" className="sm:col-span-2">
            <input className={inputCls} required minLength={2} maxLength={160} value={title} onChange={(x) => setTitle(x.target.value)} />
          </Field>
          <Field label="Yo'nalish">
            <input className={inputCls} required minLength={2} maxLength={60} value={category} onChange={(x) => setCategory(x.target.value)} />
          </Field>
          <Field label="Trener / mas'ul">
            <input className={inputCls} required minLength={2} maxLength={100} value={instructor} onChange={(x) => setInstructor(x.target.value)} />
          </Field>
          <Field label="Hajmi (soat)">
            <input type="number" min={1} max={1000} className={inputCls} value={durationHours} onChange={(x) => setDurationHours(Number(x.target.value))} />
          </Field>
          <Field label="Yakunlash muddati">
            <input type="date" className={inputCls} min={todayIso()} value={deadlineDate} onChange={(x) => setDeadlineDate(x.target.value)} />
          </Field>
          <Field label="Biriktirilgan xodimlar (ixtiyoriy)" className="sm:col-span-2">
            <EmployeeMultiPicker employees={employees} value={employeeIds} onChange={setEmployeeIds} />
          </Field>
        </div>
        <FormActions onClose={onClose} saving={saving} label="Kursni qo'shish" />
      </form>
    </ModalShell>
  );
};

export const CourseAssignModal: React.FC<{
  courseTitle: string;
  employees: Employee[];
  initial: string[];
  onClose: () => void;
  onSubmit: (employeeIds: string[]) => Promise<void>;
}> = ({ courseTitle, employees, initial, onClose, onSubmit }) => {
  const [employeeIds, setEmployeeIds] = useState<string[]>(initial);
  const { saving, error, run } = useSubmit(onClose);
  return (
    <ModalShell title={`Xodim biriktirish: ${courseTitle}`} onClose={onClose}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void run(() => onSubmit(employeeIds));
        }}
        className="space-y-4"
      >
        <ErrorBox error={error} />
        <EmployeeMultiPicker employees={employees} value={employeeIds} onChange={setEmployeeIds} />
        <FormActions onClose={onClose} saving={saving} label="Saqlash" />
      </form>
    </ModalShell>
  );
};

export const AnnouncementFormModal: React.FC<{
  defaultAuthor: string;
  onClose: () => void;
  onSubmit: (payload: { title: string; summary: string; category: Announcement['category']; publishDate: string; authorName: string }) => Promise<void>;
}> = ({ defaultAuthor, onClose, onSubmit }) => {
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [category, setCategory] = useState<Announcement['category']>("HR e'loni");
  const [publishDate, setPublishDate] = useState(todayIso());
  const [authorName, setAuthorName] = useState(defaultAuthor);
  const { saving, error, run } = useSubmit(onClose);

  return (
    <ModalShell title="Yangi e'lon" onClose={onClose}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void run(() => onSubmit({ title, summary, category, publishDate, authorName }));
        }}
        className="space-y-4"
      >
        <ErrorBox error={error} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Sarlavha" className="sm:col-span-2">
            <input className={inputCls} required minLength={2} maxLength={160} value={title} onChange={(x) => setTitle(x.target.value)} />
          </Field>
          <Field label="Rukn">
            <select className={inputCls} value={category} onChange={(x) => setCategory(x.target.value as Announcement['category'])}>
              <option value="HR e'loni">HR e&apos;loni</option>
              <option value="Yangilik">Yangilik</option>
              <option value="Korporativ tadbir">Korporativ tadbir</option>
              <option value="Rag'batlantirish">Rag&apos;batlantirish</option>
            </select>
          </Field>
          <Field label="Sana">
            <input type="date" className={inputCls} required value={publishDate} onChange={(x) => setPublishDate(x.target.value)} />
          </Field>
          <Field label="Muallif" className="sm:col-span-2">
            <input className={inputCls} required minLength={2} maxLength={100} value={authorName} onChange={(x) => setAuthorName(x.target.value)} />
          </Field>
          <Field label="Matn" className="sm:col-span-2">
            <textarea rows={5} className={inputCls} required minLength={4} maxLength={2000} value={summary} onChange={(x) => setSummary(x.target.value)} />
          </Field>
        </div>
        <FormActions onClose={onClose} saving={saving} label="E'lonni chop etish" />
      </form>
    </ModalShell>
  );
};

// ---- Employee card ---------------------------------------------------------------------

export const EmployeeDetailModal: React.FC<{
  employee: Employee;
  /** Documents belonging to this employee (from workspace). */
  documents?: HrDocument[];
  canEdit: boolean;
  /** Shows the edit button (HR, or the department head for their staff). */
  canEditProfile?: boolean;
  canEvaluate: boolean;
  canChangePhoto: boolean;
  onReload: () => Promise<void>;
  onNotify: (msg: string) => void;
  onClose: () => void;
  onEdit: (emp: Employee) => void;
  onEvaluate: (emp: Employee) => void;
  /** HR moves a person who left into the archive. */
  onArchive?: (emp: Employee) => void;
  /** HR or the head adds a document in this person's name (from the checklist or the button). */
  onAddDocument?: (emp: Employee, category?: DocumentCategory) => void;
}> = ({ employee, documents = [], canEdit, canEditProfile, canEvaluate, canChangePhoto, onReload, onClose, onEdit, onEvaluate, onNotify, onAddDocument, onArchive }) => {
  const r = employee.raw;
  const dismissalOrder = r.status === 'dismissed'
    ? documents.find((d) => d.category === "Ishdan bo'shatish buyrug'i" && d.rawStatus !== 'rejected')
    : undefined;
  const rows: [string, React.ReactNode][] = [
    ['Filial', r.branchName ?? '—'],
    ["Bo'lim", r.departmentName ?? '—'],
    ['Lavozim toifasi', employee.roleCategory],
    ["Tug'ilgan sana", employee.birthDateLabel],
    ['Ishga kirgan sana', employee.hireDate],
    ['Ish staji', employee.tenureLabel],
    ['Bevosita rahbari', r.managerName ? `${r.managerName}${r.managerAuto ? ' (avtomatik)' : ''}` : '—'],
    ['Sertifikatlar', `${employee.certificatesCount} ta`],
  ];
  if (r.phone !== null || r.email !== null || r.address !== null) {
    rows.push(['Telefon', r.phone || '—'], ['Email', r.email || '—'], ['Manzil', r.address || '—'], ['Oilaviy holati', employee.familyStatus]);
  }
  if (r.passport && (r.passport.series || r.passport.number)) {
    rows.push(['Pasport', `${r.passport.series ?? ''} ${r.passport.number ?? ''}`.trim()]);
  }
  if (r.status === 'dismissed') {
    rows.push(["Ishdan bo'shagan", `${formatDateUz(r.dismissalDate)}${r.dismissalReason ? ` — ${r.dismissalReason}` : ''}`]);
  }
  if (r.account) {
    rows.push(['Login', `${r.account.username} (${ROLE_LABELS[r.account.role]}${r.account.isBlocked ? ', bloklangan' : ''})`]);
  }

  return (
    <ModalShell title="Xodim kartochkasi" onClose={onClose}>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 border-b border-slate-200">
          <EmployeeAvatar fullName={employee.fullName} gender={employee.gender} tone={employee.avatarTone} photoUrl={employee.photoUrl} size="xl" />
          <div className="space-y-1 flex-1">
            <h4 className="text-xl font-bold text-slate-900">{employee.fullName}</h4>
            <p className="text-sm text-slate-600">{employee.position} · {employee.department}</p>
            <p className="text-xs text-slate-500">Holati: {employee.status}</p>
            {canChangePhoto && r.status !== 'dismissed' && (
              <div className="pt-2">
                <PhotoControls employeeId={r.id} hasPhoto={r.hasPhoto} onChanged={onReload} onNotify={onNotify} />
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold text-blue-600 font-mono tabular-nums">
              {employee.points !== null ? employee.points : '—'} <span className="text-sm font-normal text-slate-400">ball</span>
            </div>
            <div className="text-xs text-slate-500">{employee.rank ? `${employee.rank.badge} ${employee.rank.title}` : 'Reyting'}</div>
          </div>
        </div>

        {employee.incompleteFields.length > 0 && (
          <p role="status" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
            Face ID tizimidan import qilingan. To&apos;ldirilishi kerak:{' '}
            {employee.incompleteFields.map((f) => INCOMPLETE_LABEL[f] ?? f).join(', ')}.
          </p>
        )}

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="py-1.5 border-b border-slate-100 flex justify-between gap-3">
              <dt className="text-slate-500 shrink-0">{k}:</dt>
              <dd className="font-medium text-slate-900 text-right break-words">{v}</dd>
            </div>
          ))}
        </dl>

        {r.status === 'dismissed' && (
          <div className="space-y-2">
            <h5 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Ishdan bo&apos;shatish buyrug&apos;i</h5>
            {dismissalOrder ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="min-w-0 text-sm text-slate-800 truncate">{dismissalOrder.title || "Ishdan bo'shatish buyrug'i"}</div>
                <RecordFileActions record={dismissalOrder} canUpload={false} onChanged={onReload} onNotify={onNotify} compact />
              </div>
            ) : (
              <p className="text-sm text-slate-500">Buyruq fayli topilmadi.</p>
            )}
          </div>
        )}

        {(canEdit || canEditProfile) && r.status !== 'dismissed' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h5 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Topshirilishi kerak bo&apos;lgan hujjatlar</h5>
              {onAddDocument && (
                <button
                  type="button"
                  onClick={() => onAddDocument(employee)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 cursor-pointer"
                >
                  + Hujjat qo&apos;shish
                </button>
              )}
            </div>
            <RequiredDocsChecklist
              employeeId={r.id}
              canExempt={canEdit}
              compact
              onNotify={onNotify}
              onUpload={onAddDocument ? (category) => onAddDocument(employee, category) : undefined}
            />
          </div>
        )}

        {canEdit && (
          <div className="space-y-2">
            <h5 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Mehnat shartnomasi</h5>
            <ContractSection employeeId={r.id} mode="hr" hireDate={r.hireDate} onNotify={onNotify} />
          </div>
        )}

        <div className="space-y-2">
          <h5 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Ta&apos;lim</h5>
          <EducationSection employeeId={r.id} mode={canEdit ? 'hr' : 'view'} onNotify={onNotify} />
        </div>

        <div className="space-y-2">
          <h5 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Lavozim tarixi</h5>
          <PositionHistory employeeId={r.id} />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canEvaluate && r.status !== 'dismissed' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEvaluate(employee);
                }}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Ball berish
              </button>
            )}
            {(canEditProfile ?? canEdit) && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(employee);
                }}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Tahrirlash
              </button>
            )}
            {canEdit && r.status !== 'dismissed' && onArchive && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onArchive(employee);
                }}
                className="px-4 py-2 text-sm font-semibold text-red-700 bg-red-50 rounded-lg hover:bg-red-100 cursor-pointer"
              >
                Arxivga o&apos;tkazish
              </button>
            )}
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer">
              Yopish
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

