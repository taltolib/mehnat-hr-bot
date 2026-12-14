import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Camera, Download, Eye, Paperclip, Trash2, Upload, X } from 'lucide-react';
import { ACCEPT_PHOTO, ACCEPT_SCANS, checkUploadFile, errorMessage } from '../lib/api';
import { employeesApi, uploadRecordFile } from '../services/hrService';
import type { RecordFile } from '../types/hr';

const PdfPages = lazy(() => import('./PdfPages'));

const linkCls =
  'inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 whitespace-nowrap cursor-pointer';
const btnCls =
  'inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap cursor-pointer disabled:opacity-60';

/** Hidden file input + button. Validates size/extension before calling onPick. */
const PickButton: React.FC<{
  label: string;
  accept: string;
  photoOnly?: boolean;
  busy: boolean;
  onPick: (file: File) => void;
  onError: (msg: string) => void;
  icon?: React.ReactNode;
}> = ({ label, accept, photoOnly, busy, onPick, onError, icon }) => {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const problem = checkUploadFile(f, photoOnly);
          if (problem) onError(problem);
          else onPick(f);
        }}
      />
      <button type="button" disabled={busy} onClick={() => ref.current?.click()} className={btnCls}>
        {icon ?? <Upload className="w-3.5 h-3.5" />}
        {busy ? 'Yuklanmoqda...' : label}
      </button>
    </>
  );
};

/**
 * Opens the scan inside the page, in a framed box. Images are shown as they are; PDFs
 * are drawn page by page with pdf.js, so they open on phones and in every browser.
 */
export const FilePreview: React.FC<{ url: string; name: string | null; onClose: () => void }> = ({ url, name, onClose }) => {
  const [state, setState] = useState<{ src: string; type: string; pdf: ArrayBuffer | null } | { error: string } | null>(null);

  useEffect(() => {
    let src: string | null = null;
    let live = true;
    fetch(`${url}&inline=1`, { credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.error ?? `Faylni ochib bo'lmadi (${res.status}).`);
        }
        const blob = await res.blob();
        const pdf = blob.type === 'application/pdf' ? await blob.arrayBuffer() : null;
        src = URL.createObjectURL(blob);
        if (live) setState({ src, type: blob.type, pdf });
      })
      .catch((e) => live && setState({ error: errorMessage(e) }));
    return () => {
      live = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [url]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const ready = state && 'src' in state ? state : null;
  // A picture opens over the whole screen, as the employee photo does.
  if (ready && ready.type.startsWith('image/')) {
    return (
      <div
        className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-slate-950/90 p-3 sm:p-6 cursor-zoom-out"
        role="dialog"
        aria-modal="true"
        aria-label={name ?? 'Hujjat'}
        onClick={onClose}
      >
        <div className="absolute top-3 right-3 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <a href={ready.src} download={name ?? undefined} className={linkCls}>
            <Download className="w-3.5 h-3.5" /> Yuklab olish
          </a>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full bg-white/10 text-white hover:bg-white/20 cursor-pointer flex items-center justify-center"
            aria-label="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <img src={ready.src} alt={name ?? 'Hujjat'} className="max-w-full max-h-[calc(100vh-5rem)] object-contain rounded-lg shadow-2xl" />
        {name && <p className="mt-3 text-sm font-medium text-white/90 truncate max-w-full">{name}</p>}
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={name ?? 'Hujjat'}>
      <button type="button" className="absolute inset-0 bg-slate-900/60 cursor-default" onClick={onClose} aria-label="Yopish" />
      <div className="relative w-full max-w-5xl h-[88vh] flex flex-col bg-white rounded-2xl shadow-xl overflow-hidden">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200">
          <Eye className="w-4 h-4 text-blue-700 shrink-0" />
          <h2 className="text-sm font-bold text-slate-900 truncate flex-1">{name ?? 'Hujjat'}</h2>
          {ready && (
            <a href={ready.src} download={name ?? undefined} className={linkCls}>
              <Download className="w-3.5 h-3.5" /> Yuklab olish
            </a>
          )}
          <button type="button" onClick={onClose} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer" aria-label="Yopish">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 min-h-0 bg-slate-100 flex items-center justify-center">
          {!state && <p className="text-sm text-slate-500">Yuklanmoqda…</p>}
          {state && 'error' in state && <p className="text-sm text-red-700 p-6 text-center">{state.error}</p>}
          {ready &&
            (ready.type.startsWith('image/') ? (
              <img src={ready.src} alt={name ?? 'Hujjat'} className="max-w-full max-h-full object-contain" />
            ) : ready.pdf ? (
              <Suspense fallback={<p className="text-sm text-slate-500">Yuklanmoqda…</p>}>
                <PdfPages data={ready.pdf} />
              </Suspense>
            ) : (
              <p className="text-sm text-slate-600 p-6 text-center">Bu turdagi faylni oynada ko&apos;rsatib bo&apos;lmaydi. «Yuklab olish» tugmasini bosing.</p>
            ))}
        </div>
      </div>
    </div>
  );
};

/**
 * The scan itself as a small picture on the card: a JPEG the server makes once from the
 * image or the first page of a PDF (~30 KB, kept by the browser). A click opens the full
 * preview. Without a file, or when no thumbnail can be made, `fallback` is shown.
 */
export const DocThumb: React.FC<{ record: RecordFile; fallback: React.ReactNode }> = ({ record, fallback }) => {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [viewing, setViewing] = useState(false);
  const url = record.fileUrl;
  if (!url || state === 'failed') return <>{fallback}</>;
  const isPdf = (record.fileName ?? '').toLowerCase().endsWith('.pdf');
  return (
    <>
      <button
        type="button"
        onClick={() => setViewing(true)}
        className="relative w-28 h-36 shrink-0 rounded-lg border border-slate-200 bg-white overflow-hidden cursor-zoom-in hover:ring-2 hover:ring-blue-400"
        aria-label={`${record.fileName ?? 'Hujjat'}: kattalashtirib ko'rish`}
        title={record.fileName ?? ''}
      >
        {state === 'loading' && <span className="absolute inset-0 animate-pulse bg-slate-200" aria-hidden="true" />}
        <img
          src={url.replace('/file?', '/thumb?')}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setState('ready')}
          onError={() => setState('failed')}
          className="w-full h-full object-cover object-top"
        />
        {isPdf && state === 'ready' && (
          <span className="absolute bottom-1 right-1 px-1 rounded bg-red-600 text-white text-[9px] font-bold">PDF</span>
        )}
      </button>
      {viewing && <FilePreview url={url} name={record.fileName} onClose={() => setViewing(false)} />}
    </>
  );
};

/**
 * View / download / upload controls for the scan attached to a document,
 * certificate or leave request. The server enforces who may upload.
 */
export const RecordFileActions: React.FC<{
  record: RecordFile;
  canUpload: boolean;
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
  compact?: boolean;
}> = ({ record, canUpload, onChanged, onNotify, compact }) => {
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      await uploadRecordFile(record.uploadUrl, file);
      await onChanged();
      onNotify(record.rawStatus === 'rejected' ? 'Fayl yuklandi va qayta tekshiruvga yuborildi.' : 'Fayl yuklandi.');
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${compact ? '' : 'justify-end'}`}>
      {record.fileUrl ? (
        <>
          <button type="button" onClick={() => setViewing(true)} className={linkCls} title={record.fileName ?? ''}>
            <Eye className="w-3.5 h-3.5" />
            Ko&apos;rish
          </button>
          {viewing && <FilePreview url={record.fileUrl} name={record.fileName} onClose={() => setViewing(false)} />}
          <a href={record.fileUrl} className={linkCls} title={record.fileName ?? ''}>
            <Download className="w-3.5 h-3.5" />
            {compact ? '' : 'Yuklab olish'}
          </a>
        </>
      ) : (
        <span className="inline-flex items-center gap-1 text-xs text-slate-400 whitespace-nowrap">
          <Paperclip className="w-3.5 h-3.5" />
          Fayl biriktirilmagan
        </span>
      )}
      {canUpload && (
        <PickButton
          label={record.fileUrl ? 'Almashtirish' : 'Fayl yuklash'}
          accept={ACCEPT_SCANS}
          busy={busy}
          onPick={upload}
          onError={onNotify}
        />
      )}
    </div>
  );
};

/** Upload / remove a profile photo (own photo, or any photo for HR). */
export const PhotoControls: React.FC<{
  employeeId: number;
  hasPhoto: boolean;
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}> = ({ employeeId, hasPhoto, onChanged, onNotify }) => {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      await onChanged();
      onNotify(msg);
    } catch (err) {
      onNotify(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <PickButton
        label={hasPhoto ? 'Rasmni almashtirish' : 'Rasm yuklash'}
        accept={ACCEPT_PHOTO}
        photoOnly
        busy={busy}
        icon={<Camera className="w-3.5 h-3.5" />}
        onPick={(f) => run(() => employeesApi.uploadPhoto(employeeId, f), 'Fotosurat yangilandi.')}
        onError={onNotify}
      />
      {hasPhoto && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => employeesApi.deletePhoto(employeeId), "Fotosurat o'chirildi.")}
          className={btnCls}
          title="Rasmni o'chirish"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};

/** File input for forms (document / certificate / leave). */
export const FormFileInput: React.FC<{
  file: File | null;
  onChange: (f: File | null) => void;
  required?: boolean;
  onError: (msg: string) => void;
}> = ({ file, onChange, required, onError }) => (
  <div className="space-y-1">
    <input
      type="file"
      accept={ACCEPT_SCANS}
      required={required}
      onChange={(e) => {
        const f = e.target.files?.[0] ?? null;
        if (f) {
          const problem = checkUploadFile(f);
          if (problem) {
            e.target.value = '';
            onError(problem);
            onChange(null);
            return;
          }
        }
        onChange(f);
      }}
      className="block w-full text-sm text-slate-700 file:mr-3 file:px-3 file:py-2 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 cursor-pointer"
    />
    <p className="text-[11px] text-slate-500">
      PDF, JPG yoki PNG, 10 MB gacha{file ? ` · tanlandi: ${file.name}` : ''}
    </p>
  </div>
);
