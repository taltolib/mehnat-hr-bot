/**
 * An evidence file as a small preview: a picture or a video frame, or a chip for documents.
 * A click opens it large: pictures and videos over the whole screen, documents in the viewer.
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileText, Film, Image as ImageIcon, Play, X } from 'lucide-react';
import type { FileRef } from '../services/taskService';
import { FilePreview } from './FileControls';

const isImage = (f: FileRef) => f.mime.startsWith('image/');
const isVideo = (f: FileRef) => f.mime.startsWith('video/');

const Lightbox: React.FC<{ f: FileRef; href: string; onClose: () => void }> = ({ f, href, onClose }) => {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-slate-950/90 p-3 sm:p-6 cursor-zoom-out"
      role="dialog"
      aria-modal="true"
      aria-label={f.name}
      onClick={onClose}
    >
      <div className="absolute top-3 right-3 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <a href={`${href}?download=1`} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 text-white text-xs font-semibold hover:bg-white/20">
          <Download className="w-3.5 h-3.5" /> Yuklab olish
        </a>
        <button type="button" onClick={onClose} aria-label="Yopish" className="w-10 h-10 rounded-full bg-white/10 text-white hover:bg-white/20 cursor-pointer flex items-center justify-center">
          <X className="w-5 h-5" />
        </button>
      </div>
      {isVideo(f) ? (
        <video src={href} controls autoPlay playsInline onClick={(e) => e.stopPropagation()} className="max-w-full max-h-[calc(100vh-6rem)] rounded-lg shadow-2xl bg-black cursor-default" />
      ) : (
        <img src={href} alt={f.name} className="max-w-full max-h-[calc(100vh-5rem)] object-contain rounded-lg shadow-2xl" />
      )}
      <p className="mt-3 text-sm font-medium text-white/90 truncate max-w-full">{f.name}</p>
    </div>
  );
};

export const EvidenceFile: React.FC<{ f: FileRef; href: string; onRemove?: () => void }> = ({ f, href, onRemove }) => {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  // Opened over the page (or the sheet's own window), outside any card that clips or moves.
  const anchor = useRef<HTMLSpanElement>(null);
  const media = (isImage(f) || isVideo(f)) && !broken;
  const remove = onRemove && (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onRemove();
      }}
      aria-label="Faylni olib tashlash"
      title="Olib tashlash"
      className={
        media
          ? 'absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-red-600 shadow flex items-center justify-center cursor-pointer'
          : 'p-0.5 rounded text-slate-400 hover:text-red-600 cursor-pointer'
      }
    >
      <X className="w-3 h-3" />
    </button>
  );

  const viewer = open
    ? createPortal(
        media ? <Lightbox f={f} href={href} onClose={() => setOpen(false)} /> : <FilePreview url={href} name={f.name} onClose={() => setOpen(false)} />,
        anchor.current?.ownerDocument.body ?? document.body
      )
    : null;

  if (media) {
    return (
      <span ref={anchor} className="relative inline-block">
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={f.name}
          aria-label={`${f.name} — kattalashtirish`}
          className="relative block w-16 h-16 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 cursor-zoom-in hover:ring-2 hover:ring-emerald-400"
        >
          {isVideo(f) ? (
            <>
              <video src={`${href}#t=0.1`} preload="metadata" muted playsInline onError={() => setBroken(true)} className="w-full h-full object-cover pointer-events-none" />
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center">
                  <Play className="w-3.5 h-3.5 translate-x-px" fill="currentColor" />
                </span>
              </span>
            </>
          ) : (
            <img src={`${href}?thumb=1`} alt={f.name} loading="lazy" onError={() => setBroken(true)} className="w-full h-full object-cover" />
          )}
        </button>
        {remove}
        {viewer}
      </span>
    );
  }
  const Icon = isImage(f) ? ImageIcon : isVideo(f) ? Film : FileText;
  return (
    <span ref={anchor} className="inline-flex items-center gap-1 max-w-full rounded-md bg-slate-100 pl-1.5 pr-1 py-0.5 text-xs text-slate-700">
      <Icon className="w-3.5 h-3.5 shrink-0 text-slate-500" />
      <button type="button" onClick={() => setOpen(true)} className="truncate hover:underline max-w-[11rem] cursor-pointer" title={f.name}>
        {f.name}
      </button>
      {remove}
      {viewer}
    </span>
  );
};
