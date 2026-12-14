/**
 * A checklist with stages inside stages, shared by the daily sheet and by tasks.
 * A tick is final: it keeps its time and cannot be taken back. An item is ticked only once
 * everything inside it is. Each item may carry a note and evidence files (photos, videos,
 * documents), both optional.
 */
import React, { useRef, useState } from 'react';
import { Edit3, MessageSquareText, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { EvidenceFile } from './EvidenceFile';
import { errorMessage } from '../lib/api';
import { ACCEPT_EVIDENCE, checkEvidence, type FileRef } from '../services/taskService';

export interface CheckItem {
  id: number;
  parentId: number | null;
  depth: number;
  text: string;
  done: boolean;
  /** Tick time as the server gives it (HH:MM or DD.MM HH:MM). */
  at: string | null;
  note: string | null;
  files: FileRef[];
}

export interface ChecklistActions {
  tick: (id: number) => Promise<unknown>;
  add: (parentId: number | null, text: string) => Promise<unknown>;
  edit: (id: number, text: string) => Promise<unknown>;
  remove: (id: number) => Promise<unknown>;
  note: (id: number, note: string) => Promise<unknown>;
  attach: (id: number, file: File) => Promise<unknown>;
  detach: (fileId: number) => Promise<unknown>;
  fileUrl: (fileId: number) => string;
}

const MAX_DEPTH = 6;

/** The note and evidence of one item: editable, or read only. */
export const Evidence: React.FC<{
  note: string | null;
  files: FileRef[];
  editable: boolean;
  fileUrl: (id: number) => string;
  onNote?: (note: string) => Promise<unknown>;
  onAttach?: (file: File) => Promise<unknown>;
  onDetach?: (fileId: number) => Promise<unknown>;
  onError?: (msg: string) => void;
}> = ({ note, files, editable, fileUrl, onNote, onAttach, onDetach, onError }) => {
  const [draft, setDraft] = useState(note ?? '');
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  if (!editable) {
    if (!note && !files.length) return null;
    return (
      <div className="space-y-1">
        {note && <p className="text-xs text-slate-600 whitespace-pre-wrap break-words">{note}</p>}
        {files.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {files.map((f) => (
              <EvidenceFile key={f.id} f={f} href={fileUrl(f.id)} />
            ))}
          </div>
        )}
      </div>
    );
  }
  const pick = async (file: File | undefined) => {
    if (!file || !onAttach) return;
    const bad = checkEvidence(file);
    if (bad) return onError?.(bad);
    setUploading(true);
    try {
      await onAttach(file);
    } catch (e) {
      onError?.(errorMessage(e));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="space-y-1.5">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft.trim() !== (note ?? '')) void onNote?.(draft.trim());
        }}
        maxLength={1000}
        rows={2}
        placeholder="Izoh (ixtiyoriy)…"
        className="w-full text-xs px-2 py-1.5 rounded-md border border-slate-200 outline-none focus:border-emerald-400 resize-y"
      />
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        {files.map((f) => (
          <EvidenceFile key={f.id} f={f} href={fileUrl(f.id)} onRemove={onDetach ? () => void onDetach(f.id) : undefined} />
        ))}
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={uploading}
          className="inline-flex items-center gap-1 rounded-md border border-dashed border-slate-300 px-1.5 py-0.5 text-xs text-slate-600 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50 cursor-pointer"
        >
          <Paperclip className="w-3.5 h-3.5" />
          {uploading ? 'Yuklanmoqda…' : 'Asos biriktirish'}
        </button>
        <input ref={input} type="file" accept={ACCEPT_EVIDENCE} className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      </div>
    </div>
  );
};

export const Checklist: React.FC<{
  items: CheckItem[];
  /** The owner may tick, add, edit, annotate. */
  editable: boolean;
  /** Notes and evidence only on ticked items (the daily sheet). */
  annotateWhenDone?: boolean;
  actions: ChecklistActions;
  onChanged: () => void;
  emptyText?: string;
  addLabel?: string;
  /** Hide the bottom «new item» field (the caller has its own). */
  noRootAdd?: boolean;
}> = ({ items, editable, annotateWhenDone = false, actions, onChanged, emptyText, addLabel = "Yangi bosqich…", noRootAdd = false }) => {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState<number | null>(null);
  const [childText, setChildText] = useState('');
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [rootText, setRootText] = useState('');

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  const openKids = (id: number) => items.some((c) => c.parentId === id && !c.done);
  const toggleOpen = (id: number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const saveEdit = () => {
    if (!editing) return;
    const t = editing.text.trim();
    const id = editing.id;
    setEditing(null);
    if (t) void run(() => actions.edit(id, t));
  };

  const addChild = (e: React.FormEvent, parentId: number) => {
    e.preventDefault();
    const t = childText.trim();
    if (!t) return;
    setChildText('');
    setAdding(null);
    void run(() => actions.add(parentId, t));
  };

  return (
    <div>
      {items.length === 0 && emptyText && <p className="px-2 py-4 text-center text-sm text-slate-500">{emptyText}</p>}
      <ul className="space-y-0.5">
        {items.map((t) => {
          const blocked = openKids(t.id);
          const canAnnotate = editable && (!annotateWhenDone || t.done);
          const hasExtra = Boolean(t.note) || t.files.length > 0;
          const shown = open.has(t.id);
          return (
            <li key={t.id} style={{ paddingLeft: `${t.depth * 18}px` }}>
              <div className={`group flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50 ${t.depth ? 'border-l border-slate-200 rounded-l-none' : ''}`}>
                <input
                  type="checkbox"
                  checked={t.done}
                  disabled={!editable || t.done || blocked || busy}
                  onChange={() => void run(() => actions.tick(t.id))}
                  title={t.done ? `${t.at ?? ''} da belgilangan` : blocked ? 'Avval ichki bosqichlarni belgilang' : "Belgi qo'yilgach, olib tashlab bo'lmaydi"}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600 cursor-pointer disabled:cursor-default"
                  aria-label={t.text}
                />
                {editing?.id === t.id ? (
                  <input
                    autoFocus
                    value={editing.text}
                    maxLength={300}
                    onChange={(e) => setEditing({ id: t.id, text: e.target.value })}
                    onBlur={saveEdit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveEdit();
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    className="flex-1 min-w-0 text-sm border-b border-emerald-400 outline-none bg-transparent"
                  />
                ) : (
                  <span className={`flex-1 min-w-0 text-sm leading-snug break-words ${t.done ? 'text-slate-500' : 'text-slate-800'}`}>{t.text}</span>
                )}
                {(hasExtra || canAnnotate) && (
                  <button
                    type="button"
                    onClick={() => toggleOpen(t.id)}
                    title="Izoh va asos"
                    aria-label="Izoh va asos"
                    className={`shrink-0 inline-flex items-center gap-0.5 p-0.5 rounded text-xs cursor-pointer ${
                      hasExtra ? 'text-sky-700' : 'text-slate-300 opacity-0 group-hover:opacity-100 focus:opacity-100'
                    } hover:text-sky-800`}
                  >
                    {t.files.length > 0 ? <Paperclip className="w-3.5 h-3.5" /> : <MessageSquareText className="w-3.5 h-3.5" />}
                    {t.files.length > 0 && <span className="tabular-nums">{t.files.length}</span>}
                  </button>
                )}
                {t.done && t.at && (
                  <span className="shrink-0 mt-0.5 text-xs font-medium tabular-nums text-emerald-700" title={`${t.at} da belgilangan`}>
                    {t.at}
                  </span>
                )}
                {editable && !t.done && editing?.id !== t.id && (
                  <span className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 shrink-0">
                    {t.depth + 1 < MAX_DEPTH && (
                      <button type="button" onClick={() => { setAdding(t.id); setChildText(''); }} title="Ichki bosqich qo'shish" aria-label="Ichki bosqich qo'shish" className="p-1 rounded text-slate-400 hover:text-emerald-700 cursor-pointer">
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button type="button" onClick={() => setEditing({ id: t.id, text: t.text })} title="Tahrirlash" aria-label="Tahrirlash" className="p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer">
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => void run(() => actions.remove(t.id))} title="O'chirish" aria-label="O'chirish" className="p-1 rounded text-slate-400 hover:text-red-600 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </span>
                )}
              </div>
              {!shown && hasExtra && (
                <div className="ml-8 mr-2 mb-1.5">
                  <Evidence note={t.note} files={t.files} editable={false} fileUrl={actions.fileUrl} />
                </div>
              )}
              {shown && (
                <div className="ml-8 mr-2 mb-1.5">
                  {!canAnnotate && editable && annotateWhenDone && !t.done && !hasExtra ? (
                    <p className="text-xs text-slate-500">Izoh va asosni vazifa belgilangach qo'shish mumkin.</p>
                  ) : (
                    <Evidence
                      note={t.note}
                      files={t.files}
                      editable={canAnnotate}
                      fileUrl={actions.fileUrl}
                      onNote={(n) => run(() => actions.note(t.id, n))}
                      onAttach={(f) => run(() => actions.attach(t.id, f))}
                      onDetach={(id) => run(() => actions.detach(id))}
                      onError={setError}
                    />
                  )}
                </div>
              )}
              {adding === t.id && (
                <form onSubmit={(e) => addChild(e, t.id)} className="ml-8 mr-2 mb-1 flex items-center gap-1.5">
                  <input
                    autoFocus
                    value={childText}
                    onChange={(e) => setChildText(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && setAdding(null)}
                    maxLength={300}
                    placeholder="Ichki bosqich…"
                    className="flex-1 min-w-0 text-sm px-2 py-1 rounded-md border border-slate-200 outline-none focus:border-emerald-400"
                  />
                  <button type="submit" disabled={!childText.trim()} aria-label="Qo'shish" className="p-1.5 rounded-md bg-emerald-600 text-white disabled:opacity-40 cursor-pointer">
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => setAdding(null)} aria-label="Bekor qilish" className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="px-2 pt-1 text-xs text-red-700">{error}</p>}
      {editable && !noRootAdd && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const t = rootText.trim();
            if (!t) return;
            setRootText('');
            void run(() => actions.add(null, t));
          }}
          className="mt-1 flex items-center gap-1.5 px-2"
        >
          <input
            value={rootText}
            onChange={(e) => setRootText(e.target.value)}
            maxLength={300}
            placeholder={addLabel}
            className="flex-1 min-w-0 text-sm px-2 py-1 rounded-md border border-slate-200 outline-none focus:border-emerald-400"
          />
          <button type="submit" disabled={busy || !rootText.trim()} aria-label="Qo'shish" className="p-1.5 rounded-md bg-emerald-600 text-white disabled:opacity-40 cursor-pointer">
            <Plus className="w-3.5 h-3.5" />
          </button>
        </form>
      )}
    </div>
  );
};

/** A task's stages as checklist items. */
export const stepItems = (steps: { id: number; parentId: number | null; depth: number; text: string; done: boolean; doneAt: string | null; note: string | null; files: FileRef[] }[]): CheckItem[] =>
  steps.map((s) => ({ id: s.id, parentId: s.parentId, depth: s.depth, text: s.text, done: s.done, at: s.doneAt, note: s.note, files: s.files }));
