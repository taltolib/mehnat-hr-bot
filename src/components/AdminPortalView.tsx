import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  ArrowRight,
  Archive,
  ArchiveRestore,
  Award,
  Bell,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileUp,
  Gift,
  GraduationCap,
  Lightbulb,
  Megaphone,
  Plus,
  Search,
  Star,
  Trash2,
  TrendingUp,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { daysLeftLabel, daysUntil, daysUntilBirthday, formatDayMonthUz, todayIso } from '../lib/dates';
import { downloadEmployeesCsv } from '../services/hrService';
import { TodayAttendanceCard } from './AttendanceView';
import { DocThumb, RecordFileActions } from './FileControls';
import type { ApiBranch, ApiDepartment } from '../types/api';
import { api } from '../lib/api';

/** A department head shown on a department's card (set on the department or given to them). */
interface OrgHead {
  departmentId: number;
  employeeId: number;
  fullName: string;
  branchName: string | null;
}
import {
  AdminNavSection,
  Announcement,
  ApprovalStatus,
  Certificate,
  Employee,
  HrDocument,
  LeaveRequest,
  TrainingCourse,
} from '../types/hr';
import {
  EmployeeAvatar,
  OfficialDocumentPreview,
} from './VisualAssets';
import { RequiredDocsSummary } from './RequiredDocs';
import { ProfileStrip, RatingOverview, type AccountInfo } from './HomeDashboard';

export interface AdminPermissions {
  /** HR admin: create/edit/archive employees, approve records, publish content. */
  canManage: boolean;
  /** HR admin, department heads and direct managers. */
  canEvaluate: boolean;
  /** May send documents/certificates for visible staff to HR. */
  canSubmitRecords: boolean;
  /** HR (director, founder) and department heads decide on leave requests. */
  canReviewLeave: boolean;
  /** HR and department heads approve or reject documents and certificates of their staff. */
  canReview: boolean;
  /** HR and department heads edit the work details of their staff. */
  canEditStaff: boolean;
  /** Reports (Excel / PDF): HR admin and the director only. */
  canViewReports: boolean;
}

interface AdminPortalViewProps {
  activeSection: AdminNavSection;
  onNavigate: (section: AdminNavSection) => void;
  permissions: AdminPermissions;
  /** Employee id of the signed-in user (cannot evaluate themselves). */
  selfEmployeeId: string | null;
  /** The signed-in user's own card (home page profile strip), null when not linked. */
  selfEmployee: Employee | null;
  /** Opens the signed-in user's own profile form. */
  onOpenEditProfile: (emp: Employee) => void;
  /** The signed-in account (profile strip for accounts without an employee card too). */
  account: AccountInfo;
  /** May open Sozlamalar (shown on the profile strip of an account without a card). */
  canOpenSettings: boolean;
  /** Beside the rating chart: the person's daily sheet, or HR's overview of everyone's. */
  dailySide: React.ReactNode;
  employees: Employee[];
  dismissed: Employee[];
  departments: ApiDepartment[];
  /** Branches, in their set order (org chart groups people by branch inside a department). */
  branches: ApiBranch[];
  documents: HrDocument[];
  certificates: Certificate[];
  leaveRequests: LeaveRequest[];
  courses: TrainingCourse[];
  announcements: Announcement[];
  onOpenAddEmployee: () => void;
  onOpenEditEmployee: (emp: Employee) => void;
  onOpenViewEmployee: (emp: Employee) => void;
  onArchiveEmployee: (emp: Employee) => void;
  onRestoreEmployee: (emp: Employee) => Promise<void>;
  onOpenAddDocument: () => void;
  onUpdateDocumentStatus: (docId: string, status: ApprovalStatus) => Promise<void>;
  /** HR or the department head deletes a wrong document; the employee uploads it again. */
  onDeleteDocument: (docId: string, reason: string) => Promise<void>;
  onOpenAddCertificate: () => void;
  /** Approving takes the points it earns (2-5). */
  onUpdateCertificateStatus: (certId: string, status: ApprovalStatus, points?: number) => Promise<void>;
  onUpdateLeaveStatus: (reqId: string, status: ApprovalStatus) => Promise<void>;
  onOpenAddCourse: () => void;
  onOpenAssignCourse: (course: TrainingCourse) => void;
  onOpenAddAnnouncement: () => void;
  onNotify: (msg: string) => void;
  settingsView: React.ReactNode;
  onReload: () => Promise<void>;
}

type RoleFilterTab = 'all' | 'heads' | 'specialists' | 'archive';

/**
 * One tile per employee with how many records they have (and how many wait for HR);
 * clicking a tile opens that employee's records in a dialog. Used for documents and
 * certificates.
 */
function EmployeeRecordsBrowser<T extends { id: string; employeeId: string }>({
  employees,
  records,
  isPending,
  unit,
  emptyText,
  renderRecord,
  canEdit,
  onEdit,
}: {
  employees: Employee[];
  records: T[];
  isPending: (r: T) => boolean;
  unit: string;
  emptyText: string;
  renderRecord: (r: T) => React.ReactNode;
  /** Whether the viewer may edit this employee's card (HR, or the head for their staff). */
  canEdit?: (emp: Employee) => boolean;
  onEdit?: (emp: Employee) => void;
}) {
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenId(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openId]);

  const q = search.trim().toLowerCase();
  const people = employees
    .filter((emp) => !q || emp.fullName.toLowerCase().includes(q))
    .map((emp) => {
      const mine = records.filter((r) => r.employeeId === emp.id);
      return { emp, mine, pending: mine.filter(isPending).length };
    })
    .sort((a, b) => b.pending - a.pending || a.emp.fullName.localeCompare(b.emp.fullName));
  const open = openId ? employees.find((emp) => emp.id === openId) ?? null : null;
  const openRecords = open ? records.filter((r) => r.employeeId === open.id) : [];

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="search"
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 sm:w-80"
          placeholder="Xodimni qidirish..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Xodimni qidirish"
        />
        <p className="text-xs text-slate-500 self-center">
          Jami {records.length} ta {unit} · tasdiq kutayotgani {records.filter(isPending).length} ta
        </p>
      </div>

      <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {people.length === 0 && <li className="text-sm text-slate-500">Xodim topilmadi.</li>}
        {people.map(({ emp, mine, pending }) => (
          <li key={emp.id}>
            <button
              type="button"
              onClick={() => setOpenId(emp.id)}
              className={`w-full text-left rounded-2xl p-4 flex items-center gap-3 cursor-pointer ${
                pending > 0
                  ? 'hr-attention bg-red-50 border-2 border-red-400 hover:bg-red-100/70'
                  : 'bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40'
              }`}
              aria-label={pending > 0 ? `${emp.fullName}: ${pending} ta ${unit} tasdiq kutmoqda` : undefined}
            >
              <span className="relative shrink-0">
                <EmployeeAvatar fullName={emp.fullName} gender={emp.gender} tone={emp.avatarTone} photoUrl={emp.photoUrl} size="md" zoomable />
                {pending > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-5 min-w-5" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 motion-safe:animate-ping" />
                    <span className="relative inline-flex items-center justify-center h-5 min-w-5 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold">
                      {pending}
                    </span>
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-slate-900 truncate">{emp.fullName}</span>
                <span className="block text-xs text-slate-500 truncate">{[emp.position, emp.department].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm font-bold tabular-nums text-slate-900">{mine.length}</span>
                <span className="block text-[11px] text-slate-500">{unit}</span>
                {pending > 0 && (
                  <span className="mt-1 inline-block px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[11px] font-semibold">Yangi: {pending} ta kutmoqda</span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`${open.fullName}: ${unit}lar`}>
          <button type="button" className="absolute inset-0 bg-slate-900/50 cursor-default" onClick={() => setOpenId(null)} aria-label="Yopish" />
          <div className="relative w-full max-w-3xl max-h-[85vh] flex flex-col bg-slate-50 rounded-2xl shadow-xl overflow-hidden">
            <div className="flex items-center gap-3 p-4 bg-white border-b border-slate-200">
              <EmployeeAvatar fullName={open.fullName} gender={open.gender} tone={open.avatarTone} photoUrl={open.photoUrl} size="md" zoomable />
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-bold text-slate-900 truncate">{open.fullName}</h2>
                <p className="text-xs text-slate-500 truncate">
                  {[open.position, open.department].filter(Boolean).join(' · ')} · {openRecords.length} ta {unit}
                </p>
              </div>
              {onEdit && canEdit?.(open) && (
                <button
                  type="button"
                  onClick={() => {
                    setOpenId(null);
                    onEdit(open);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Kartochkani tahrirlash
                </button>
              )}
              <button type="button" onClick={() => setOpenId(null)} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer" aria-label="Yopish">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3">
              {openRecords.length === 0 ? (
                <p className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">{emptyText}</p>
              ) : (
                openRecords.map((r) => <React.Fragment key={r.id}>{renderRecord(r)}</React.Fragment>)
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Approve a certificate with the points it earns: 2, 3, 4 or 5. */
const CertificateApprove: React.FC<{ onApprove: (points: number) => void }> = ({ onApprove }) => {
  const [points, setPoints] = useState(5);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="inline-flex rounded-lg border border-slate-200 p-0.5" role="radiogroup" aria-label="Sertifikat uchun ball">
        {[2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={points === n}
            onClick={() => setPoints(n)}
            className={`w-8 py-1 text-xs font-bold tabular-nums rounded-md cursor-pointer ${points === n ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            {n}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onApprove(points)}
        className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
      >
        Tasdiqlash (+{points} ball)
      </button>
    </div>
  );
};

export const AdminPortalView: React.FC<AdminPortalViewProps> = ({
  activeSection,
  onNavigate,
  permissions,
  selfEmployeeId,
  selfEmployee,
  onOpenEditProfile,
  account,
  canOpenSettings,
  dailySide,
  employees,
  dismissed,
  departments,
  branches,
  documents,
  certificates,
  leaveRequests,
  courses,
  announcements,
  onOpenAddEmployee,
  onOpenEditEmployee,
  onOpenViewEmployee,
  onArchiveEmployee,
  onRestoreEmployee,
  onOpenAddDocument,
  onUpdateDocumentStatus,
  onDeleteDocument,
  onOpenAddCertificate,
  onUpdateCertificateStatus,
  onUpdateLeaveStatus,
  onOpenAddCourse,
  onOpenAssignCourse,
  onOpenAddAnnouncement,
  onNotify,
  settingsView,
  onReload,
}) => {
  const { canManage, canSubmitRecords, canReviewLeave, canReview, canEditStaff } = permissions;
  const [roleTab, setRoleTab] = useState<RoleFilterTab>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [selectedDept, setSelectedDept] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedRequests, setExpandedRequests] = useState<Set<string>>(() => new Set());
  const [requestFilter, setRequestFilter] = useState<'all' | 'absence' | 'other'>('all');
  // Heads per department for the org chart (a head given several departments heads each).
  const [orgHeads, setOrgHeads] = useState<OrgHead[]>([]);
  useEffect(() => {
    if (activeSection !== 'org_structure') return;
    api.get<OrgHead[]>('/api/org/heads').then(setOrgHeads).catch(() => setOrgHeads([]));
  }, [activeSection, departments]);
  const toggleRequest = (id: string) =>
    setExpandedRequests((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const pageSize = 8;

  const combinedQuery = localSearch.trim().toLowerCase();

  // The staff list is a points ranking: the director and the founder are not in it.
  const isLeadership = (emp: Employee) =>
    emp.raw.account?.role === 'founder' || emp.raw.account?.role === 'director' || emp.raw.positionLevel === 'director';
  const byPoints = (a: Employee, b: Employee) => (b.points ?? -1) - (a.points ?? -1) || a.fullName.localeCompare(b.fullName);

  const filteredEmployees = useMemo(() => {
    const archive = roleTab === 'archive';
    const source = archive ? dismissed : employees.filter((e) => !isLeadership(e));
    const list = source.filter((emp) => {
      if (roleTab === 'heads' && emp.roleCategory !== 'Boshliq') return false;
      if (
        roleTab === 'specialists' &&
        emp.roleCategory !== 'Bosh mutaxassis' &&
        emp.roleCategory !== 'Mutaxassis' &&
        emp.roleCategory !== 'Stajyor'
      ) {
        return false;
      }
      if (selectedDept !== 'ALL' && emp.department !== selectedDept) return false;
      if (combinedQuery) {
        const hay = `${emp.fullName} ${emp.position} ${emp.department} ${emp.roleCategory}`.toLowerCase();
        if (!hay.includes(combinedQuery)) return false;
      }
      return true;
    });
    return archive ? list : [...list].sort(byPoints);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employees, dismissed, roleTab, selectedDept, combinedQuery]);

  /** Place in the whole company by points (equal points: by name, no shared places); not in the archive. */
  const placeOf = useMemo(() => {
    const ranked = employees.filter((e) => !isLeadership(e)).sort(byPoints);
    const places = new Map<string, number>();
    ranked.forEach((e, i) => places.set(e.id, i + 1));
    return places;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employees]);

  const totalPages = Math.max(1, Math.ceil(filteredEmployees.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedEmployees = filteredEmployees.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  const managementCount = employees.filter(
    (e) => e.roleCategory === 'Direktor' || e.roleCategory === 'Boshliq'
  ).length;

  const uniqueDeptsCount = departments.length;
  const today = todayIso();
  const recentHiresCount = employees.filter((e) => daysUntil(e.raw.hireDate, today) >= -90).length;
  const activeCount = employees.filter((e) => e.raw.status === 'active').length;
  const upcomingBirthdays = employees
    .flatMap((e) => (e.raw.birthDate ? [{ emp: e, days: daysUntilBirthday(e.raw.birthDate, today) }] : []))
    .filter((b) => b.days <= 30)
    .sort((a, b) => a.days - b.days)
    .slice(0, 6);

  const pendingCerts = certificates.filter((c) => c.approvalStatus === 'Kutilmoqda');
  const pendingDocs = documents.filter((d) => d.verificationStatus === 'Kutilmoqda');
  const pendingLeaves = leaveRequests.filter((l) => l.requestStatus === 'Kutilmoqda');

  const renderStatusText = (status: string) => {
    if (status === 'Faol' || status === 'Tasdiqlangan' || status === 'Yakunlangan') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{status}</span>
        </span>
      );
    }
    if (status === 'Kutilmoqda' || status === "Ta'tilda" || status === 'Sinov muddatida' || status === 'Rejalashtirilgan') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>{status}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  };

  const renderEmployeesTableCard = () => (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="p-5 border-b border-slate-200 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-2">
            <h2 className="text-lg font-bold text-slate-900">Xodimlar ro&apos;yxati</h2>
            {/* Interactive segmented filter tabs */}
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'Barchasi' },
                  { id: 'heads', label: 'Boshliqlar' },
                  { id: 'specialists', label: 'Xodimlar' },
                  ...(canManage ? [{ id: 'archive', label: `Arxiv (${dismissed.length})` }] : []),
                ] as { id: RoleFilterTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setRoleTab(tab.id);
                    setCurrentPage(1);
                  }}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    roleTab === tab.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={localSearch}
                onChange={(e) => {
                  setLocalSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Xodimni qidirish..."
                className="pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 w-52"
              />
            </div>

            <select
              value={selectedDept}
              onChange={(e) => {
                setSelectedDept(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Bo'lim bo'yicha saralash"
              className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
            >
              <option value="ALL">Barcha bo&apos;limlar</option>
              {departments
                // A department head sees only the departments of the staff they look after.
                .filter((dept) => canManage || employees.some((emp) => emp.raw.departmentId === dept.id))
                .map((dept) => (
                  <option key={dept.id} value={dept.name}>
                    {dept.name}
                  </option>
                ))}
            </select>

            {canManage && (
              <button
                type="button"
                onClick={onOpenAddEmployee}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Yangi xodim
              </button>
            )}
          </div>
        </div>
      </div>

      {paginatedEmployees.length === 0 ? (
        <div className="p-10 text-center space-y-3">
          <p className="text-sm font-medium text-slate-700">
            Tanlangan qidiruv yoki filtr bo&apos;yicha xodim topilmadi.
          </p>
          <button
            type="button"
            onClick={() => {
              setRoleTab('all');
              setSelectedDept('ALL');
              setLocalSearch('');
            }}
            className="px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 cursor-pointer"
          >
            Filtrlarni tozalash
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                <th className="py-3 pl-4 pr-2 w-14">{roleTab === 'archive' ? '№' : "O'rin"}</th>
                <th className="py-3 px-2.5">F.I.Sh.</th>
                <th className="py-3 px-2.5">Lavozimi</th>
                <th className="py-3 px-2.5">Bo&apos;limi</th>
                <th className="py-3 px-2.5 text-right">Tug&apos;ilgan sana</th>
                <th className="py-3 px-2.5">Ishga kirgan / staj</th>
                <th className="py-3 px-2.5 text-right">Sertifikat / reyting</th>
                <th className="py-3 px-2.5">Holati</th>
                <th className="py-3 pl-2.5 pr-4 text-right">Amallar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {paginatedEmployees.map((emp, idx) => {
                const rowNumber = (safePage - 1) * pageSize + idx + 1;
                const place = roleTab === 'archive' ? null : placeOf.get(emp.id) ?? null;
                const medal = place === 1 ? '🥇' : place === 2 ? '🥈' : place === 3 ? '🥉' : null;
                return (
                  <tr
                    key={emp.id}
                    className="hover:bg-slate-50/80 transition-colors group"
                  >
                    <td className="py-3 pl-4 pr-2 text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                      {place === null ? (
                        rowNumber
                      ) : medal ? (
                        <span className="inline-flex items-center gap-0.5 font-bold text-slate-900" title={`${place}-o'rin`}>
                          <span className="text-base leading-none" aria-hidden="true">{medal}</span>
                          {place}
                        </span>
                      ) : (
                        <span title={`${place}-o'rin`}>{place}</span>
                      )}
                    </td>
                    <td className="py-3 px-2.5">
                      <button
                        type="button"
                        onClick={() => onOpenViewEmployee(emp)}
                        className="flex items-center gap-3 text-left cursor-pointer"
                      >
                        <EmployeeAvatar
                          fullName={emp.fullName}
                          gender={emp.gender}
                          tone={emp.avatarTone} photoUrl={emp.photoUrl}
                          size="sm"
                        />
                        <div>
                          <div className="font-semibold text-slate-900 group-hover:text-blue-600 transition-colors">
                            {emp.fullName}
                          </div>
                          <div className="text-xs text-slate-500">
                            {emp.roleCategory}
                            {emp.incompleteFields.length > 0 && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 font-semibold">To&apos;ldirilmagan</span>
                            )}
                          </div>
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-2.5 text-slate-700">{emp.position}</td>
                    <td className="py-3 px-2.5 text-slate-600">{emp.department}</td>
                    <td className="py-3 px-2.5 text-right text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {emp.birthDateLabel}
                    </td>
                    <td className="py-3 px-2.5 text-xs text-slate-600 whitespace-nowrap">
                      <div className="tabular-nums">{emp.hireDate}</div>
                      <div className="text-slate-400">{emp.tenureLabel}</div>
                    </td>
                    <td className="py-3 px-2.5 text-right text-xs font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {emp.certificatesCount} · <span className="font-bold text-slate-900">{emp.points !== null ? `${emp.points} ball` : '—'}</span>
                    </td>
                    <td className="py-3 px-2.5">{renderStatusText(emp.status)}</td>
                    <td className="py-3 pl-2.5 pr-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenViewEmployee(emp)}
                          title="Kartochkani ko'rish"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {(canManage || (canEditStaff && emp.id !== selfEmployeeId && emp.raw.status !== 'dismissed')) && (
                          <button
                            type="button"
                            onClick={() => onOpenEditEmployee(emp)}
                            title="Tahrirlash"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        {canManage && emp.raw.status !== 'dismissed' && (
                          <button
                            type="button"
                            onClick={() => onArchiveEmployee(emp)}
                            title="Arxivga o'tkazish"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Archive className="w-4 h-4" />
                          </button>
                        )}
                        {canManage && emp.raw.status === 'dismissed' && (
                          <button
                            type="button"
                            onClick={() => void onRestoreEmployee(emp)}
                            title="Arxivdan qaytarish"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                          >
                            <ArchiveRestore className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Footer Pagination */}
      <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-between gap-4 text-xs text-slate-600">
        <div>
          Jami: <strong className="font-mono tabular-nums text-slate-900">{filteredEmployees.length}</strong> ta xodim
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            aria-label="Oldingi sahifa"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
            <button
              key={pageNum}
              type="button"
              onClick={() => setCurrentPage(pageNum)}
              className={`w-7 h-7 rounded-lg font-mono tabular-nums font-semibold transition-colors cursor-pointer ${
                pageNum === safePage
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {pageNum}
            </button>
          ))}
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            aria-label="Keyingi sahifa"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  // 1 & 2. Bosh sahifa / Xodimlar
  // Xodimlar: the list alone at full width (the dashboard side widgets squeezed the table).
  if (activeSection === 'employees') {
    return <div className="space-y-6">{renderEmployeesTableCard()}</div>;
  }

  if (activeSection === 'dashboard') {
    return (
      <div className="space-y-6">
        {/* The signed-in person's profile, a slim strip; then the points standings. */}
        <ProfileStrip
          employee={selfEmployee}
          account={account}
          onEdit={onOpenEditProfile}
          onOpenSettings={canOpenSettings ? () => onNavigate('settings') : undefined}
        />
        <RatingOverview
          onOpenEmployee={(id) => {
            const emp = employees.find((x) => x.raw.id === id);
            if (emp) onOpenViewEmployee(emp);
          }}
          side={dailySide}
        />
        <div>
          {/* KPI Strip */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {/* 4 KPI Metrics separated by clean hairline dividers (Zero nested cards) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 bg-white">
              <div className="p-5 space-y-1">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Jami xodimlar</span>
                  <Users className="w-4 h-4 text-blue-600 shrink-0" />
                </div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {employees.length}
                </div>
                <div className="text-xs text-emerald-700 font-medium tabular-nums">
                  Faol: {activeCount}
                </div>
              </div>

              <div className="p-5 space-y-1">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Boshqaruv xodimlari</span>
                  <Briefcase className="w-4 h-4 text-emerald-600 shrink-0" />
                </div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {managementCount}
                </div>
                <div className="text-xs text-emerald-700 font-medium tabular-nums">
                  ↑ Direktor va boshliqlar
                </div>
              </div>

              <div className="p-5 space-y-1">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Bo&apos;limlar</span>
                  <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
                </div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {uniqueDeptsCount}
                </div>
                <div className="text-xs text-slate-500">Faol bo&apos;limlar</div>
              </div>

              <div className="p-5 space-y-1">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Yangi qabul qilinganlar</span>
                  <TrendingUp className="w-4 h-4 text-amber-600 shrink-0" />
                </div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {recentHiresCount}
                </div>
                <div className="text-xs text-slate-500">So&apos;nggi davr ichida</div>
              </div>
            </div>
          </section>
        </div>

        {/* The staff list has its own section (Xodimlar); these cards sit in a row here. */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-start">
          <TodayAttendanceCard onOpen={() => onNavigate('attendance')} />

          {/* Tug'ilgan kunlar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Calendar className="w-5 h-5 text-blue-600 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">Tug&apos;ilgan kunlar</h3>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {upcomingBirthdays.length === 0 && (
                <p className="text-sm text-slate-500">Yaqin 30 kunda tug&apos;ilgan kun yo&apos;q.</p>
              )}
              {upcomingBirthdays.map(({ emp, days }) => (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => onOpenViewEmployee(emp)}
                  className="w-full py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <EmployeeAvatar fullName={emp.fullName} gender={emp.gender} tone={emp.avatarTone} photoUrl={emp.photoUrl} size="sm" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{emp.fullName}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {formatDayMonthUz(emp.raw.birthDate ?? '')} · {daysLeftLabel(days)}
                      </div>
                    </div>
                  </div>
                  {days <= 1 && <Gift className="w-4 h-4 text-blue-600 shrink-0" />}
                </button>
              ))}
            </div>
          </div>

          {/* Tezkor amallar */}
          {canManage && (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-base font-bold text-slate-900">Tezkor amallar</h3>
            <div className="divide-y divide-slate-100 text-sm">
              <button
                type="button"
                onClick={onOpenAddEmployee}
                className="w-full py-2.5 flex items-center gap-3 text-slate-700 hover:text-blue-600 transition-colors text-left cursor-pointer"
              >
                <UserPlus className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="font-medium">Yangi xodim qo&apos;shish</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('employees')}
                className="w-full py-2.5 flex items-center gap-3 text-slate-700 hover:text-blue-600 transition-colors text-left cursor-pointer"
              >
                <Edit3 className="w-4 h-4 text-teal-600 shrink-0" />
                <span className="font-medium">Xodim ma&apos;lumotini tahrirlash</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('certificates')}
                className="w-full py-2.5 flex items-center justify-between gap-3 text-slate-700 hover:text-blue-600 transition-colors text-left cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Award className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-medium">Sertifikatlarni tasdiqlash</span>
                </span>
                <span className="text-xs font-mono tabular-nums text-amber-700">
                  {pendingCerts.length} ta
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenAddDocument}
                className="w-full py-2.5 flex items-center gap-3 text-slate-700 hover:text-blue-600 transition-colors text-left cursor-pointer"
              >
                <FileUp className="w-4 h-4 text-indigo-600 shrink-0" />
                <span className="font-medium">Hujjat yuklash</span>
              </button>
              {permissions.canViewReports && (
                <button
                  type="button"
                  onClick={() => onNavigate('reports')}
                  className="w-full py-2.5 flex items-center gap-3 text-slate-700 hover:text-blue-600 transition-colors text-left cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-slate-700 shrink-0" />
                  <span className="font-medium">Hisobotlar (Excel / PDF)</span>
                </button>
              )}
            </div>
          </div>
          )}

          {/* Eslatmalar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Bell className="w-5 h-5 text-indigo-600 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">Eslatmalar</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('management')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                Barchasi <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-sm">
              <button
                type="button"
                onClick={() => onNavigate('certificates')}
                className="w-full py-2.5 first:pt-0 text-left hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                <div className="font-medium text-slate-900 tabular-nums">
                  {pendingCerts.length} ta sertifikat tasdiqlash kutilmoqda
                </div>
                <div className="text-xs text-slate-500">Bugun · Sertifikatlar bo&apos;limi</div>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('management')}
                className="w-full py-2.5 text-left hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                <div className="font-medium text-slate-900 tabular-nums">
                  {pendingLeaves.length} ta ariza ko&apos;rib chiqilmoqda
                </div>
                <div className="text-xs text-slate-500">Boshqaruv tasdig&apos;i kutilmoqda</div>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('documents')}
                className="w-full py-2.5 last:pb-0 text-left hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                <div className="font-medium text-slate-900 tabular-nums">
                  {pendingDocs.length} ta yangi yuklangan rasmiy hujjat
                </div>
                <div className="text-xs text-slate-500">Hujjatlar arxivi tekshiruvi</div>
              </button>
            </div>
          </div>

          {/* HR bo'limi uchun maslahat */}
          <div className="bg-blue-50/70 border border-blue-200/80 rounded-2xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-blue-800 font-bold text-sm">
              <Lightbulb className="w-4 h-4 shrink-0" />
              <span>HR bo&apos;limi uchun maslahat</span>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              Xodimlarning sertifikatlarini muntazam yangilab turing va ball reytingini faol yuriting: ish sifati, intizom, rahbar bahosi va boshqa mezonlar bo'yicha ball bering. Bu jamoa motivatsiyasini sezilarli oshiradi.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('points')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
            >
              Reyting paneliga o&apos;tish <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. Tashkiliy tuzilma (Org Structure)
  if (activeSection === 'org_structure') {
    // The founder stands above the director; neither is listed inside a department.
    const founder = employees.find((e) => e.raw.account?.role === 'founder') ?? null;
    const director = employees.find((e) => e.raw.positionLevel === 'director' && e !== founder);
    const top = (e: Employee) => e === director || e === founder;
    // The department head is listed first, the rest by points (highest first).
    const orderMembers = (list: Employee[], headId: number | null) =>
      [...list].sort((a, b) => {
        const ah = a.raw.id === headId ? 0 : 1;
        const bh = b.raw.id === headId ? 0 : 1;
        if (ah !== bh) return ah - bh;
        return (b.points ?? -1) - (a.points ?? -1) || a.fullName.localeCompare(b.fullName);
      });
    const byId = new Map(employees.map((e) => [e.raw.id, e]));
    // Inside a department: people grouped by branch, in the branches' own order.
    const branchOrder = new Map(branches.map((b, i) => [b.name, i]));
    const byBranch = (list: Employee[]) => {
      const groups = new Map<string, Employee[]>();
      for (const m of list) {
        const name = m.branch ?? 'Filial belgilanmagan';
        groups.set(name, [...(groups.get(name) ?? []), m]);
      }
      return [...groups.entries()]
        .map(([name, people]) => ({ name, people }))
        .sort((a, b) => (branchOrder.get(a.name) ?? 99) - (branchOrder.get(b.name) ?? 99));
    };
    const headsOf = (deptId: number) => orgHeads.filter((h) => h.departmentId === deptId);
    const deptGroups = [
      ...departments.map((dept) => {
        const heads = headsOf(dept.id);
        const headIds = new Set(heads.map((h) => h.employeeId));
        return {
          key: String(dept.id),
          department: dept.name,
          headId: dept.headEmployeeId,
          heads,
          members: orderMembers(
            employees.filter((e) => e.raw.departmentId === dept.id && !top(e) && !headIds.has(e.raw.id)),
            dept.headEmployeeId
          ),
          headName: heads.length ? heads.map((h) => h.fullName).join(', ') : dept.headName,
        };
      }),
      {
        key: 'none',
        department: "Bo'limga biriktirilmagan",
        headId: null as number | null,
        heads: [] as OrgHead[],
        members: orderMembers(employees.filter((e) => e.raw.departmentId === null && !top(e)), null),
        headName: null as string | null,
      },
    ]
      .filter((g) => g.members.length > 0 || g.key !== 'none')
      .map((g) => ({ ...g, totalPoints: g.members.reduce((sum, m) => sum + (m.points ?? 0), 0) }));

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Tashkiliy tuzilma</h1>
            <p className="text-sm text-slate-600">
              Kompaniya boshqaruv ierarxiyasi, bo&apos;lim boshliqlari va shtat taqsimoti
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Building2 className="w-4 h-4" />
              Bo&apos;lim va lavozimlarni boshqarish
            </button>
          )}
        </div>

        {/* Executive Root Node */}
        {founder && (
          <button
            type="button"
            onClick={() => onOpenViewEmployee(founder)}
            className="w-full bg-white border-2 border-blue-200 rounded-2xl p-6 flex flex-col items-center text-center space-y-2 max-w-md mx-auto cursor-pointer hover:border-blue-400"
          >
            <EmployeeAvatar
              fullName={founder.fullName}
              gender={founder.gender}
              tone={founder.avatarTone} photoUrl={founder.photoUrl}
              size="lg"
            />
            <div className="text-base font-bold text-slate-900">{founder.fullName}</div>
            <div className="text-xs text-blue-700 font-semibold">Ta&apos;sischi</div>
            <div className="text-xs text-slate-500">Barcha bo&apos;lim boshliqlarining rahbari</div>
          </button>
        )}
        {director && (
          <button
            type="button"
            onClick={() => onOpenViewEmployee(director)}
            className="w-full bg-white border border-slate-200 rounded-2xl p-6 flex flex-col items-center text-center space-y-2 max-w-md mx-auto cursor-pointer hover:border-blue-400"
          >
            <EmployeeAvatar
              fullName={director.fullName}
              gender={director.gender}
              tone={director.avatarTone} photoUrl={director.photoUrl}
              size="lg"
            />
            <div className="text-base font-bold text-slate-900">{director.fullName}</div>
            <div className="text-xs text-blue-700 font-semibold">{director.position}</div>
            <div className="text-xs text-slate-500">
              Staj: {director.tenureLabel}
            </div>
          </button>
        )}

        {/* Departments Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {deptGroups.map((group) => (
            <div
              key={group.key}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">{group.department}</h3>
                  <p className="text-xs text-slate-500">
                    Rahbar: {group.headName ?? 'Tayinlanmagan'}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-mono tabular-nums font-bold text-blue-600">
                    {group.totalPoints} ball
                  </div>
                  <div className="text-xs tabular-nums text-slate-500">{group.members.length} nafar</div>
                </div>
              </div>

              {group.heads.length > 0 && (
                <div className="space-y-1.5">
                  {group.heads.map((h) => {
                    const he = byId.get(h.employeeId);
                    return (
                      <button
                        key={h.employeeId}
                        type="button"
                        onClick={() => he && onOpenViewEmployee(he)}
                        className="w-full flex items-center gap-2.5 p-2 rounded-lg bg-blue-50 border border-blue-100 text-left hover:border-blue-300 cursor-pointer"
                      >
                        <EmployeeAvatar
                          fullName={h.fullName}
                          gender={he?.gender ?? 'Erkak'}
                          tone={he?.avatarTone ?? 'blue'}
                          photoUrl={he?.photoUrl ?? null}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">{h.fullName}</div>
                          <div className="text-xs font-semibold text-blue-700 truncate">
                            Bo&apos;lim boshlig&apos;i{h.branchName ? ` · ${h.branchName}` : ''}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="space-y-3">
                {byBranch(group.members).map((bg) => (
                <div key={bg.name}>
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-400 pb-1.5 mb-1 border-b border-dashed border-slate-200">
                  <span>{bg.name}</span>
                  <span className="tabular-nums">{bg.people.length}</span>
                </div>
                <div className="divide-y divide-slate-100">
                {bg.people.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOpenViewEmployee(m)}
                    className={`py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2 text-left hover:text-blue-600 transition-colors cursor-pointer ${
                      m.raw.id === group.headId ? 'bg-blue-50/60 -mx-2 px-2 w-[calc(100%+1rem)] rounded-lg first:pt-2.5 last:pb-2.5' : 'w-full'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <EmployeeAvatar
                        fullName={m.fullName}
                        gender={m.gender}
                        tone={m.avatarTone} photoUrl={m.photoUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 truncate">
                          {m.fullName}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {m.raw.id === group.headId && (
                            <span className="font-semibold text-blue-700">Bo&apos;lim boshlig&apos;i · </span>
                          )}
                          {m.position}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                      {m.points !== null ? `${m.points} ball` : '—'}
                    </span>
                  </button>
                ))}
                </div>
                </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 4. Boshqaruv (Leave Requests & Workforce Control)
  if (activeSection === 'management') {
    // Requests waiting for HR come first and glow red until approved or rejected.
    const shownRequests = leaveRequests
      .filter((r) => (requestFilter === 'all' ? true : requestFilter === 'absence' ? r.isAbsence : !r.isAbsence))
      .map((r, i) => ({ r, i }))
      .sort((a, b) => Number(b.r.requestStatus === 'Kutilmoqda') - Number(a.r.requestStatus === 'Kutilmoqda') || a.i - b.i)
      .map(({ r }) => r);
    const pendingRequests = leaveRequests.filter((r) => r.requestStatus === 'Kutilmoqda').length;
    const pendingPill =
      pendingRequests > 0 ? (
        <span
          className="inline-flex items-center justify-center min-w-6 h-6 px-2 rounded-full bg-red-600 text-white text-xs font-bold align-middle"
          title="HR tasdiqlashini kutayotgan arizalar"
        >
          {pendingRequests} ta kutilmoqda
        </span>
      ) : null;
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex flex-wrap items-center gap-3">Arizalar {pendingPill}</h1>
            <p className="text-sm text-slate-600">
              Xodimlar yozgan ta&apos;til, xizmat safari, kasallik varaqasi va boshqa arizalarni ko&apos;rib chiqish
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              downloadEmployeesCsv(employees);
              onNotify("Boshqaruv yig'ma hisoboti yuklab olindi.");
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Hisobotni yuklab olish (CSV)
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              Kelib tushgan arizalar
              {pendingRequests > 0 && (
                <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold" aria-label={`${pendingRequests} ta kutilmoqda`}>
                  {pendingRequests}
                </span>
              )}
            </h2>
            <div className="flex items-center gap-3">
              <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs">
                {([['all', 'Barchasi'], ['absence', "Ta'til va safar"], ['other', 'Boshqa arizalar']] as const).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setRequestFilter(k)}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${requestFilter === k ? 'bg-blue-600 text-white font-semibold' : 'text-slate-600 hover:bg-slate-50'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-slate-500 tabular-nums">Jami: {shownRequests.length} ta ariza</span>
            </div>
          </div>

          {shownRequests.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Hozircha arizalar yo&apos;q.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Xodim</th>
                    <th className="py-3 px-4">Ariza turi</th>
                    <th className="py-3 px-4">Muddat</th>
                    <th className="py-3 px-4 text-right">Kunlar</th>
                    <th className="py-3 px-4">Izoh / matn</th>
                    <th className="py-3 px-4">Hujjat</th>
                    <th className="py-3 px-4">Holati</th>
                    <th className="py-3 px-5 text-right">Qaror</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {shownRequests.map((req) => (
                    <tr key={req.id} className={req.requestStatus === 'Kutilmoqda' ? 'hr-attention-row' : 'hover:bg-slate-50/70'}>
                      <td className="py-3.5 px-5 font-semibold text-slate-900">
                        {(() => {
                          const who = employees.find((e) => e.id === req.employeeId);
                          const waiting = req.requestStatus === 'Kutilmoqda';
                          return (
                            <span className="flex items-center gap-2.5">
                              <span className="relative shrink-0">
                                {who ? (
                                  <EmployeeAvatar fullName={who.fullName} gender={who.gender} tone={who.avatarTone} photoUrl={who.photoUrl} size="sm" />
                                ) : null}
                                {waiting && (
                                  <span className="absolute -top-1 -right-1 flex h-3 w-3" aria-hidden="true">
                                    <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 motion-safe:animate-ping" />
                                    <span className="relative inline-flex h-3 w-3 rounded-full bg-red-600" />
                                  </span>
                                )}
                              </span>
                              <span className="min-w-0">
                                <span className="block">{req.employeeName}</span>
                                {waiting && (
                                  <span className="mt-0.5 inline-block px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-semibold">
                                    Yangi — javob kutmoqda
                                  </span>
                                )}
                              </span>
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-3.5 px-4 text-slate-700">{req.leaveType}</td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {req.isAbsence ? `${req.startDate} → ${req.endDate}` : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {req.daysCount !== null ? `${req.daysCount} kun` : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 max-w-xs align-top">
                        <button
                          type="button"
                          onClick={() => toggleRequest(req.id)}
                          title={expandedRequests.has(req.id) ? "Yig'ish" : "To'liq ko'rish"}
                          aria-expanded={expandedRequests.has(req.id)}
                          className="w-full text-left cursor-pointer hover:text-slate-900"
                        >
                          {req.subject && <span className="block font-semibold text-slate-800">{req.subject}</span>}
                          <span className={expandedRequests.has(req.id) ? 'block whitespace-pre-wrap break-words' : 'block truncate'}>
                            {req.reason}
                          </span>
                        </button>
                      </td>
                      <td className="py-3.5 px-4">
                        <RecordFileActions record={req} canUpload={canManage} onChanged={onReload} onNotify={onNotify} compact />
                      </td>
                      <td className="py-3.5 px-4">{renderStatusText(req.requestStatus)}</td>
                      <td className="py-3.5 px-5 text-right">
                        {req.requestStatus === 'Kutilmoqda' && canReviewLeave && req.employeeId !== selfEmployeeId ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onUpdateLeaveStatus(req.id, 'Tasdiqlangan')}
                              className="px-3 py-1 text-xs font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700 cursor-pointer"
                            >
                              Tasdiqlash
                            </button>
                            <button
                              type="button"
                              onClick={() => onUpdateLeaveStatus(req.id, 'Rad etilgan')}
                              className="px-3 py-1 text-xs font-medium text-red-700 bg-red-50 rounded-md hover:bg-red-100 cursor-pointer"
                            >
                              Rad etish
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {req.requestStatus === 'Kutilmoqda' ? 'HR qarorini kutmoqda' : "Ko'rib chiqilgan"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5. Hujjatlar (HR Documents Verification & Archive)
  const renderDocCard = (docItem: (typeof documents)[number]) => (
  <div
    key={docItem.id}
    className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row gap-4 justify-between"
  >
    <div className="flex gap-4">
      <DocThumb record={docItem} fallback={<OfficialDocumentPreview category={docItem.category} />} />
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="font-semibold text-blue-700">{docItem.category}</span>
          <span>·</span>
          <span>{docItem.employeeName}</span>
        </div>
        <h3 className="text-base font-bold text-slate-900">{docItem.title}</h3>
        <p className="text-xs text-slate-600">{docItem.issuer}</p>
        <p className="text-xs text-slate-500 tabular-nums">
          Berilgan: {docItem.issuedDate} · Muddati: {docItem.expiryDate}
        </p>
        <div className="pt-1">{renderStatusText(docItem.verificationStatus)}</div>
      </div>
    </div>

    <div className="flex sm:flex-col justify-end gap-2 shrink-0">
      <RecordFileActions record={docItem} canUpload={canManage} onChanged={onReload} onNotify={onNotify} />
      {docItem.verificationStatus === 'Kutilmoqda' && canReview && docItem.employeeId !== selfEmployeeId && (
        <>
          <button
            type="button"
            onClick={() => onUpdateDocumentStatus(docItem.id, 'Tasdiqlangan')}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
          >
            Tasdiqlash
          </button>
          <button
            type="button"
            onClick={() => onUpdateDocumentStatus(docItem.id, 'Rad etilgan')}
            className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 rounded-lg hover:bg-red-100 cursor-pointer"
          >
            Rad etish
          </button>
        </>
      )}
      {(canManage || (canReview && docItem.employeeId !== selfEmployeeId)) && (
        <button
          type="button"
          onClick={() => {
            const reason = window.prompt(
              `«${docItem.title}» (${docItem.employeeName}) hujjatini o'chirasizmi? Skan nusxasi ham o'chadi.\n\nXodimga sababini yozing (masalan: noto'g'ri hujjat, o'qib bo'lmaydi). Xodim hujjatni qayta yuklaydi:`,
              "Noto'g'ri hujjat yuklangan"
            );
            if (reason !== null) void onDeleteDocument(docItem.id, reason.trim());
          }}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 cursor-pointer"
          aria-label={`${docItem.title} hujjatini o'chirish`}
        >
          <Trash2 className="w-3.5 h-3.5" /> O&apos;chirish
        </button>
      )}
    </div>
  </div>
  );

  const canEditCard = (emp: Employee) =>
    emp.raw.status !== 'dismissed' && (canManage || (canEditStaff && emp.id !== selfEmployeeId));

  if (activeSection === 'documents') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Xodimlar rasmiy hujjatlari</h1>
            <p className="text-sm text-slate-600">
              Pasport, diplom, my.mehnat, sudlanmaganlik, narkologiya, ruhiy salomatlik, yashash joyi, tibbiy va harbiy hujjatlar reestri
            </p>
          </div>
          {canSubmitRecords && (
            <button
              type="button"
              onClick={onOpenAddDocument}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileUp className="w-4 h-4" />
              Hujjat qo&apos;shish
            </button>
          )}
        </div>

        {(canManage || canReview) && (
          <RequiredDocsSummary
            version={documents}
            onOpenEmployee={(id) => {
              const emp = employees.find((e) => e.raw.id === id);
              if (emp) onOpenViewEmployee(emp);
            }}
          />
        )}

        <EmployeeRecordsBrowser
          employees={employees}
          records={documents}
          isPending={(d) => d.verificationStatus === 'Kutilmoqda'}
          unit="hujjat"
          emptyText="Bu xodimda hali hujjat yo'q."
          renderRecord={renderDocCard}
          canEdit={canEditCard}
          onEdit={onOpenEditEmployee}
        />
      </div>
    );
  }

  // 6. Sertifikatlar (Certificates Approval)
  if (activeSection === 'certificates') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Malaka sertifikatlari</h1>
            <p className="text-sm text-slate-600">
              Xodimlar taqdim etgan xalqaro va mahalliy sertifikatlarni tasdiqlash hamda ball berish
            </p>
          </div>
          {canSubmitRecords && (
            <button
              type="button"
              onClick={onOpenAddCertificate}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Sertifikat qo&apos;shish
            </button>
          )}
        </div>

        <EmployeeRecordsBrowser
          employees={employees}
          records={certificates}
          isPending={(c) => c.approvalStatus === 'Kutilmoqda'}
          unit="sertifikat"
          emptyText="Bu xodimda hali sertifikat yo'q."
          canEdit={canEditCard}
          onEdit={onOpenEditEmployee}
          renderRecord={(cert) => (
            <div key={cert.id} className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row gap-4 justify-between">
              <div className="space-y-1.5 min-w-0">
                <h3 className="text-base font-bold text-slate-900 break-words">{cert.title}</h3>
                <p className="text-xs text-slate-600">{cert.provider}</p>
                <p className="text-xs text-slate-500 tabular-nums">
                  Berilgan: {cert.issuedDate}
                  {cert.expiryDate ? ` · Muddati: ${cert.expiryDate}` : ''}
                </p>
                {cert.approvalStatus === 'Tasdiqlangan' && cert.scorePoints > 0 && (
                  <p className="text-sm font-semibold font-mono tabular-nums text-blue-700">+{cert.scorePoints} ball</p>
                )}
                <div className="pt-1">{renderStatusText(cert.approvalStatus)}</div>
              </div>
              <div className="flex sm:flex-col justify-end gap-2 shrink-0">
                <RecordFileActions record={cert} canUpload={canManage} onChanged={onReload} onNotify={onNotify} />
                {cert.approvalStatus === 'Kutilmoqda' && canReview && cert.employeeId !== selfEmployeeId && (
                  <>
                    <CertificateApprove onApprove={(points) => onUpdateCertificateStatus(cert.id, 'Tasdiqlangan', points)} />
                    <button
                      type="button"
                      onClick={() => onUpdateCertificateStatus(cert.id, 'Rad etilgan')}
                      className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 rounded-lg hover:bg-red-100 cursor-pointer"
                    >
                      Rad etish
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        />
      </div>
    );
  }

  // 8. Ta'lim va rivojlanish (Learning & Courses)
  if (activeSection === 'learning') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Ta&apos;lim va rivojlanish</h1>
            <p className="text-sm text-slate-600">
              Korporativ onlayn kurslar, treninglar va xodimlarning malaka oshirish rejalari
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={onOpenAddCourse}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <GraduationCap className="w-4 h-4" />
              Yangi kurs qo&apos;shish
            </button>
          )}
        </div>

        {courses.length === 0 && (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            Hozircha kurslar yo&apos;q.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {courses.map((course) => (
            <div
              key={course.id}
              className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{course.category} · {course.durationHours} soat</span>
                  {renderStatusText(course.courseStatus)}
                </div>
                <h3 className="text-base font-bold text-slate-900">{course.title}</h3>
                <p className="text-xs text-slate-600">
                  Trener: {course.instructor} · Muddat: <span className="tabular-nums">{course.deadlineDate}</span>
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-500">
                    Biriktirilgan xodimlar: {course.raw.assignees.length} nafar
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => onOpenAssignCourse(course)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 rounded-md hover:bg-blue-100 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Xodim biriktirish
                    </button>
                  )}
                </div>
                {course.raw.assignees.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {course.raw.assignees.map((a) => (
                      <span key={a.employeeId} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs text-slate-700 bg-slate-100 rounded-full">
                        {a.name}
                        <span className="font-mono tabular-nums text-slate-500">{a.progress}%</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 tabular-nums">
                    Qatnashchilar: {course.enrolledCount} nafar
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    O&apos;rtacha o&apos;zlashtirish: {course.progressPercent}%
                  </span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-transform"
                    style={{ width: `${course.progressPercent}%` }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 9. Ichki kommunikatsiya (Internal Announcements)
  if (activeSection === 'communication') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Ichki kommunikatsiya</h1>
            <p className="text-sm text-slate-600">
              Kompaniya yangiliklari, HR e&apos;lonlari, korporativ tadbirlar va rag&apos;batlantirish xabarlari
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={onOpenAddAnnouncement}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Megaphone className="w-4 h-4" />
              Yangi e&apos;lon joylash
            </button>
          )}
        </div>

        <div className="space-y-4">
          {announcements.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              Hozircha e&apos;lonlar yo&apos;q.
            </div>
          )}
          {announcements.map((ann) => (
            <article
              key={ann.id}
              className="bg-white border border-slate-200 rounded-2xl p-6 space-y-2"
            >
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-blue-700">{ann.category}</span>
                <span>·</span>
                <span className="tabular-nums">{ann.publishDate}</span>
                <span>·</span>
                <span>{ann.authorName}</span>
              </div>
              <h3 className="text-lg font-bold text-slate-900">{ann.title}</h3>
              <p className="text-sm text-slate-600 leading-relaxed">{ann.summary}</p>
            </article>
          ))}
        </div>
      </div>
    );
  }

  // 10. Sozlamalar (HR admin)
  return <>{settingsView}</>;
};
