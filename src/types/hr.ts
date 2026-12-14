/**
 * View-model types used by the portal components. They are built from the API
 * shapes in ./api.ts by src/lib/adapters.ts, with Uzbek display labels.
 */
import type { ApiCourse, ApiEmployee } from './api';

export type PortalMode = 'admin' | 'employee';

export type UiLanguage = 'uz' | 'ru';

export type AdminNavSection =
  | 'dashboard'
  | 'employees'
  | 'recruiting'
  | 'attendance'
  | 'org_structure'
  | 'management'
  | 'documents'
  | 'certificates'
  | 'points'
  | 'tests'
  | 'learning'
  | 'communication'
  | 'reports'
  | 'daily_reports'
  | 'tasks'
  | 'templates'
  | 'settings';

export type EmployeeNavSection =
  | 'home'
  | 'tasks'
  | 'colleagues'
  | 'my_info'
  | 'documents'
  | 'certificates'
  | 'points'
  | 'tests'
  | 'learning'
  | 'position_dept'
  | 'work_leave'
  | 'attendance'
  | 'templates'
  | 'notifications'
  | 'settings';

export type RoleCategory = 'Direktor' | 'Boshliq' | 'Bosh mutaxassis' | 'Mutaxassis' | 'Stajyor';

export type EmployeeStatus = 'Faol' | "Ta'tilda" | 'Sinov muddatida' | "Ishdan bo'shagan";

export type DocumentCategory =
  | 'Pasport'
  | 'Diplom'
  | 'my.mehnat'
  | 'Sudlanmaganlik'
  | 'Narkologiya'
  | 'Ruhiy salomatlik'
  | 'Yashash joyi'
  | 'Tibbiy'
  | 'Harbiy'
  | 'Shartnoma'
  | 'Ishga qabul arizasi'
  | "Ishga qabul buyrug'i"
  | "Ishdan bo'shatish buyrug'i"
  | 'Boshqa';

export type ApprovalStatus = 'Kutilmoqda' | 'Tasdiqlangan' | 'Rad etilgan';

export type LeaveType =
  | "Mehnat ta'tili" | "O'z hisobidan ta'til" | 'Kasallik varaqasi' | 'Xizmat safari'
  | "Ishdan bo'shash" | 'Moddiy yordam' | "Lavozimga o'tkazish" | "Ma'lumotnoma olish" | 'Boshqa ariza';

export interface Employee {
  id: string;
  fullName: string;
  position: string;
  roleCategory: RoleCategory;
  department: string;
  /** Filial (branch) name, or null when not set. */
  branch: string | null;
  birthYear: number | null;
  birthDateLabel: string;
  hireDate: string;
  tenureLabel: string;
  /** For the avatar only; genderLabel says when it is not filled in. */
  gender: 'Erkak' | 'Ayol';
  genderLabel: string;
  /** Fields imported profiles still miss: birth_date, gender, hire_date, name. */
  incompleteFields: string[];
  familyStatus: string;
  previousExperience: string;
  /** Points rating total (no upper limit) and its rank; null until loaded. */
  points: number | null;
  rank: { title: string; badge: string } | null;
  certificatesCount: number;
  vacationDaysLeft: number;
  status: EmployeeStatus;
  avatarTone: string;
  photoUrl: string | null;
  raw: ApiEmployee;
}

/** Attached scan shared by documents, certificates and leave requests. */
export interface RecordFile {
  /** Download URL, or null when nothing is attached. */
  fileUrl: string | null;
  fileName: string | null;
  /** Upload endpoint for this record. */
  uploadUrl: string;
  rawStatus: 'pending' | 'approved' | 'rejected';
  reviewComment: string | null;
}

export interface HrDocument extends RecordFile {
  id: string;
  employeeId: string;
  employeeName: string;
  category: DocumentCategory;
  title: string;
  issuer: string;
  issuedDate: string;
  expiryDate: string;
  verificationStatus: ApprovalStatus;
}

export interface Certificate extends RecordFile {
  id: string;
  employeeId: string;
  employeeName: string;
  title: string;
  provider: string;
  issuedDate: string;
  expiryDate: string;
  scorePoints: number;
  approvalStatus: ApprovalStatus;
}

export interface LeaveRequest extends RecordFile {
  id: string;
  employeeId: string;
  employeeName: string;
  leaveType: LeaveType;
  /** Absence requests have dates; other requests (resignation, aid, ...) do not. */
  isAbsence: boolean;
  startDate: string;
  endDate: string;
  daysCount: number | null;
  subject: string | null;
  reason: string;
  requestStatus: ApprovalStatus;
}

export interface TrainingCourse {
  id: string;
  title: string;
  category: string;
  instructor: string;
  durationHours: number;
  deadlineDate: string;
  /** Viewer's own progress in the employee cabinet; average progress in the admin view. */
  progressPercent: number;
  enrolledCount: number;
  courseStatus: 'Faol' | 'Yakunlangan' | 'Rejalashtirilgan';
  raw: ApiCourse;
}

export interface Announcement {
  id: string;
  title: string;
  summary: string;
  category: 'Yangilik' | "HR e'loni" | 'Korporativ tadbir' | "Rag'batlantirish";
  publishDate: string;
  authorName: string;
}

