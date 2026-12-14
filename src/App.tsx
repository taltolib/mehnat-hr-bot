import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Award,
  Bell,
  Briefcase,
  Building2,
  Calendar,
  Clock,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  GraduationCap,
  Home,
  LogOut,
  Menu,
  MessageSquare,
  Network,
  Search,
  Settings,
  Star,
  Trophy,
  ClipboardCheck,
  ClipboardList,
  ListChecks,
  User as UserIcon,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AdminPortalView, type AdminPermissions } from './components/AdminPortalView';
import { AttendanceAdminView, AttendanceCabinetView } from './components/AttendanceView';
import { ChangePasswordPage, LoginPage } from './components/AuthGate';
import { EmployeePortalView } from './components/EmployeePortalView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProfileMenu } from './components/ProfileMenu';
import {
  AnnouncementFormModal,
  ArchiveEmployeeModal,
  CertificateFormModal,
  CourseAssignModal,
  CourseFormModal,
  DocumentFormModal,
  EmployeeDetailModal,
  EmployeeFormModal,
  LeaveRequestModal,
} from './components/Modals';
import { NotificationBell } from './components/Notifications';
import { DailyBlankHost, DailyBlankSlot, DailyOverview, DailyReportsView } from './components/DailyBlank';
import { BrandLogo, EmployeeAvatar } from './components/VisualAssets';
import { toCourse } from './lib/adapters';
import { api, errorMessage, onAuthError } from './lib/api';
import { authApi, employeesApi, loadWorkspace, recordsApi, uploadRecordFile, type Workspace } from './services/hrService';
import { ROLE_LABELS, isAdminRole, isStaffRole, type Me, type Role } from './types/api';
import type { AdminNavSection, DocumentCategory, Employee, EmployeeNavSection, PortalMode, UiLanguage } from './types/hr';

// Sections load on first visit, so the first page downloads less.
const AdminSettingsView = lazy(() => import('./components/AdminSettingsView').then((m) => ({ default: m.AdminSettingsView })));
const RatingPointsView = lazy(() => import('./components/RatingPointsView').then((m) => ({ default: m.RatingPointsView })));
const TestAdminView = lazy(() => import('./components/TestViews').then((m) => ({ default: m.TestAdminView })));
const TestCabinetView = lazy(() => import('./components/TestViews').then((m) => ({ default: m.TestCabinetView })));
const ReportsView = lazy(() => import('./components/ReportsView').then((m) => ({ default: m.ReportsView })));
const TemplatesView = lazy(() => import('./components/TemplatesView').then((m) => ({ default: m.TemplatesView })));
const RecruitingView = lazy(() => import('./components/RecruitingView').then((m) => ({ default: m.RecruitingView })));
const TasksView = lazy(() => import('./components/TasksView').then((m) => ({ default: m.TasksView })));
const DirectoryView = lazy(() => import('./components/DirectoryView').then((m) => ({ default: m.DirectoryView })));

function SectionLoading() {
  return (
    <div className="flex justify-center py-16" role="status" aria-label="Yuklanmoqda">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-emerald-600" />
    </div>
  );
}

type IconType = React.ComponentType<{ className?: string }>;

const ADMIN_NAV_ITEMS: { id: AdminNavSection; label: string; icon: IconType }[] = [
  { id: 'dashboard', label: 'Bosh sahifa', icon: Home },
  { id: 'employees', label: 'Xodimlar', icon: Users },
  { id: 'recruiting', label: 'Nomzodlar', icon: UserPlus },
  { id: 'attendance', label: 'Davomat', icon: Clock },
  { id: 'org_structure', label: 'Tashkiliy tuzilma', icon: Network },
  { id: 'management', label: 'Arizalar', icon: Briefcase },
  { id: 'documents', label: 'Hujjatlar', icon: FileText },
  { id: 'templates', label: 'Shablonlar', icon: FolderOpen },
  { id: 'certificates', label: 'Sertifikatlar', icon: Award },
  { id: 'points', label: 'Ball reytingi', icon: Trophy },
  { id: 'tests', label: 'Bilim testi', icon: ClipboardCheck },
  { id: 'learning', label: "Ta'lim va rivojlanish", icon: GraduationCap },
  { id: 'communication', label: 'Ichki kommunikatsiya', icon: MessageSquare },
  { id: 'reports', label: 'Hisobotlar', icon: FileSpreadsheet },
  { id: 'daily_reports', label: 'Kunlik blankalar', icon: ClipboardList },
  { id: 'tasks', label: 'Vazifalar', icon: ListChecks },
  { id: 'settings', label: 'Sozlamalar', icon: Settings },
];

const EMPLOYEE_NAV_ITEMS: { id: EmployeeNavSection; label: string; icon: IconType }[] = [
  { id: 'home', label: 'Bosh sahifa', icon: Home },
  { id: 'tasks', label: 'Vazifalar', icon: ListChecks },
  { id: 'my_info', label: "Mening ma'lumotlarim", icon: UserIcon },
  { id: 'documents', label: 'Hujjatlar', icon: FileText },
  { id: 'templates', label: 'Shablonlar', icon: FolderOpen },
  { id: 'certificates', label: 'Sertifikatlar va baholash', icon: Award },
  { id: 'points', label: 'Ball reytingi', icon: Trophy },
  { id: 'colleagues', label: 'Xodimlar', icon: Users },
  { id: 'tests', label: 'Bilim testi', icon: ClipboardCheck },
  { id: 'learning', label: "Ta'lim va rivojlanish", icon: GraduationCap },
  { id: 'position_dept', label: "Lavozim va bo'lim", icon: Building2 },
  { id: 'work_leave', label: "Ta'til va arizalar", icon: Calendar },
  { id: 'attendance', label: 'Davomat', icon: Clock },
  { id: 'notifications', label: 'Xabarnomalar', icon: Bell },
  { id: 'settings', label: 'Sozlamalar', icon: Settings },
];

/** Management sections each role may open. Employees only see this view for their direct reports. */
const ADMIN_SECTIONS: Record<Role, AdminNavSection[]> = {
  hr_admin: ADMIN_NAV_ITEMS.map((i) => i.id),
  // The director has the same rights as HR.
  director: ADMIN_NAV_ITEMS.map((i) => i.id),
  founder: ADMIN_NAV_ITEMS.map((i) => i.id),
  dept_head: ['dashboard', 'employees', 'attendance', 'org_structure', 'management', 'documents', 'templates', 'certificates', 'points', 'tests', 'learning', 'communication', 'daily_reports', 'tasks'],
  employee: ['employees', 'attendance', 'points', 'management', 'documents', 'certificates'],
  cashier: ['employees', 'attendance', 'points', 'management', 'documents', 'certificates'],
  intern: ['employees', 'attendance', 'points', 'management', 'documents', 'certificates'],
};

type InboxSection = 'management' | 'documents' | 'certificates';

type ModalState =
  | { kind: 'none' }
  | { kind: 'employeeForm'; mode: 'create' | 'edit' | 'self'; employee: Employee | null }
  | { kind: 'employeeView'; employee: Employee }
  | { kind: 'archive'; employee: Employee }
  /** `employee`: added for this person from their card; closing returns to the card. */
  | { kind: 'document'; category?: DocumentCategory; employee?: Employee }
  | { kind: 'certificate' }
  | { kind: 'leave' }
  | { kind: 'course' }
  | { kind: 'courseAssign'; courseId: string; title: string; initial: string[] }
  | { kind: 'announcement' };

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-[#F4F7F5] flex items-center justify-center p-6">
      <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-sm w-full space-y-4">
        <div className="h-5 w-40 bg-slate-200 rounded animate-pulse" />
        <div className="h-3.5 w-60 bg-slate-100 rounded animate-pulse" />
        <div className="h-10 w-full bg-slate-100 rounded-lg animate-pulse" />
      </div>
    </div>
  );
}

function Root() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    authApi
      .me()
      .then(setMe)
      .catch(() => setMe(null));
    return onAuthError((err) => {
      if (err.status === 401) {
        setNotice('Seans muddati tugadi. Iltimos, qaytadan kiring.');
        setMe(null);
      } else {
        authApi.me().then(setMe).catch(() => setMe(null));
      }
    });
  }, []);

  const clearSectionHash = () => window.history.replaceState(null, '', window.location.pathname);
  const logout = async () => {
    await authApi.logout().catch(() => undefined);
    clearSectionHash();
    setNotice(null);
    setMe(null);
  };

  // A role changed by HR (e.g. a new position) takes effect without signing in again:
  // re-read the account when the tab comes back into view and every few minutes.
  useEffect(() => {
    if (!me) return;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      authApi
        .me()
        .then((fresh) => {
          if (fresh.role !== me.role || fresh.employeeId !== me.employeeId || fresh.mustChangePassword !== me.mustChangePassword || fresh.fullName !== me.fullName) setMe(fresh);
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(check, 3 * 60_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [me]);

  const idleLogout = useCallback(() => {
    void authApi.logout().catch(() => undefined);
    window.history.replaceState(null, '', window.location.pathname);
    setNotice(`${IDLE_MINUTES} daqiqa faol bo'lmaganingiz uchun tizimdan chiqdingiz. Qaytadan kiring.`);
    setMe(null);
  }, []);
  useIdleLogout(Boolean(me), idleLogout);

  if (me === undefined) return <LoadingScreen />;
  if (me === null) {
    return (
      <LoginPage
        notice={notice}
        onLoggedIn={(u) => {
          setNotice(null);
          setMe(u);
        }}
      />
    );
  }
  if (me.mustChangePassword) return <ChangePasswordPage me={me} onChanged={setMe} onLogout={logout} />;
  return <PortalWorkspace key={`${me.id}:${me.role}`} me={me} onLogout={logout} />;
}

/** "#/kabinet/points" → the cabinet's points section, if this role may open it. */
function readSectionHash(role: Role): { mode: PortalMode; section: string } | null {
  const m = /^#\/(boshqaruv|kabinet)\/([a-z_]+)$/.exec(window.location.hash);
  if (!m) return null;
  if (m[2] === 'ratings') m[2] = 'points'; // the old evaluation page is now part of the points page
  if (m[1] === 'kabinet') return EMPLOYEE_NAV_ITEMS.some((i) => i.id === m[2]) ? { mode: 'employee', section: m[2] } : null;
  if (isStaffRole(role)) return null; // their team view is checked after the data loads
  return ADMIN_SECTIONS[role].includes(m[2] as AdminNavSection) ? { mode: 'admin', section: m[2] } : null;
}

/** Minutes without any mouse, key or touch activity before the portal signs out (server: SESSION_IDLE_MINUTES). */
const IDLE_MINUTES = 30;
const IDLE_KEY = 'mehnat-last-activity';

/** Signs out after IDLE_MINUTES of no activity in any open tab of the portal. */
function useIdleLogout(active: boolean, onIdle: () => void) {
  useEffect(() => {
    if (!active) return;
    let last = Date.now();
    const read = () => {
      try {
        return Math.max(last, Number(window.localStorage.getItem(IDLE_KEY) || 0));
      } catch {
        return last;
      }
    };
    let written = 0;
    const touch = () => {
      last = Date.now();
      if (last - written > 15_000) {
        written = last;
        try {
          window.localStorage.setItem(IDLE_KEY, String(last)); // other tabs count it too
        } catch {
          /* private mode: this tab alone */
        }
      }
    };
    touch();
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel'] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = window.setInterval(() => {
      if (Date.now() - read() > IDLE_MINUTES * 60_000) onIdle();
    }, 30_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      window.clearInterval(timer);
    };
  }, [active, onIdle]);
}

function PortalWorkspace({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The open section lives in the address (#/kabinet/points): a refresh keeps it, Back returns.
  const fromHash = readSectionHash(me.role);
  const [portalMode, setPortalMode] = useState<PortalMode>(fromHash?.mode ?? (isStaffRole(me.role) ? 'employee' : 'admin'));
  const [adminSection, setAdminSection] = useState<AdminNavSection>(
    fromHash?.mode === 'admin' ? (fromHash.section as AdminNavSection) : isStaffRole(me.role) ? 'employees' : 'dashboard'
  );
  const [employeeSection, setEmployeeSection] = useState<EmployeeNavSection>(
    fromHash?.mode === 'employee' ? (fromHash.section as EmployeeNavSection) : 'home'
  );

  const sectionHash = `#/${portalMode === 'employee' ? 'kabinet' : 'boshqaruv'}/${portalMode === 'employee' ? employeeSection : adminSection}`;
  useEffect(() => {
    if (window.location.hash === sectionHash) return;
    if (!window.location.hash) window.history.replaceState(null, '', sectionHash);
    else window.history.pushState(null, '', sectionHash);
  }, [sectionHash]);
  useEffect(() => {
    const onPop = () => {
      const h = readSectionHash(me.role);
      if (!h) return;
      setPortalMode(h.mode);
      if (h.mode === 'admin') setAdminSection(h.section as AdminNavSection);
      else setEmployeeSection(h.section as EmployeeNavSection);
      setMobileMenuOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [me.role]);
  const [language, setLanguage] = useState<UiLanguage>('uz');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [modal, setModal] = useState<ModalState>({ kind: 'none' });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const notify = useCallback((msg: string) => setToastMsg(msg), []);
  const closeModal = () => setModal({ kind: 'none' });

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const reload = useCallback(async () => {
    try {
      setWs(await loadWorkspace(me));
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, [me]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Live updates: the server nudges every open page when shared data changes (a request,
  // document, announcement, points...) and when this user gets a notification. Each page then
  // re-reads its own data; a small random delay spreads the load when everyone reloads at once.
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/events');
    let timer: number | undefined;
    const changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        loadWorkspace(me).then(setWs).catch(() => undefined);
        window.dispatchEvent(new Event('hr:changed'));
      }, 600 + Math.random() * 1400);
    };
    const notified = () => window.dispatchEvent(new Event('hr:notify'));
    es.addEventListener('changed', changed);
    es.addEventListener('notify', notified);
    return () => {
      window.clearTimeout(timer);
      es.close();
    };
  }, [me]);

  // Changes made elsewhere (another tab, another HR, a renamed employee) show up without a
  // manual refresh: re-read when the tab comes back into view and every 2 minutes while open.
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 30_000) return;
      last = Date.now();
      loadWorkspace(me).then(setWs).catch(() => undefined);
    };
    const timer = window.setInterval(refresh, 120_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [me]);

  /** Runs a mutation, reloads data and shows a toast; errors are shown as a toast too. */
  const act = useCallback(
    async (fn: () => Promise<unknown>, success: string) => {
      try {
        await fn();
        // Answer at once; the lists refresh in the background (each request crosses the tunnel).
        notify(success);
        void reload();
      } catch (err) {
        notify(errorMessage(err));
      }
    },
    [reload, notify]
  );

  /**
   * Creates a record, then attaches the chosen scan. If only the upload fails,
   * the record is kept and the user is told to attach the file from the list.
   */
  const createWithFile = useCallback(
    async (kind: 'documents' | 'certificates' | 'leave-requests', create: () => Promise<{ id: number }>, file: File | null, success: string) => {
      const { id } = await create();
      if (file) {
        try {
          await uploadRecordFile(`/api/${kind}/${id}/file`, file);
        } catch (err) {
          await reload();
          notify(`Yozuv saqlandi, lekin fayl yuklanmadi: ${errorMessage(err)}. Faylni ro'yxatdan qayta yuklang.`);
          return;
        }
      }
      await reload();
      notify(success);
    },
    [reload, notify]
  );

  /** For modals: reload + toast on success, rethrow so the modal can show the error inline. */
  const submit = useCallback(
    async (fn: () => Promise<unknown>, success: string) => {
      await fn();
      await reload();
      notify(success);
    },
    [reload, notify]
  );

  const employees = ws?.employees ?? [];
  const selfEmployee = useMemo(
    () => employees.find((e) => e.raw.id === me.employeeId) ?? null,
    [employees, me.employeeId]
  );
  const directReports = useMemo(
    () => employees.filter((e) => me.employeeId !== null && e.raw.managerId === me.employeeId),
    [employees, me.employeeId]
  );

  // HR and the director have the same rights.
  const isHr = isAdminRole(me.role);
  // Beside the rating chart on the home page: HR reads everyone's daily sheets, others keep their own.
  const dailySide = isHr ? (
    <DailyOverview
      onOpenAll={() => {
        setPortalMode('admin');
        setAdminSection('daily_reports');
      }}
    />
  ) : (
    <DailyBlankSlot />
  );
  const canSeeAdminView = !isStaffRole(me.role) || directReports.length > 0;
  // An address left by someone else (e.g. an admin page before signing out) must not put a
  // person without management rights into the management view: their clicks would go there.
  useEffect(() => {
    if (ws && portalMode === 'admin' && !canSeeAdminView) setPortalMode('employee');
  }, [ws, portalMode, canSeeAdminView]);
  const allowedAdminSections = ADMIN_SECTIONS[me.role];
  const permissions: AdminPermissions = {
    canManage: isHr,
    canEvaluate: isHr || me.role === 'dept_head' || directReports.length > 0,
    canSubmitRecords: isHr || me.role === 'dept_head' || directReports.length > 0,
    canReviewLeave: isHr || me.role === 'dept_head',
    canReview: isHr || me.role === 'dept_head',
    canEditStaff: isHr || me.role === 'dept_head',
    canViewReports: isHr || me.role === 'director',
  };

  // The cabinet is always the signed-in user's own; nobody (not even HR) opens another's.
  const activeEmployee = selfEmployee;

  const courses = useMemo(
    () => (ws?.courses ?? []).map((c) => toCourse(c, portalMode === 'employee' ? 'employee' : 'admin')),
    [ws?.courses, portalMode]
  );

  // Records shown in the employee cabinet must belong to the cabinet owner.
  const cabinetRecords = useMemo(() => {
    const id = activeEmployee?.id;
    return {
      documents: (ws?.documents ?? []).filter((d) => d.employeeId === id),
      certificates: (ws?.certificates ?? []).filter((c) => c.employeeId === id),
      leaveRequests: (ws?.leaveRequests ?? []).filter((l) => l.employeeId === id),
    };
  }, [ws, activeEmployee?.id]);

  // Red counts on "Arizalar", "Hujjatlar" and "Sertifikatlar": what still waits for HR's
  // decision. A count stays until HR approves or rejects; re-read after every change.
  const [pending, setPending] = useState<Record<InboxSection, number>>({ management: 0, documents: 0, certificates: 0 });
  useEffect(() => {
    if (!isHr) return;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      api.get<Record<InboxSection, number>>('/api/inbox/pending').then(setPending).catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [isHr, ws]);

  // Red count on the cabinet's "Hujjatlar": hiring documents still to hand in.
  const [docsMissing, setDocsMissing] = useState(0);
  useEffect(() => {
    if (!selfEmployee) return;
    api
      .get<{ missing: number }>(`/api/required-docs?employeeId=${selfEmployee.raw.id}`)
      .then((d) => setDocsMissing(d.missing))
      .catch(() => undefined);
  }, [selfEmployee?.raw.id, ws?.documents]);

  const displayName = me.fullName || (isHr ? 'HR administrator' : me.username);
  const navAdmin = ADMIN_NAV_ITEMS.filter((i) => allowedAdminSections.includes(i.id));
  const currentSectionTitle =
    portalMode === 'admin'
      ? navAdmin.find((i) => i.id === adminSection)?.label || 'Bosh sahifa'
      : EMPLOYEE_NAV_ITEMS.find((i) => i.id === employeeSection)?.label || 'Bosh sahifa';

  const canSwitch = canSeeAdminView && selfEmployee !== null;

  /** Opens the section a notification points to, switching panel if needed. */
  const openLink = (link: string) => {
    const adminOk = canSeeAdminView && allowedAdminSections.includes(link as AdminNavSection);
    const cabinetOk = selfEmployee !== null && EMPLOYEE_NAV_ITEMS.some((i) => i.id === link);
    if (portalMode === 'admin' && adminOk) setAdminSection(link as AdminNavSection);
    else if (portalMode === 'employee' && cabinetOk) setEmployeeSection(link as EmployeeNavSection);
    else if (adminOk) {
      setPortalMode('admin');
      setAdminSection(link as AdminNavSection);
    } else if (cabinetOk) {
      setPortalMode('employee');
      setEmployeeSection(link as EmployeeNavSection);
    } else if (link === 'home' || link === 'position_dept' || link === 'work_leave' || link === 'notifications') {
      if (canSeeAdminView) setAdminSection(allowedAdminSections[0]);
    }
    setMobileMenuOpen(false);
  };
  const switchMode = () => {
    setPortalMode((m) => (m === 'admin' ? 'employee' : 'admin'));
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full justify-between p-4">
      <div className="space-y-5">
        <div className="px-2 pt-1 flex items-center justify-between">
          <BrandLogo subtitle={portalMode === 'admin' ? 'HR Portal' : 'Xodim kabineti'} />
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-white/85 hover:text-white cursor-pointer"
            aria-label="Menyuni yopish"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {canSwitch && (
          <div className="grid grid-cols-2 gap-1 p-1 bg-black/15 border border-white/15 rounded-xl">
            {(
              [
                ['admin', isStaffRole(me.role) ? 'Jamoam' : 'Boshqaruv'],
                ['employee', 'Kabinet'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => portalMode !== mode && switchMode()}
                className={`py-2 px-2.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  portalMode === mode ? 'bg-white text-blue-700' : 'text-white/85 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <nav className="space-y-1" aria-label="Asosiy menyu">
          {(portalMode === 'admin' ? navAdmin : EMPLOYEE_NAV_ITEMS).map((item) => {
            const Icon = item.icon;
            const active = portalMode === 'admin' ? adminSection === item.id : employeeSection === item.id;
            const badge =
              portalMode === 'admin'
                ? item.id === 'management' || item.id === 'documents' || item.id === 'certificates'
                  ? pending[item.id]
                  : 0
                : item.id === 'documents'
                  ? docsMissing
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (portalMode === 'admin') setAdminSection(item.id as AdminNavSection);
                  else setEmployeeSection(item.id as EmployeeNavSection);
                  setMobileMenuOpen(false);
                }}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active ? 'bg-white text-blue-700 shadow-sm' : 'text-white hover:bg-white/15'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
                {badge > 0 && (
                  <span
                    className="ml-auto min-w-5 h-5 px-1.5 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-[11px] font-bold leading-none"
                    aria-label={`${badge} ta ko'rib chiqilmagan`}
                  >
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-white/20">
        <div className="px-2 py-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{displayName}</div>
            <div className="text-[11px] text-white/85 truncate">
              {me.username} · {ROLE_LABELS[me.role]}
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title="Tizimdan chiqish"
            aria-label="Tizimdan chiqish"
            className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/15 transition-colors shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  const renderMain = () => {
    if (loadError && !ws) {
      return (
        <div className="bg-white border border-red-200 rounded-2xl p-8 space-y-3 max-w-xl">
          <p className="text-sm text-red-800">{loadError}</p>
          <button
            type="button"
            onClick={() => void reload()}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
          >
            Qayta urinish
          </button>
        </div>
      );
    }
    if (!ws) {
      return (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-4">
          <div className="h-7 w-72 bg-slate-200 rounded animate-pulse" />
          <div className="h-4 w-96 max-w-full bg-slate-100 rounded animate-pulse" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-20 bg-slate-100 rounded-xl animate-pulse" />
            ))}
          </div>
        </div>
      );
    }

    if (portalMode === 'admin' && canSeeAdminView) {
      const section = allowedAdminSections.includes(adminSection) ? adminSection : allowedAdminSections[0];
      if (section === 'reports') return <ReportsView />;
      if (section === 'daily_reports') return <DailyReportsView />;
      if (section === 'tasks') return <TasksView role={me.role} onNotify={notify} />;
      if (section === 'templates') return <TemplatesView onNotify={notify} />;
      if (section === 'tests') return <TestAdminView canManage={isHr} onNotify={notify} />;
      if (section === 'recruiting') return <RecruitingView canManage={isHr} onNotify={notify} onEmployeesChanged={reload} />;
      if (section === 'points') {
        return (
          <RatingPointsView
            mode="admin"
            canManage={isHr}
            canPropose={permissions.canEvaluate}
            selfEmployeeId={me.employeeId}
            employees={employees.map((e) => ({ id: e.raw.id, name: e.fullName }))}
            onNotify={notify}
          />
        );
      }
      if (section === 'attendance') {
        return <AttendanceAdminView employees={employees} isHr={isHr} onNotify={notify} onEmployeesChanged={reload} />;
      }
      return (
        <AdminPortalView
          activeSection={section}
          onNavigate={(s) => allowedAdminSections.includes(s) && setAdminSection(s)}
          permissions={permissions}
          selfEmployeeId={me.employeeId !== null ? String(me.employeeId) : null}
          selfEmployee={activeEmployee}
          account={{ username: me.username, fullName: me.fullName, roleLabel: ROLE_LABELS[me.role] }}
          canOpenSettings={allowedAdminSections.includes('settings')}
          dailySide={dailySide}
          onOpenEditProfile={(emp) => setModal({ kind: 'employeeForm', mode: 'self', employee: emp })}
          employees={isStaffRole(me.role) ? directReports : employees}
          branches={ws.branches}
          dismissed={ws.dismissed}
          departments={ws.departments}
          documents={ws.documents}
          certificates={ws.certificates}
          leaveRequests={ws.leaveRequests}
          courses={courses}
          announcements={ws.announcements}
          onOpenAddEmployee={() => setModal({ kind: 'employeeForm', mode: 'create', employee: null })}
          onOpenEditEmployee={(emp) => setModal({ kind: 'employeeForm', mode: 'edit', employee: emp })}
          onOpenViewEmployee={(emp) => setModal({ kind: 'employeeView', employee: emp })}
          onArchiveEmployee={(emp) => setModal({ kind: 'archive', employee: emp })}
          onRestoreEmployee={(emp) =>
            act(() => employeesApi.restore(emp.raw.id), `${emp.fullName} arxivdan qaytarildi. Akkauntini Sozlamalar bo'limida blokdan chiqaring.`)
          }
          onOpenAddDocument={() => setModal({ kind: 'document' })}
          onUpdateDocumentStatus={(id, status) => act(() => recordsApi.reviewDocument(id, status), `Hujjat holati: ${status}`)}
          onDeleteDocument={(id, reason) => act(() => recordsApi.deleteDocument(id, reason), "Hujjat o'chirildi. Xodimga qayta yuklash haqida xabar yuborildi.")}
          onOpenAddCertificate={() => setModal({ kind: 'certificate' })}
          onUpdateCertificateStatus={(id, status, points) =>
            act(
              () => recordsApi.reviewCertificate(id, status, points),
              status === 'Tasdiqlangan' && points ? `Sertifikat tasdiqlandi: +${points} ball, hammaga xabar yuborildi.` : `Sertifikat holati: ${status}`
            )
          }
          onUpdateLeaveStatus={(id, status) => act(() => recordsApi.reviewLeaveRequest(id, status), `Ariza: ${status}`)}
          onOpenAddCourse={() => setModal({ kind: 'course' })}
          onOpenAssignCourse={(c) =>
            setModal({ kind: 'courseAssign', courseId: c.id, title: c.title, initial: c.raw.assignees.map((a) => String(a.employeeId)) })
          }
          onOpenAddAnnouncement={() => setModal({ kind: 'announcement' })}
          onNotify={notify}
          onReload={reload}
          settingsView={
            isHr || me.role === 'director' ? (
              <AdminSettingsView
                readOnly={!isHr}
                employees={employees}
                branches={ws.branches}
                departments={ws.departments}
                positions={ws.positions}
                currentUserId={me.id}
                onChanged={reload}
                onNotify={notify}
              />
            ) : null
          }
        />
      );
    }

    if (!activeEmployee) {
      return (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-xl space-y-2">
          <h2 className="text-base font-bold text-slate-900">Xodim profili topilmadi</h2>
          <p className="text-sm text-slate-600">
            Akkauntingiz xodim kartochkasiga bog&apos;lanmagan. HR bo&apos;limiga murojaat qiling.
          </p>
        </div>
      );
    }

    if (employeeSection === 'attendance') return <AttendanceCabinetView employee={activeEmployee} />;
    if (employeeSection === 'tests') return <TestCabinetView onNotify={notify} />;
    if (employeeSection === 'templates') return <TemplatesView onNotify={notify} />;
    if (employeeSection === 'tasks') return <TasksView role={me.role} onNotify={notify} />;
    if (employeeSection === 'colleagues') return <DirectoryView selfEmployeeId={me.employeeId} />;
    if (employeeSection === 'points') {
      return (
        <RatingPointsView
          mode="cabinet"
          canManage={false}
          canPropose={false}
          selfEmployeeId={activeEmployee.raw.id}
          employees={[]}
          onNotify={notify}
        />
      );
    }

    return (
      <EmployeePortalView
        activeSection={employeeSection}
        onNavigate={setEmployeeSection}
        dailySide={dailySide}
        activeEmployee={activeEmployee}
        onReload={reload}
        onOpenLink={openLink}
        documents={cabinetRecords.documents}
        certificates={cabinetRecords.certificates}
        leaveRequests={cabinetRecords.leaveRequests}
        courses={courses}
        announcements={ws.announcements}
        language={language}
        onChangeLanguage={setLanguage}
        onOpenEditProfile={(emp) => setModal({ kind: 'employeeForm', mode: 'self', employee: emp })}
        onOpenUploadDocument={(category) => setModal({ kind: 'document', category })}
        onOpenAddCertificate={() => setModal({ kind: 'certificate' })}
        onOpenLeaveModal={() => setModal({ kind: 'leave' })}
        onAdvanceCourse={(course) => act(() => recordsApi.advanceCourse(course.id), `Kurs jarayoni yangilandi: ${course.title}`)}
        onNotify={notify}
      />
    );
  };

  // Employees the signed-in user may submit records for (the server re-checks).
  const inCabinet = portalMode === 'employee';
  const recordTargets: Employee[] =
    inCabinet && activeEmployee
      ? [activeEmployee]
      : isHr || me.role === 'dept_head'
        ? employees
        : directReports;

  const renderModal = () => {
    if (!ws) return null;
    switch (modal.kind) {
      case 'employeeForm':
        return (
          <EmployeeFormModal
            mode={modal.mode}
            employee={modal.employee?.raw ?? null}
            branches={ws.branches}
            headMode={!isHr && modal.mode === 'edit'}
            departments={ws.departments}
            positions={ws.positions}
            managers={employees}
            onClose={closeModal}
            onSubmit={(input, account) =>
              modal.mode === 'create'
                ? submit(
                    () => employeesApi.create(input as Parameters<typeof employeesApi.create>[0], account),
                    account ? `Xodim qo'shildi. Login: ${account.username}` : "Xodim qo'shildi."
                  )
                : submit(() => employeesApi.update(modal.employee!.raw.id, input), "Ma'lumotlar saqlandi.")
            }
          />
        );
      case 'employeeView':
        return (
          <EmployeeDetailModal
            employee={
              ws.employees.find((e) => e.id === modal.employee.id) ??
              ws.dismissed.find((e) => e.id === modal.employee.id) ??
              modal.employee
            }
            documents={(ws.documents ?? []).filter((d) => d.employeeId === modal.employee.id)}
            canEdit={isHr}
            canEditProfile={isHr || (me.role === 'dept_head' && modal.employee.raw.id !== me.employeeId && modal.employee.raw.status !== 'dismissed')}
            canChangePhoto={isHr || modal.employee.raw.id === me.employeeId}
            onReload={reload}
            canEvaluate={permissions.canEvaluate && modal.employee.raw.id !== me.employeeId}
            onNotify={notify}
            onClose={closeModal}
            onEdit={(emp) => setModal({ kind: 'employeeForm', mode: 'edit', employee: emp })}
            onArchive={isHr ? (emp) => setModal({ kind: 'archive', employee: emp }) : undefined}
            onEvaluate={() => {
              setPortalMode('admin');
              setAdminSection('points');
            }}
            onAddDocument={
              isHr || me.role === 'dept_head'
                ? (emp, category) => setModal({ kind: 'document', category, employee: emp })
                : undefined
            }
          />
        );
      case 'archive':
        return (
          <ArchiveEmployeeModal
            employee={modal.employee}
            onClose={closeModal}
            onSubmit={(date, reason, file) =>
              submit(async () => {
                const { id } = await recordsApi.createDocument({
                  employeeId: modal.employee.id,
                  category: "Ishdan bo'shatish buyrug'i",
                  title: "Ishdan bo'shatish buyrug'i",
                  issuer: '',
                  issuedDate: date,
                  expiryDate: '',
                });
                await uploadRecordFile(`/api/documents/${id}/file`, file);
                await employeesApi.archive(modal.employee.raw.id, date, reason);
              }, `${modal.employee.fullName} arxivga o'tkazildi, akkaunti bloklandi.`)
            }
          />
        );
      case 'document':
        return (
          <DocumentFormModal
            employees={modal.employee && !recordTargets.some((e) => e.id === modal.employee!.id) ? [modal.employee, ...recordTargets] : recordTargets}
            defaultEmployeeId={modal.employee?.id ?? (inCabinet ? activeEmployee?.id : undefined)}
            canChooseEmployee={!modal.employee && !inCabinet && recordTargets.length > 1}
            isHr={isHr}
            defaultCategory={modal.category}
            onClose={() => {
              const back = modal.employee;
              setModal(back ? { kind: 'employeeView', employee: back } : { kind: 'none' });
            }}
            onSubmit={({ file, ...p }) =>
              createWithFile('documents', () => recordsApi.createDocument(p), file, isHr ? 'Hujjat saqlandi.' : "Hujjat HR bo'limiga yuborildi.")
            }
          />
        );
      case 'certificate':
        return (
          <CertificateFormModal
            employees={recordTargets}
            defaultEmployeeId={inCabinet ? activeEmployee?.id : undefined}
            canChooseEmployee={!inCabinet && recordTargets.length > 1}
            isHr={isHr}
            onClose={closeModal}
            onSubmit={({ file, ...p }) =>
              createWithFile('certificates', () => recordsApi.createCertificate(p), file, isHr ? 'Sertifikat saqlandi.' : 'Sertifikat tasdiqlashga yuborildi.')
            }
          />
        );
      case 'leave':
        return activeEmployee ? (
          <LeaveRequestModal
            employee={activeEmployee}
            onClose={closeModal}
            onSubmit={({ file, ...p }) => createWithFile('leave-requests', () => recordsApi.createLeaveRequest(p), file, 'Ariza yuborildi.')}
          />
        ) : null;
      case 'course':
        return (
          <CourseFormModal
            employees={employees}
            onClose={closeModal}
            onSubmit={({ employeeIds, ...p }) =>
              submit(async () => {
                const c = await recordsApi.createCourse(p);
                if (employeeIds.length) await recordsApi.setCourseAssignees(c.id, employeeIds);
              }, employeeIds.length ? `Kurs qo'shildi va ${employeeIds.length} nafar xodimga biriktirildi.` : "Kurs qo'shildi.")
            }
          />
        );
      case 'courseAssign':
        return (
          <CourseAssignModal
            courseTitle={modal.title}
            employees={employees}
            initial={modal.initial}
            onClose={closeModal}
            onSubmit={(ids) =>
              submit(() => recordsApi.setCourseAssignees(modal.courseId, ids), `Kursga biriktirilgan xodimlar: ${ids.length} nafar.`)
            }
          />
        );
      case 'announcement':
        return (
          <AnnouncementFormModal
            defaultAuthor={me.fullName || "HR bo'limi"}
            onClose={closeModal}
            onSubmit={(p) => submit(() => recordsApi.createAnnouncement(p), "E'lon chop etildi.")}
          />
        );
      default:
        return null;
    }
  };

  const headerPerson =
    portalMode === 'employee' && activeEmployee
      ? { name: activeEmployee.fullName, sub: activeEmployee.department, gender: activeEmployee.gender, tone: activeEmployee.avatarTone, photoUrl: activeEmployee.photoUrl }
      : { name: displayName, sub: ROLE_LABELS[me.role], gender: selfEmployee?.gender ?? 'Erkak', tone: selfEmployee?.avatarTone ?? 'blue', photoUrl: selfEmployee?.photoUrl ?? null };

  return (
    <div className="min-h-screen bg-[#F4F7F5] flex">
      <aside className="hidden lg:block w-64 bg-[#157031] shrink-0 sticky top-0 h-screen overflow-y-auto">
        {renderSidebarContent()}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-[#157031] h-full overflow-y-auto">{renderSidebarContent()}</div>
          <div className="flex-1 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 lg:px-8 py-3.5 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label="Menyuni ochish"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 whitespace-nowrap truncate">
              <span className="font-medium text-slate-600 hidden sm:inline">
                {portalMode === 'admin' ? 'Boshqaruv' : 'Mening kabinetim'}
              </span>
              <span className="mx-2 text-slate-300 hidden sm:inline">/</span>
              <span className="font-bold text-slate-900">{currentSectionTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <NotificationBell onOpenLink={openLink} />
            {canSwitch && (
              <button
                type="button"
                onClick={switchMode}
                className="hidden sm:inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                {portalMode === 'admin' ? 'Kabinetga o\'tish' : "Boshqaruvga o'tish"}
              </button>
            )}
            <ProfileMenu
              name={headerPerson.name}
              sub={headerPerson.sub}
              username={me.username}
              gender={headerPerson.gender}
              tone={headerPerson.tone}
              photoUrl={headerPerson.photoUrl}
              employeeId={selfEmployee?.raw.id ?? null}
              hasPhoto={selfEmployee?.raw.hasPhoto ?? false}
              switchLabel={canSwitch ? (portalMode === 'admin' ? "Kabinetga o'tish" : "Boshqaruvga o'tish") : null}
              onSwitch={switchMode}
              onMyInfo={
                selfEmployee
                  ? () => {
                      setPortalMode('employee');
                      setEmployeeSection('my_info');
                    }
                  : null
              }
              onPassword={
                selfEmployee
                  ? () => {
                      setPortalMode('employee');
                      setEmployeeSection('settings');
                    }
                  : allowedAdminSections.includes('settings')
                    ? () => {
                        setPortalMode('admin');
                        setAdminSection('settings');
                      }
                    : null
              }
              onLogout={onLogout}
              onChanged={reload}
              onNotify={notify}
            />
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Suspense fallback={<SectionLoading />}>{renderMain()}</Suspense>
          <DailyBlankHost />
        </main>
      </div>

      {renderModal()}

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-5 right-5 left-5 sm:left-auto z-50 bg-slate-900 text-white text-xs font-medium px-4 py-3 rounded-xl shadow-lg border border-slate-700 sm:max-w-sm"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  );
}
