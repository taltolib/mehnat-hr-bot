import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Briefcase, CheckCheck } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { formatDateTime, formatDateUz } from '../lib/dates';

export interface AppNotification {
  id: number;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export const notificationsApi = {
  list: (limit = 50) => api.get<{ unread: number; items: AppNotification[] }>(`/api/notifications?limit=${limit}`),
  read: (id: number) => api.post(`/api/notifications/${id}/read`),
  readAll: () => api.post('/api/notifications/read-all'),
};

const POLL_MS = 60_000;

/** Header bell with unread badge and a dropdown of recent notifications. */
export const NotificationBell: React.FC<{ onOpenLink: (link: string) => void }> = ({ onOpenLink }) => {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ unread: number; items: AppNotification[] }>({ unread: 0, items: [] });
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await notificationsApi.list(30));
    } catch {
      /* the next poll retries; auth errors are handled globally */
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), POLL_MS);
    // Live updates: a new notification for this user arrives at once.
    const now = () => void load();
    window.addEventListener('hr:notify', now);
    return () => {
      clearInterval(t);
      window.removeEventListener('hr:notify', now);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const openItem = async (n: AppNotification) => {
    setOpen(false);
    if (!n.readAt) await notificationsApi.read(n.id).catch(() => undefined);
    void load();
    if (n.link) onOpenLink(n.link);
  };

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void load();
        }}
        aria-label={`Xabarnomalar${data.unread ? `, ${data.unread} ta o'qilmagan` : ''}`}
        aria-expanded={open}
        className="relative p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
      >
        <Bell className="w-5 h-5" />
        {data.unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
            {data.unread > 99 ? '99+' : data.unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-[min(24rem,calc(100vw-2rem))] bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <span className="text-sm font-bold text-slate-900">Xabarnomalar</span>
            {data.unread > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await notificationsApi.readAll().catch(() => undefined);
                  void load();
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" /> Hammasini o&apos;qildi
              </button>
            )}
          </div>
          <ul className="max-h-96 overflow-y-auto divide-y divide-slate-100">
            {data.items.length === 0 && <li className="p-6 text-center text-sm text-slate-500">Xabarnomalar yo&apos;q.</li>}
            {data.items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => void openItem(n)}
                  className={`w-full text-left px-4 py-3 hover:bg-slate-50 cursor-pointer ${n.readAt ? '' : 'bg-blue-50/50'}`}
                >
                  <div className="flex items-start gap-2">
                    {!n.readAt && <span className="mt-1.5 w-2 h-2 rounded-full bg-blue-600 shrink-0" aria-hidden="true" />}
                    <div className="min-w-0">
                      <div className={`text-sm ${n.readAt ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</div>
                      {n.body && <div className="text-xs text-slate-500 line-clamp-2">{n.body}</div>}
                      <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">{formatDateTime(n.createdAt)}</div>
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

/** Full list for the cabinet's "Xabarnomalar" section. */
export const NotificationList: React.FC<{ onOpenLink: (link: string) => void }> = ({ onOpenLink }) => {
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    notificationsApi
      .list(100)
      .then((d) => setItems(d.items))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (!items) return <p className="text-sm text-slate-500">Yuklanmoqda...</p>;
  if (!items.length) return <p className="text-sm text-slate-500">Shaxsiy xabarnomalar yo&apos;q.</p>;
  return (
    <ul className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
      {items.map((n) => (
        <li key={n.id}>
          <button
            type="button"
            onClick={async () => {
              if (!n.readAt) await notificationsApi.read(n.id).catch(() => undefined);
              load();
              if (n.link) onOpenLink(n.link);
            }}
            className={`w-full text-left px-5 py-4 hover:bg-slate-50 cursor-pointer ${n.readAt ? '' : 'bg-blue-50/40'}`}
          >
            <div className={`text-sm ${n.readAt ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</div>
            {n.body && <div className="text-xs text-slate-600 mt-0.5">{n.body}</div>}
            <div className="text-[11px] text-slate-400 tabular-nums mt-1">{formatDateTime(n.createdAt)}</div>
          </button>
        </li>
      ))}
    </ul>
  );
};

// ---- Position history ---------------------------------------------------------------

interface HistoryEntry {
  id: number;
  departmentName: string | null;
  positionTitle: string | null;
  startDate: string;
  endDate: string | null;
  changedBy: string | null;
}

export const PositionHistory: React.FC<{ employeeId: number }> = ({ employeeId }) => {
  const [items, setItems] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .get<HistoryEntry[]>(`/api/employees/${employeeId}/history`)
      .then((d) => alive && setItems(d))
      .catch((e) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [employeeId]);

  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (!items) return <p className="text-sm text-slate-500">Yuklanmoqda...</p>;
  if (!items.length) return <p className="text-sm text-slate-500">Tarix yo&apos;q.</p>;
  return (
    <ol className="divide-y divide-slate-100">
      {items.map((h) => (
        <li key={h.id} className="py-3 first:pt-0 last:pb-0 flex items-start gap-3">
          <Briefcase className={`w-4 h-4 mt-0.5 shrink-0 ${h.endDate ? 'text-slate-400' : 'text-blue-600'}`} />
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-slate-900">{h.positionTitle ?? 'Lavozim belgilanmagan'}</div>
            <div className="text-xs text-slate-600">{h.departmentName ?? "Bo'lim belgilanmagan"}</div>
            <div className="text-xs text-slate-500 tabular-nums">
              {formatDateUz(h.startDate)} – {h.endDate ? formatDateUz(h.endDate) : 'hozirgacha'}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
};
