import React, { useEffect, useRef, useState } from 'react';

/**
 * pdf.js and its worker, loaded on first use. The legacy build: the modern one needs a
 * recent browser (Promise.withResolvers etc.) and fails on Chrome 109 (Windows 7/8) and
 * older phones.
 */
async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

/**
 * Draws every page of a PDF onto canvases with pdf.js, so a scan opens the same way
 * in every browser (phones and browsers without a built-in PDF viewer included).
 * pdf.js is loaded only when a PDF is opened.
 */
const PdfPages: React.FC<{ data: ArrayBuffer }> = ({ data }) => {
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pages, setPages] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    (async () => {
      const pdfjs = await loadPdfjs();
      // A copy: pdf.js takes ownership of the buffer it is given.
      const task = pdfjs.getDocument({ data: data.slice(0), isEvalSupported: false });
      destroy = () => void task.destroy();
      const doc = await task.promise;
      if (cancelled) return;
      setPages(doc.numPages);
      const host = box.current;
      if (!host) return;
      host.replaceChildren();
      const width = Math.min(host.clientWidth - 16, 1000);
      const ratio = window.devicePixelRatio || 1;
      for (let n = 1; n <= doc.numPages && !cancelled; n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (width / base.width) * ratio });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = `${viewport.width / ratio}px`;
        canvas.style.height = `${viewport.height / ratio}px`;
        canvas.className = 'bg-white shadow-sm rounded mx-auto block';
        canvas.setAttribute('aria-label', `${n}-sahifa`);
        host.appendChild(canvas);
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
      }
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [data]);

  // pdf.js could not draw it: the browser's own PDF viewer is the fallback.
  if (error) return <BuiltInViewer data={data} error={error} />;
  return (
    <div className="w-full h-full overflow-auto p-2">
      {pages === null && <p className="text-sm text-slate-500 text-center py-10">Yuklanmoqda…</p>}
      <div ref={box} className="space-y-3" data-pages={pages ?? undefined} />
    </div>
  );
};

const BuiltInViewer: React.FC<{ data: ArrayBuffer; error: string }> = ({ data, error }) => {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [data]);
  if (!src) return null;
  return (
    <object data={src} type="application/pdf" className="w-full h-full" aria-label="PDF">
      <p className="text-sm text-red-700 p-6 text-center">
        PDF faylni oynada ochib bo&apos;lmadi ({error}). «Yuklab olish» tugmasini bosing.
      </p>
    </object>
  );
};

export default PdfPages;
