/** Shapes returned by the Fastify API (server/src/routes/*). */

export type Role = 'director' | 'hr_admin' | 'dept_head' | 'employee' | 'cashier' | 'founder' | 'intern';

/** Roles with the administrator's rights (HR, director, founder). */
export const isAdminRole = (r: Role): boolean => r === 'hr_admin' || r === 'director' || r === 'founder';
/** Roles with an ordinary employee's access (their own data and direct reports). */
export const isStaffRole = (r: Role): boolean => r === 'employee' || r === 'cashier' || r === 'intern';
export type ApiEmployeeStatus = 'active' | 'on_leave' | 'probation' | 'dismissed';
export type ApiApproval = 'pending' | 'approved' | 'rejected';
export type ApiDocCategory =
  | 'diploma' | 'criminal_record' | 'narcology' | 'contract' | 'application' | 'hiring_order' | 'dismissal_order' | 'other'
  | 'passport' | 'psychiatric' | 'residence' | 'mymehnat' | 'medical' | 'military';

/** A hiring document on the employee's checklist and whether it is handed in. */
export interface RequiredDocItem {
  category: ApiDocCategory;
  label: string;
  status: 'missing' | 'rejected' | 'pending' | 'approved' | 'exempt';
}
export interface RequiredDocs {
  items: RequiredDocItem[];
  missing: number;
}
export interface RequiredDocsRow {
  employeeId: number;
  fullName: string;
  departmentName: string | null;
  missing: ApiDocCategory[];
}
export type ApiLeaveType =
  | 'annual' | 'unpaid' | 'sick' | 'business_trip'
  | 'resignation' | 'material_aid' | 'transfer' | 'reference' | 'other';
export type ApiCourseStatus = 'planned' | 'active' | 'completed';
export type ApiAnnouncementCategory = 'news' | 'hr' | 'event' | 'recognition';
export type PositionLevel = 'director' | 'head' | 'chief_specialist' | 'specialist' | 'intern';

export interface Me {
  id: number;
  username: string;
  role: Role;
  employeeId: number | null;
  departmentId: number | null;
  fullName: string | null;
  mustChangePassword: boolean;
}

export interface ApiEmployee {
  id: number;
  lastName: string;
  firstName: string;
  middleName: string | null;
  fullName: string;
  /** Null only for profiles imported from the Face ID system until HR fills them in. */
  birthDate: string | null;
  gender: 'male' | 'female' | null;
  /** What such a profile still misses: birth_date, gender, hire_date, name. */
  incompleteFields: string[];
  /** Personal fields are null unless the viewer is HR admin or the employee. */
  phone: string | null;
  email: string | null;
  address: string | null;
  passport: { series: string | null; number: string | null; issuedBy: string | null; issuedDate: string | null } | null;
  familyStatus: string | null;
  /** Filial: where the employee works; the department is inside it. */
  branchId: number | null;
  branchName: string | null;
  departmentId: number | null;
  departmentName: string | null;
  positionId: number | null;
  positionTitle: string | null;
  positionLevel: PositionLevel | null;
  managerId: number | null;
  managerName: string | null;
  /** The manager shown: the one HR set, or the department head / founder automatically. */
  effectiveManagerId: number | null;
  managerAuto: boolean;
  hireDate: string;
  dismissalDate: string | null;
  dismissalReason: string | null;
  status: ApiEmployeeStatus;
  previousExperience: string | null;
  vacationDaysLeft: number;
  hasPhoto: boolean;
  /** Face ID terminal person number (visible to HR only). */
  devicePersonId: string | null;
  ratingAt: string | null;
  certificatesCount: number;
  account: { userId: number; username: string; role: Role; isBlocked: boolean; lastLoginAt: string | null } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiBranch {
  id: number;
  name: string;
  sortOrder: number;
  employeeCount: number;
}

/** A branch, a department, or a department in a branch that a department head looks after. */
export interface ApiUserScope {
  branchId: number | null;
  branchName: string | null;
  departmentId: number | null;
  departmentName: string | null;
}

export interface ApiDepartment {
  id: number;
  name: string;
  parentId: number | null;
  sortOrder: number;
  headEmployeeId: number | null;
  headName: string | null;
  employeeCount: number;
}

export interface ApiPosition {
  id: number;
  title: string;
  level: PositionLevel;
  departmentId: number | null;
  departmentName: string | null;
}

/** Metadata of an attached scan (null fields when nothing is attached). */
export interface ApiFileFields {
  fileId: number | null;
  fileName: string | null;
  fileType: string | null;
  fileSize: number | null;
}

export interface ApiDocument extends ApiFileFields {
  id: number;
  employeeId: number;
  employeeName: string;
  category: ApiDocCategory;
  title: string;
  issuer: string | null;
  issuedDate: string | null;
  expiryDate: string | null;
  status: ApiApproval;
  reviewComment: string | null;
  createdAt: string;
  createdByMe: boolean;
}

export interface ApiCertificate extends ApiFileFields {
  id: number;
  employeeId: number;
  employeeName: string;
  title: string;
  provider: string;
  issuedDate: string;
  expiryDate: string | null;
  scorePoints: number;
  status: ApiApproval;
  reviewComment: string | null;
  createdAt: string;
  createdByMe: boolean;
}

export interface ApiLeaveRequest extends ApiFileFields {
  id: number;
  employeeId: number;
  employeeName: string;
  leaveType: ApiLeaveType;
  startDate: string | null;
  endDate: string | null;
  daysCount: number | null;
  subject: string | null;
  reason: string;
  status: ApiApproval;
  createdAt: string;
}

export interface ApiCourse {
  id: number;
  title: string;
  category: string;
  instructor: string;
  durationHours: number;
  deadlineDate: string | null;
  status: ApiCourseStatus;
  enrolledCount: number;
  averageProgress: number;
  myProgress: number | null;
  assignedToMe: boolean;
  assignees: { employeeId: number; name: string; progress: number }[];
}

export interface ApiAnnouncement {
  id: number;
  title: string;
  summary: string;
  category: ApiAnnouncementCategory;
  publishDate: string;
  authorName: string;
  createdAt: string;
}

export interface ApiUser {
  id: number;
  username: string;
  role: Role;
  employeeId: number | null;
  employeeName: string | null;
  departmentName: string | null;
  isBlocked: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  scopes: ApiUserScope[];
}

export interface ApiLoginEntry {
  id: number;
  userId: number | null;
  username: string;
  success: boolean;
  reason: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface ApiAuditEntry {
  id: number;
  userId: number | null;
  username: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

export const ROLE_LABELS: Record<Role, string> = {
  founder: "Ta'sischi",
  director: 'Bosh direktor',
  hr_admin: 'HR administrator',
  dept_head: "Bo'lim boshlig'i",
  employee: 'Xodim',
  cashier: 'Kassir',
  intern: 'Stajyor',
};

export const POSITION_LEVEL_LABELS: Record<PositionLevel, string> = {
  director: 'Direktor',
  head: 'Boshliq',
  chief_specialist: 'Bosh mutaxassis',
  specialist: 'Mutaxassis',
  intern: 'Stajyor',
};

// ---- Attendance (Face ID) ---------------------------------------------------

export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused' | 'leave' | 'weekend' | 'not_yet' | 'future';

export interface AttendanceSettings {
  workStart: string;
  workEnd: string;
  /** ISO weekdays, 1 = Monday ... 7 = Sunday */
  workDays: number[];
  lateGraceMinutes: number;
}

export interface AttendanceDay {
  date: string;
  status: AttendanceStatus;
  firstIn: string | null;
  lastOut: string | null;
  scans: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  leaveType: ApiLeaveType | null;
  /** HR's note for the day: excused = Sababli kelmadi, leave = Ta'tilda, note = comment only. */
  noteKind: 'excused' | 'leave' | 'note' | null;
  note: string | null;
}

export interface AttendanceDailyItem extends AttendanceDay {
  employeeId: number;
  fullName: string;
  departmentName: string | null;
  positionTitle: string | null;
}

export interface AttendanceDaily {
  date: string;
  settings: AttendanceSettings;
  summary: Record<AttendanceStatus, number>;
  items: AttendanceDailyItem[];
}

export interface AttendanceMonth {
  month: string;
  settings: AttendanceSettings;
  totals: { workdays: number; present: number; late: number; absent: number; excused: number; leave: number; lateMinutes: number };
  days: AttendanceDay[];
}

export interface AttendanceImportResult {
  importId: number;
  total: number;
  matched: number;
  unmatched: number;
  duplicate: number;
  skipped: number;
  periodFrom: string;
  periodTo: string;
  unmatchedNames: { name: string; count: number }[];
}

export interface AttendanceImportEntry {
  id: number;
  fileName: string;
  uploadedBy: string | null;
  total: number;
  matched: number;
  unmatched: number;
  duplicate: number;
  periodFrom: string | null;
  periodTo: string | null;
  createdAt: string;
}

export interface AttendanceUnmatched {
  nameKey: string;
  name: string;
  devicePersonId: string | null;
  count: number;
  lastSeen: string;
}
