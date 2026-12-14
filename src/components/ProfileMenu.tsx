import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronDown, KeyRound, LogOut, User as UserIcon } from 'lucide-react';
import { PhotoControls } from './FileControls';
import { EmployeeAvatar } from './VisualAssets';

/**
 * The person in the top right corner: a button that opens a small menu with the photo,
 * "my details", password and sign-out. Closes on Escape or a click elsewhere.
 */
export const ProfileMenu: React.FC<{
  name: string;
  sub: string;
  username: string;
  gender: 'Erkak' | 'Ayol';
  tone: string;
  photoUrl: string | null;
  /** The signed-in user's employee profile; null for an account without one (photo not possible). */
  employeeId: number | null;
  hasPhoto: boolean;
  switchLabel: string | null;
  onSwitch: () => void;
  onMyInfo: (() => void) | null;
  onPassword: (() => void) | null;
  onLogout: () => void;
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}> = (p) => {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const item =
    'w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 rounded-lg hover:bg-slate-100 text-left cursor-pointer';
  const go = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={box} className="relative pl-3 border-l border-slate-200">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Profil menyusi"
        className="flex items-center gap-2.5 rounded-xl p-1 pr-2 hover:bg-slate-100 transition-colors cursor-pointer"
      >
        <EmployeeAvatar fullName={p.name} gender={p.gender} tone={p.tone} photoUrl={p.photoUrl} size="sm" />
        <div className="hidden sm:block leading-tight text-left">
          <div className="text-xs font-bold text-slate-900 whitespace-nowrap">{p.name}</div>
          <div className="text-[11px] text-slate-500 whitespace-nowrap">{p.sub}</div>
        </div>
        <ChevronDown className={`hidden sm:block w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div role="menu" className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-2xl shadow-lg p-2 z-40">
          <div className="flex items-center gap-3 p-3">
            <EmployeeAvatar fullName={p.name} gender={p.gender} tone={p.tone} photoUrl={p.photoUrl} size="lg" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">{p.name}</div>
              <div className="text-xs text-slate-500 truncate">{p.sub}</div>
              <div className="text-[11px] text-slate-400 truncate">{p.username}</div>
            </div>
          </div>
          <div className="px-3 pb-3">
            {p.employeeId !== null ? (
              <PhotoControls employeeId={p.employeeId} hasPhoto={p.hasPhoto} onChanged={p.onChanged} onNotify={p.onNotify} />
            ) : (
              <p className="text-xs text-slate-500">Rasm qo&apos;yish uchun akkaunt xodim profiliga bog&apos;langan bo&apos;lishi kerak.</p>
            )}
          </div>
          <div className="border-t border-slate-100 pt-2 space-y-0.5">
            {p.onMyInfo && (
              <button type="button" role="menuitem" onClick={go(p.onMyInfo)} className={item}>
                <UserIcon className="w-4 h-4 text-slate-500" /> Mening ma&apos;lumotlarim
              </button>
            )}
            {p.switchLabel && (
              <button type="button" role="menuitem" onClick={go(p.onSwitch)} className={item}>
                <ArrowLeftRight className="w-4 h-4 text-slate-500" /> {p.switchLabel}
              </button>
            )}
            {p.onPassword && (
              <button type="button" role="menuitem" onClick={go(p.onPassword)} className={item}>
                <KeyRound className="w-4 h-4 text-slate-500" /> Parolni almashtirish
              </button>
            )}
            <button type="button" role="menuitem" onClick={go(p.onLogout)} className={`${item} text-rose-700 hover:bg-rose-50`}>
              <LogOut className="w-4 h-4" /> Tizimdan chiqish
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
