import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { BadgeCheck, Check, ChevronDown, ChevronUp, ClipboardList, Clock, GripHorizontal, Minus, PictureInPicture2, Pin, Plus, Send, ShieldAlert, X } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { Checklist, Evidence, type ChecklistActions } from './Checklist';
import { taskApi, when } from '../services/taskService';
import { TaskBlock } from './TaskBlock';
import { dailyApi, type DailyReports, type DailySheet } from '../services/dailyService';
import { EmployeeAvatar } from './VisualAssets';

/**
 * Kunlik blanka: the employee's own list of daily tasks with ticks, sent to HR at 16:00.
 *
 * The card sits in its place on the home page (where DailyBlankSlot is). When that place is
 * out of view (the page is scrolled, or another section is open) it floats in the bottom-right
 * corner over the page; it can be dragged by its header. «–» shrinks it to a small tab; «×»
 * stops it floating, so it is only seen in its place again (the pin there turns floating
 * back on).
 *
 * In Chrome and Edge it can also open in its own small always-on-top window (Document
 * Picture-in-Picture, as Google Meet does), which stays over other tabs and programs and can
 * be moved and resized anywhere on the screen.
 */

// ---- where the card's place on the page is (set by DailyBlankSlot) ----

let slotEl: HTMLElement | null = null;
const slotListeners = new Set<() => void>();
function setSlot(el: HTMLElement | null) {
  slotEl = el;
  slotListeners.forEach((l) => l());
}
function useSlot() {
  return useSyncExternalStore(
    (l) => {
      slotListeners.add(l);
      return () => slotListeners.delete(l);
    },
    () => slotEl
  );
}

/** The card's place on the home page; it fills the box it is put in. */
export const DailyBlankSlot: React.FC = () => {
  const ref = useCallback((el: HTMLDivElement | null) => setSlot(el), []);
  return <div ref={ref} className="h-full min-h-[22rem] lg:min-h-0" />;
};

function useInView(el: HTMLElement | null): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!el) {
      setVisible(false);
      return;
    }
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting && e.intersectionRatio > 0.35), {
      threshold: [0, 0.35, 0.6, 1],
    });
    io.observe(el);
    return () => io.disconnect();
  }, [el]);
  return visible;
}

const PREFS_KEY = 'mehnat-daily-blank';
/** Set for this browser tab when the person closes the separate window themselves. */
const WINDOW_CLOSED_KEY = 'mehnat-daily-window-closed';
interface Prefs {
  floatOff: boolean;
  minimized: boolean;
  /** Top-left corner of the floating card after it was dragged; null = the default corner. */
  pos: { x: number; y: number } | null;
}
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    const pos = p.pos && Number.isFinite(p.pos.x) && Number.isFinite(p.pos.y) ? p.pos : null;
    return { floatOff: Boolean(p.floatOff), minimized: Boolean(p.minimized), pos };
  } catch {
    return { floatOff: false, minimized: false, pos: null };
  }
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

/** Chrome / Edge: a small always-on-top window that can hold any page content. */
interface DocumentPip {
  window: Window | null;
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
}
const documentPip = (): DocumentPip | null =>
  (window as unknown as { documentPictureInPicture?: DocumentPip }).documentPictureInPicture ?? null;

function leftLabel(seconds: number): string {
  const m = Math.ceil(seconds / 60);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return h ? `${h} soat ${mm} daqiqa qoldi` : `${mm} daqiqa qoldi`;
}

type Sheet = Extract<DailySheet, { eligible: true }>;

// ---- the card ----

const dailyActions: ChecklistActions = {
  tick: (id) => dailyApi.check(id),
  add: (parentId, text) => dailyApi.add(text, parentId),
  edit: (id, text) => dailyApi.edit(id, text),
  remove: (id) => dailyApi.remove(id),
  note: (id, note) => dailyApi.note(id, note),
  attach: (id, file) => dailyApi.attach(id, file),
  detach: (fileId) => dailyApi.detach(fileId),
  fileUrl: dailyApi.fileUrl,
};

const BlankCard: React.FC<{
  sheet: Sheet;
  secondsLeft: number;
  mode: 'docked' | 'floating' | 'window';
  floatOff: boolean;
  onChanged: (next: Sheet) => void;
  onReload: () => void;
  onMinimize?: () => void;
  onClose?: () => void;
  onFloatOn?: () => void;
  /** Opens the card in its own always-on-top window (when the browser can). */
  onOpenWindow?: () => void;
  /** Pointer down on the header of the floating card: starts dragging it. */
  onDragStart?: (e: React.PointerEvent) => void;
}> = ({ sheet, secondsLeft, mode, floatOff, onChanged, onReload, onMinimize, onClose, onFloatOn, onOpenWindow, onDragStart }) => {
  const floating = mode === 'floating';
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = sheet.locked || secondsLeft <= 0;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      onReload();
    }
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    void run(() => dailyApi.add(t));
  };

  // Saturday: optional; after 16:00 a sheet with nothing ticked was not sent.
  const skipped = sheet.optional && locked && !sheet.sent;
  const status = sheet.weekend
    ? 'Bugun dam olish kuni — blanka yuritilmaydi.'
    : skipped
      ? 'Shanba — blanka ixtiyoriy edi, yuborilmadi.'
      : sheet.sent || locked
        ? `Soat ${sheet.deadline} da HRga yuborildi.`
        : sheet.optional
          ? `Shanba — blanka ixtiyoriy · belgilasangiz, soat ${sheet.deadline} da HRga boradi · ${leftLabel(secondsLeft)}`
          : `Har kuni soat ${sheet.deadline} da HRga yuboriladi · ${leftLabel(secondsLeft)}`;

  return (
    <section
      className={`h-full flex flex-col bg-white ${
        mode === 'window' ? '' : `border rounded-2xl ${floating ? 'border-emerald-200 shadow-2xl shadow-slate-900/15' : 'border-slate-200'}`
      }`}
      aria-label="Kunlik blanka"
    >
      <header
        onPointerDown={floating ? onDragStart : undefined}
        className={`flex items-center justify-between gap-2 px-5 pt-4 ${floating ? 'cursor-move select-none touch-none' : ''}`}
        title={floating ? 'Surish uchun ushlab torting' : undefined}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <ClipboardList className="w-5 h-5 text-emerald-600 shrink-0" />
          <h2 className="text-base font-bold text-slate-900 truncate">Kunlik blanka</h2>
          {floating && <GripHorizontal className="w-4 h-4 text-slate-300 shrink-0" />}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onOpenWindow && mode !== 'window' && (
            <button type="button" onClick={onOpenWindow} title="Alohida oynada ochish (boshqa dasturlar ustida turadi)" aria-label="Alohida oynada ochish" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-emerald-700 cursor-pointer">
              <PictureInPicture2 className="w-4 h-4" />
            </button>
          )}
          {floating ? (
            <>
              <button type="button" onClick={onMinimize} title="Kichiklashtirish" aria-label="Kichiklashtirish" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer">
                <Minus className="w-4 h-4" />
              </button>
              <button type="button" onClick={onClose} title="Suzib turmasin" aria-label="Suzib turmasin" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </>
          ) : mode === 'docked' && floatOff ? (
            <button type="button" onClick={onFloatOn} title="Sahifa tushirilganda suzib tursin" aria-label="Suzib tursin" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-emerald-700 cursor-pointer">
              <Pin className="w-4 h-4" />
            </button>
          ) : null}
        </div>
      </header>

      <p className={`px-5 pt-1 text-xs flex items-center gap-1.5 ${locked && !sheet.weekend && !skipped ? 'text-emerald-700' : 'text-slate-500'}`}>
        {locked && !sheet.weekend && !skipped ? <Send className="w-3.5 h-3.5 shrink-0" /> : <Clock className="w-3.5 h-3.5 shrink-0" />}
        {status}
      </p>

      <div className="px-5 pt-3">
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-slate-600">
            Bajarildi: <b className="text-slate-900 tabular-nums">{sheet.done} / {sheet.total}</b>
          </span>
          <span className="text-lg font-bold text-emerald-700 tabular-nums">{sheet.percent}%</span>
        </div>
        <div className="mt-1.5 h-2 rounded-full bg-slate-100 overflow-hidden">
          <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-500" style={{ width: `${sheet.percent}%` }} />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3">
        <Checklist
          items={sheet.tasks.map((d) => ({ ...d, at: d.checkedAt }))}
          editable={!locked}
          annotateWhenDone
          noRootAdd
          actions={dailyActions}
          onChanged={onReload}
          emptyText={sheet.weekend ? "Vazifalar yo'q." : sheet.workTasks.length ? undefined : 'Kunlik vazifalaringizni yozing — ular har kuni shu yerda turadi.'}
        />
        {sheet.workTasks.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-2 px-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Berilgan vazifalar</p>
            {sheet.workTasks.map((w) => (
              <TaskBlock key={w.id} task={w} doer onChanged={onReload} compact />
            ))}
          </div>
        )}
      </div>

      {error && <p className="px-5 pb-1 text-xs text-red-700">{error}</p>}
      {!locked && (
        <form onSubmit={add} className="px-4 pb-1 pt-1 flex items-center gap-2 border-t border-slate-100">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={300}
            placeholder="Yangi vazifa…"
            className="flex-1 min-w-0 mt-3 text-sm px-3 py-2 rounded-lg border border-slate-200 outline-none focus:border-emerald-400"
          />
          <button type="submit" disabled={busy || !text.trim()} title="Qo'shish" aria-label="Qo'shish" className="mt-3 p-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer">
            <Plus className="w-4 h-4" />
          </button>
        </form>
      )}
      {!sheet.weekend && !skipped && (
        <p
          className={`px-5 pt-2 pb-3 text-xs flex items-center gap-1.5 ${
            sheet.approved ? 'text-emerald-700' : 'text-amber-600'
          }`}
          title={sheet.approved ? `${sheet.approvedBy ?? ''} ${sheet.approvedAt ?? ''}`.trim() : 'HR yoki bo\'lim boshlig\'i hali tasdiqlamagan'}
        >
          {sheet.approved ? <BadgeCheck className="w-3.5 h-3.5 shrink-0" /> : <ShieldAlert className="w-3.5 h-3.5 shrink-0" />}
          {sheet.approved ? 'Tasdiqlandi' : 'Tasdiqlanmagan'}
        </p>
      )}
    </section>
  );
};

// ---- the host: loads the sheet and puts the card in its place or afloat ----

export const DailyBlankHost: React.FC = () => {
  const [sheet, setSheet] = useState<DailySheet | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const loadedAt = useRef(Date.now());
  const slot = useSlot();
  const inView = useInView(slot);

  const reload = useCallback(() => {
    dailyApi
      .me()
      .then((s) => {
        loadedAt.current = Date.now();
        setSheet(s);
        if (s.eligible) setSecondsLeft(s.secondsLeft);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    reload();
    const onFocus = () => reload();
    window.addEventListener('focus', onFocus);
    const poll = setInterval(reload, 5 * 60_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(poll);
    };
  }, [reload]);

  // Countdown to 16:00; at zero the sheet is read again (now sent and locked).
  useEffect(() => {
    if (!sheet?.eligible || sheet.locked) return;
    const start = sheet.secondsLeft;
    const t = setInterval(() => {
      const left = Math.max(0, start - Math.floor((Date.now() - loadedAt.current) / 1000));
      setSecondsLeft(left);
      if (left === 0) {
        clearInterval(t);
        setTimeout(reload, 90_000); // the server sends within a minute of 16:00
      }
    }, 15_000);
    return () => clearInterval(t);
  }, [sheet, reload]);

  const save = (p: Prefs) => {
    setPrefs(p);
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  };

  // ---- its own always-on-top window ----
  const [pip, setPip] = useState<{ win: Window; root: HTMLElement } | null>(null);
  const pageLeaving = useRef(false);
  const opening = useRef(false);
  const canWindow = typeof window !== 'undefined' && documentPip() !== null;

  const openWindow = useCallback(async () => {
    const dp = documentPip();
    if (!dp) return;
    if (dp.window) {
      dp.window.focus();
      return;
    }
    if (opening.current) return;
    opening.current = true;
    try {
      const win = await dp.requestWindow({ width: 380, height: 540 });
      // The window starts empty: give it the page's styles.
      for (const node of Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))) {
        if (node instanceof HTMLLinkElement) {
          const link = win.document.createElement('link');
          link.rel = 'stylesheet';
          link.href = node.href;
          win.document.head.appendChild(link);
        } else {
          win.document.head.appendChild(node.cloneNode(true));
        }
      }
      win.document.title = 'Kunlik blanka';
      win.document.documentElement.style.height = '100%';
      Object.assign(win.document.body.style, { margin: '0', height: '100%', background: '#ffffff' });
      const root = win.document.createElement('div');
      root.style.height = '100%';
      win.document.body.appendChild(root);
      win.addEventListener('pagehide', () => {
        // Closed by the person (not because this page is reloading): do not reopen it by itself.
        if (!pageLeaving.current) sessionStorage.setItem(WINDOW_CLOSED_KEY, '1');
        setPip(null);
      });
      setPip({ win, root });
    } catch {
      // The browser refused (no click, or the feature is off): the card stays on the page.
    }
    opening.current = false;
  }, []);

  // Where the browser allows it, switching to another tab or program opens the window by itself.
  useEffect(() => {
    if (!canWindow || !('mediaSession' in navigator)) return;
    const action = 'enterpictureinpicture' as MediaSessionAction;
    try {
      navigator.mediaSession.setActionHandler(action, () => void openWindow());
    } catch {
      return;
    }
    return () => {
      try {
        navigator.mediaSession.setActionHandler(action, null);
      } catch {
        /* not supported */
      }
    };
  }, [canWindow, openWindow]);

  useEffect(() => () => pip?.win.close(), [pip]);

  useEffect(() => {
    const leaving = () => {
      pageLeaving.current = true;
    };
    window.addEventListener('pagehide', leaving);
    return () => window.removeEventListener('pagehide', leaving);
  }, []);

  // Like Google Meet: the window opens by itself, so it is there when the person moves to
  // another tab or program. A browser lets a page open it only on a click or a key press,
  // so it opens on the first one in the portal. Once closed by hand, it stays closed until
  // the portal is opened again.
  const wantsWindow = canWindow && !pip && Boolean(sheet?.eligible && !sheet.locked);
  useEffect(() => {
    if (!wantsWindow || sessionStorage.getItem(WINDOW_CLOSED_KEY)) return;
    const open = () => void openWindow();
    window.addEventListener('click', open, { capture: true, once: true });
    window.addEventListener('keydown', open, { capture: true, once: true });
    return () => {
      window.removeEventListener('click', open, { capture: true });
      window.removeEventListener('keydown', open, { capture: true });
    };
  }, [wantsWindow, openWindow]);

  // ---- dragging the floating card ----
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button') || !boxRef.current) return;
    e.preventDefault();
    const rect = boxRef.current.getBoundingClientRect();
    const dx = e.clientX - rect.left;
    const dy = e.clientY - rect.top;
    let last = { x: rect.left, y: rect.top };
    const move = (ev: PointerEvent) => {
      last = {
        x: clamp(ev.clientX - dx, 8, window.innerWidth - rect.width - 8),
        y: clamp(ev.clientY - dy, 8, window.innerHeight - rect.height - 8),
      };
      setDragPos(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragPos(null);
      save({ ...prefsRef.current, pos: last });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  if (!sheet?.eligible) return null;

  const card = (mode: 'docked' | 'floating' | 'window') => (
    <BlankCard
      sheet={sheet}
      secondsLeft={secondsLeft}
      mode={mode}
      floatOff={prefs.floatOff}
      onChanged={setSheet}
      onReload={reload}
      onMinimize={() => save({ ...prefs, minimized: true })}
      onClose={() => save({ ...prefs, floatOff: true, minimized: false })}
      onFloatOn={() => save({ ...prefs, floatOff: false, minimized: false })}
      onOpenWindow={canWindow ? () => void openWindow() : undefined}
      onDragStart={startDrag}
    />
  );

  // Open in its own window: shown there; its place on the page says so.
  if (pip) {
    return (
      <>
        {createPortal(card('window'), pip.root)}
        {slot &&
          createPortal(
            <section className="h-full flex flex-col items-center justify-center gap-3 bg-white border border-slate-200 rounded-2xl p-6 text-center">
              <PictureInPicture2 className="w-8 h-8 text-emerald-600" />
              <p className="text-sm text-slate-600">Kunlik blanka alohida oynada ochiq.</p>
              <button type="button" onClick={() => pip.win.close()} className="text-sm font-semibold text-emerald-700 hover:underline cursor-pointer">
                Saytga qaytarish
              </button>
            </section>,
            slot
          )}
      </>
    );
  }

  if (slot && (inView || prefs.floatOff)) return createPortal(card('docked'), slot);
  if (prefs.floatOff) return null;

  // Where it floats: where it was dragged to, else the bottom-right corner, beside a
  // decoration pinned there (the December tree) so that stays visible.
  const at = dragPos ?? prefs.pos;
  const tree = document.querySelector<HTMLElement>('.december-tree--lg')?.getBoundingClientRect();
  const inCorner = tree && tree.bottom > window.innerHeight - 260;
  const right = tree && inCorner ? `${Math.round(window.innerWidth - tree.left) + 8}px` : '1rem';
  const place: React.CSSProperties = at
    ? { left: clamp(at.x, 8, window.innerWidth - 120), top: clamp(at.y, 8, window.innerHeight - 48) }
    : { right, bottom: '1rem' };

  if (prefs.minimized) {
    return createPortal(
      <button
        type="button"
        onClick={() => save({ ...prefs, minimized: false })}
        style={place}
        className="fixed z-40 flex items-center gap-2 rounded-full bg-white border border-emerald-200 shadow-xl shadow-slate-900/15 pl-3 pr-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-emerald-50 cursor-pointer"
        title="Kattalashtirish"
      >
        <ClipboardList className="w-4 h-4 text-emerald-600" />
        Blanka {sheet.done}/{sheet.total} · <span className="text-emerald-700">{sheet.percent}%</span>
        <ChevronUp className="w-4 h-4 text-slate-400" />
      </button>,
      document.body
    );
  }

  return createPortal(
    <div
      ref={boxRef}
      style={{ ...place, maxWidth: 'calc(100vw - 1rem)' }}
      className="fixed z-40 w-[22rem] h-[28rem] max-h-[calc(100vh-6rem)]"
    >
      {card('floating')}
    </div>,
    document.body
  );
};

// ---- HR: today's sheets at a glance (in the same place on the home page) ----

export const DailyOverview: React.FC<{ onOpenAll: () => void }> = ({ onOpenAll }) => {
  const [data, setData] = useState<DailyReports | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () =>
      dailyApi
        .reports()
        .then(setData)
        .catch((e) => setError(errorMessage(e)));
    load();
    const t = setInterval(load, 2 * 60_000);
    return () => clearInterval(t);
  }, []);

  return (
    <section className="h-full flex flex-col bg-white border border-slate-200 rounded-2xl p-5 gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <ClipboardList className="w-5 h-5 text-emerald-600" />
          <h2 className="text-base font-bold text-slate-900">Kunlik blankalar</h2>
        </div>
        <button type="button" onClick={onOpenAll} className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer">
          Barchasi
        </button>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {data && (
        <>
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            {data.weekend ? 'Bugun dam olish kuni.' : data.optional && !data.sent && !data.live ? 'Shanba — blanka ixtiyoriy, hech kim yubormadi.' : data.sent ? `Soat ${data.deadline} da yig'ildi.` : `Soat ${data.deadline} da yig'iladi.`}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-50 px-3 py-2.5">
              <p className="text-xs text-slate-500">Belgilaganlar</p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">
                {data.filled} / {data.people}
              </p>
            </div>
            <div className="rounded-xl bg-emerald-50 px-3 py-2.5">
              <p className="text-xs text-emerald-700">O'rtacha</p>
              <p className="text-lg font-bold text-emerald-700 tabular-nums">{data.avgPercent}%</p>
            </div>
          </div>
          <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
            {data.rows.map((r) => (
              <li key={r.employeeId} className="flex items-center gap-3 py-2">
                <EmployeeAvatar fullName={r.fullName} photoUrl={r.photoUrl} size="sm" zoomable={false} />
                <span className="flex-1 min-w-0 text-sm font-semibold text-slate-800 truncate">{r.fullName}</span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {r.done}/{r.total}
                </span>
                <span className="w-10 text-right text-sm font-bold text-emerald-700 tabular-nums">{r.percent}%</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
};

// ---- HR: the «Kunlik blankalar» section ----

export const DailyReportsView: React.FC = () => {
  const [day, setDay] = useState<string | null>(null);
  const [data, setData] = useState<DailyReports | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [approving, setApproving] = useState<number | null>(null);

  const approve = async (reportId: number) => {
    setApproving(reportId);
    setError(null);
    try {
      const r = await dailyApi.approve(reportId);
      setData((d) =>
        d && {
          ...d,
          approved: d.approved + (d.rows.some((x) => x.reportId === reportId && !x.approvedAt) ? 1 : 0),
          rows: d.rows.map((x) => (x.reportId === reportId ? { ...x, approvedAt: r.approvedAt, approvedBy: r.approvedBy } : x)),
        }
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setApproving(null);
    }
  };

  useEffect(() => {
    let live = true;
    setError(null);
    dailyApi
      .reports(day ?? undefined)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [day]);

  const toggle = (id: number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Kunlik blankalar</h1>
          <p className="text-sm text-slate-500">Xodimlar blankasi har ish kuni soat {data?.deadline ?? '16:00'} da shu yerga keladi.</p>
        </div>
        <label className="text-sm text-slate-600 flex items-center gap-2">
          Sana
          <input
            type="date"
            value={day ?? data?.day ?? ''}
            max={data?.today}
            onChange={(e) => setDay(e.target.value || null)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-sm"
          />
        </label>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Holat</p>
              <p className="text-base font-bold text-slate-900">
                {data.weekend ? 'Dam olish kuni' : data.sent ? (data.optional ? 'Yuborilgan (ixtiyoriy kun)' : 'Yuborilgan') : data.live ? `${data.deadline} gacha to'ldirilmoqda` : "Ma'lumot yo'q"}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Belgilagan xodimlar</p>
              <p className="text-base font-bold text-slate-900 tabular-nums">
                {data.filled} / {data.people}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Tasdiqlangan</p>
              <p className="text-base font-bold text-slate-900 tabular-nums">
                {data.approved} / {data.people}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">O'rtacha bajarilish</p>
              <p className="text-base font-bold text-emerald-700 tabular-nums">{data.avgPercent}%</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
            {data.rows.length === 0 && <p className="p-8 text-center text-sm text-slate-500">Bu kun uchun blanka yo'q.</p>}
            {data.rows.map((r) => {
              const isOpen = open.has(r.employeeId);
              return (
                <div key={r.employeeId} className="flex flex-col">
                  <div className="flex items-center gap-2 pr-4 hover:bg-slate-50">
                  <button type="button" onClick={() => toggle(r.employeeId)} className="flex-1 min-w-0 flex items-center gap-3 pl-4 py-3 text-left cursor-pointer">
                    <EmployeeAvatar fullName={r.fullName} photoUrl={r.photoUrl} size="sm" zoomable={false} />
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-slate-900 truncate">{r.fullName}</span>
                      <span className="block text-xs text-slate-500 truncate">{[r.positionTitle, r.departmentName].filter(Boolean).join(' · ') || '—'}</span>
                    </span>
                    <span className="hidden sm:block w-40 h-2 rounded-full bg-slate-100 overflow-hidden">
                      <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${r.percent}%` }} />
                    </span>
                    <span className="w-14 text-right text-xs text-slate-500 tabular-nums">
                      {r.done}/{r.total}
                    </span>
                    <span className="w-12 text-right text-sm font-bold text-emerald-700 tabular-nums">{r.percent}%</span>
                    {isOpen ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                  </button>
                  {r.reportId !== null &&
                    (r.approvedAt ? (
                      <span className="w-32 shrink-0 flex items-center justify-end gap-1 text-xs font-semibold text-emerald-700" title={`${r.approvedBy ?? ''} · ${r.approvedAt}`}>
                        <BadgeCheck className="w-4 h-4" />
                        Tasdiqlandi
                      </span>
                    ) : (
                      <span className="w-32 shrink-0 flex justify-end">
                        <button
                          type="button"
                          disabled={approving === r.reportId}
                          onClick={() => void approve(r.reportId!)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          Tasdiqlash
                        </button>
                      </span>
                    ))}
                  </div>
                  {isOpen && (
                    <ul className="px-4 pb-4 pl-16 pr-40 space-y-1.5">
                      {r.items.length === 0 && <li className="text-sm text-slate-500">Blanka to'ldirilmagan.</li>}
                      {r.items.map((it, i) => {
                        const head = it.kind === 'task' && r.items.findIndex((x) => x.kind === 'task') === i;
                        const url = it.kind === 'daily' ? dailyApi.fileUrl : taskApi.fileUrl;
                        return (
                          <React.Fragment key={i}>
                            {head && <li className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Berilgan vazifalar</li>}
                            <li className="text-sm" style={{ paddingLeft: `${(it.depth ?? 0) * 18}px` }}>
                              <div className="flex items-start gap-2">
                                {it.done ? <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /> : <X className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />}
                                <span className={`flex-1 ${it.kind === 'task' ? 'font-semibold' : ''} ${it.done ? 'text-slate-800' : 'text-slate-500'}`}>
                                  {it.text}
                                  {it.kind === 'task' && it.dueAt && (
                                    <span className={`ml-2 text-xs font-normal ${it.status === 'overdue' ? 'text-red-600' : 'text-slate-500'}`}>
                                      muddat {when(it.dueAt)}{it.createdBy ? ` · ${it.createdBy}` : ''}
                                    </span>
                                  )}
                                </span>
                                {it.done && it.at && <span className="text-xs font-medium tabular-nums text-emerald-700">{it.at}</span>}
                              </div>
                              {(it.note || (it.files ?? []).length > 0) && (
                                <div className="ml-6 mt-0.5">
                                  <Evidence note={it.note} files={it.files ?? []} editable={false} fileUrl={url} />
                                </div>
                              )}
                            </li>
                          </React.Fragment>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
