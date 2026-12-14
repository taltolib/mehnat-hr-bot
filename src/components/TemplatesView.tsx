import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Eye, FileStack, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import { api, errorMessage, MAX_UPLOAD_MB, uploadForm } from '../lib/api';
import { FilePreview } from './FileControls';

interface ApiTemplate {
  id: number;
  title: string;
  description: string | null;
  departmentId: number | null;
  departmentName: string | null;
  fileId: number;
  fileName: string;
  fileType: string;
  fileSize: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  canManage: boolean;
}

interface Targets {
  canPublish: boolean;
  all: boolean;
  departments: { id: number; name: string }[];
}

export const ACCEPT_TEMPLATES = '.pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx';
const OK_NAME = /\.(pdf|jpe?g|png|docx?|xlsx?)$/i;

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';
const linkCls =
  'inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 whitespace-nowrap cursor-pointer';

const fileUrl = (t: ApiTemplate) => `/api/templates/${t.id}/file?f=${t.fileId}`;
const canPreview = (t: ApiTemplate) => t.fileType === 'application/pdf' || t.fileType.startsWith('image/');

function kindBadge(t: ApiTemplate): [string, string] {
  if (t.fileType === 'application/pdf') return ['PDF', 'bg-red-600'];
  if (t.fileType.startsWith('image/')) return ['Rasm', 'bg-slate-600'];
  if (t.fileType.includes('word')) return ['Word', 'bg-blue-600'];
  return ['Excel', 'bg-emerald-600'];
}

const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const date = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

function checkFile(f: File): string | null {
  if (f.size > MAX_UPLOAD_MB * 1024 * 1024) return `Fayl hajmi ${MAX_UPLOAD_MB} MB dan oshmasligi kerak.`;
  if (!OK_NAME.test(f.name)) return 'Faqat PDF, JPG, PNG, Word yoki Excel fayl.';
  return null;
}

type Form = { title: string; description: string; departmentId: string; file: File | null };

/**
 * Templates: rules, regulations, blank forms. Everyone views and downloads the general
 * ones and those of their department; HR (any) and department heads (their departments)
 * upload them with a name of their own.
 */
export const TemplatesView: React.FC<{ onNotify: (msg: string) => void }> = ({ onNotify }) => {
  const [items, setItems] = useState<ApiTemplate[] | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [q, setQ] = useState('');
  /** null: closed; 0: new; otherwise the template being edited. */
  const [editing, setEditing] = useState<number | null>(null);
  const [form, setForm] = useState<Form>({ title: '', description: '', departmentId: '', file: null });
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<ApiTemplate | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api.get<ApiTemplate[]>('/api/templates'));
    } catch (err) {
      onNotify(errorMessage(err));
      setItems([]);
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
    api.get<Targets>('/api/templates/targets').then(setTargets).catch(() => setTargets(null));
  }, [load]);

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const shown = (items ?? []).filter(
      (t) => !needle || t.title.toLowerCase().includes(needle) || (t.description ?? '').toLowerCase().includes(needle)
    );
    const map = new Map<string, ApiTemplate[]>();
    for (const t of shown) {
      const k = t.departmentName ?? 'Hamma uchun';
      map.set(k, [...(map.get(k) ?? []), t]);
    }
    return [...map.entries()];
  }, [items, q]);

  const openNew = () => {
    setForm({ title: '', description: '', departmentId: targets?.all ? '' : String(targets?.departments[0]?.id ?? ''), file: null });
    setEditing(0);
  };

  const openEdit = (t: ApiTemplate) => {
    setForm({ title: t.title, description: t.description ?? '', departmentId: t.departmentId ? String(t.departmentId) : '', file: null });
    setEditing(t.id);
  };

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (editing === 0 && !form.file) {
      onNotify('Faylni tanlang.');
      return;
    }
    setSaving(true);
    try {
      const fields = { title: form.title, description: form.description, departmentId: form.departmentId };
      if (editing === 0) {
        await uploadForm('/api/templates', fields, form.file!);
      } else {
        await api.patch(`/api/templates/${editing}`, { ...fields, departmentId: form.departmentId ? Number(form.departmentId) : null });
        if (form.file) await uploadForm(`/api/templates/${editing}/file`, {}, form.file);
      }
      setEditing(null);
      await load();
      onNotify(editing === 0 ? 'Shablon joylandi.' : 'Saqlandi.');
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (t: ApiTemplate) => {
    if (!window.confirm(`«${t.title}» shablonini o'chirasizmi?`)) return;
    try {
      await api.del(`/api/templates/${t.id}`);
      await load();
      onNotify("O'chirildi.");
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Shablonlar</h1>
          <p className="text-sm text-slate-600">Oltin qoidalar, reglamentlar, ariza va hujjat namunalari: ko&apos;ring yoki yuklab oling</p>
        </div>
        {targets?.canPublish && editing === null && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Shablon qo&apos;shish
          </button>
        )}
      </div>

      {editing !== null && (
        <form onSubmit={(ev) => void save(ev)} className="bg-white border border-blue-200 rounded-2xl p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900">{editing === 0 ? 'Yangi shablon' : 'Shablonni tahrirlash'}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="sm:col-span-2 space-y-1">
              <span className="block text-xs font-medium text-slate-700">Nomi</span>
              <input
                className={inputCls}
                required
                minLength={2}
                maxLength={160}
                placeholder="Masalan: Oltin qoida, Ichki mehnat tartibi reglamenti"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Kim uchun</span>
              <select className={inputCls} value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
                {targets?.all && <option value="">Hamma xodimlar uchun</option>}
                {targets?.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} bo&apos;limi</option>
                ))}
              </select>
            </label>
            <div className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">{editing === 0 ? 'Fayl' : 'Yangi fayl (ixtiyoriy)'}</span>
              <input
                ref={fileRef}
                type="file"
                accept={ACCEPT_TEMPLATES}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  if (!f) return;
                  const problem = checkFile(f);
                  if (problem) onNotify(problem);
                  else setForm((x) => ({ ...x, file: f, title: x.title || f.name.replace(/\.[^.]+$/, '') }));
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="w-full inline-flex items-center gap-2 px-3 py-2 text-sm text-slate-700 bg-white border border-dashed border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span className="truncate">{form.file ? form.file.name : 'PDF, Word, Excel yoki rasm tanlang'}</span>
              </button>
            </div>
            <label className="sm:col-span-2 space-y-1">
              <span className="block text-xs font-medium text-slate-700">Qisqacha izoh (ixtiyoriy)</span>
              <textarea rows={2} maxLength={500} className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </label>
          </div>
          <p className="text-xs text-slate-500">
            PDF va rasmlarni xodimlar sahifaning o&apos;zida ko&apos;radi; Word va Excel fayllari yuklab olinadi. Hajmi {MAX_UPLOAD_MB} MB gacha.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer">
              Bekor qilish
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60">
              {saving ? 'Saqlanmoqda...' : 'Saqlash'}
            </button>
          </div>
        </form>
      )}

      {items !== null && items.length > 0 && (
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input className={`${inputCls} pl-9`} placeholder="Shablon nomi bo'yicha qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}

      {items === null && <p className="text-sm text-slate-500">Yuklanmoqda...</p>}
      {items?.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-2">
          <FileStack className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm text-slate-600">Hozircha shablonlar yo&apos;q.</p>
        </div>
      )}
      {items !== null && items.length > 0 && groups.length === 0 && <p className="text-sm text-slate-500">Hech narsa topilmadi.</p>}

      {groups.map(([group, list]) => (
        <section key={group} className="space-y-3">
          <h2 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
            {group} <span className="text-slate-400 font-normal">· {list.length}</span>
          </h2>
          <ul className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
            {list.map((t) => {
              const [badge, badgeCls] = kindBadge(t);
              return (
                <li key={t.id} className="p-4 flex flex-wrap items-center gap-3">
                  <span className={`shrink-0 w-12 text-center py-1 rounded-md text-[10px] font-bold text-white ${badgeCls}`}>{badge}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-slate-900 break-words">{t.title}</div>
                    {t.description && <div className="text-xs text-slate-600 break-words">{t.description}</div>}
                    <div className="text-xs text-slate-400 tabular-nums">
                      {size(t.fileSize)} · {date(t.updatedAt)}
                      {t.createdBy ? ` · ${t.createdBy}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {canPreview(t) && (
                      <button type="button" onClick={() => setViewing(t)} className={linkCls}>
                        <Eye className="w-3.5 h-3.5" /> Ko&apos;rish
                      </button>
                    )}
                    <a href={fileUrl(t)} className={linkCls}>
                      <Download className="w-3.5 h-3.5" /> Yuklab olish
                    </a>
                    {t.canManage && (
                      <>
                        <button type="button" title="Tahrirlash" onClick={() => openEdit(t)} className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 cursor-pointer">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button type="button" title="O'chirish" onClick={() => void remove(t)} className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {viewing && <FilePreview url={fileUrl(viewing)} name={viewing.fileName} onClose={() => setViewing(null)} />}
    </div>
  );
};
