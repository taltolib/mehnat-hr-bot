/** Converts API shapes into the view models used by portal components, and back. */
import type {
  ApiAnnouncement,
  ApiAnnouncementCategory,
  ApiApproval,
  ApiCertificate,
  ApiCourse,
  ApiCourseStatus,
  ApiDocCategory,
  ApiDocument,
  ApiEmployee,
  ApiEmployeeStatus,
  ApiLeaveRequest,
  ApiLeaveType,
} from '../types/api';
import { POSITION_LEVEL_LABELS } from '../types/api';
import type {
  Announcement,
  ApprovalStatus,
  Certificate,
  DocumentCategory,
  Employee,
  EmployeeStatus,
  HrDocument,
  LeaveRequest,
  LeaveType,
  RoleCategory,
  TrainingCourse,
} from '../types/hr';
import { formatDateUz, tenureLabel } from './dates';

/** Imported profiles without a surname carry "—" in its place; never show the dash. */
export const displayName = (name: string): string => name.replace(/^—\s*/, '').trim() || name;

function invert<K extends string, V extends string>(map: Record<K, V>): Record<V, K> {
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k])) as Record<V, K>;
}

export const STATUS_LABEL: Record<ApiEmployeeStatus, EmployeeStatus> = {
  active: 'Faol',
  on_leave: "Ta'tilda",
  probation: 'Sinov muddatida',
  dismissed: "Ishdan bo'shagan",
};

export const APPROVAL_LABEL: Record<ApiApproval, ApprovalStatus> = {
  pending: 'Kutilmoqda',
  approved: 'Tasdiqlangan',
  rejected: 'Rad etilgan',
};
export const APPROVAL_VALUE = invert(APPROVAL_LABEL);

export const DOC_CATEGORY_LABEL: Record<ApiDocCategory, DocumentCategory> = {
  passport: 'Pasport',
  diploma: 'Diplom',
  mymehnat: 'my.mehnat',
  criminal_record: 'Sudlanmaganlik',
  narcology: 'Narkologiya',
  psychiatric: 'Ruhiy salomatlik',
  residence: 'Yashash joyi',
  medical: 'Tibbiy',
  military: 'Harbiy',
  contract: 'Shartnoma',
  application: 'Ishga qabul arizasi',
  hiring_order: "Ishga qabul buyrug'i",
  dismissal_order: "Ishdan bo'shatish buyrug'i",
  other: 'Boshqa',
};
/** Seen only by HR and the employee (matches the server's confidential list). */
export const CONFIDENTIAL_DOC_CATEGORIES: DocumentCategory[] = [
  'Sudlanmaganlik', 'Narkologiya', 'Ruhiy salomatlik', 'Tibbiy', 'Pasport', 'Yashash joyi', 'Harbiy', 'my.mehnat',
  'Shartnoma', 'Ishga qabul arizasi', "Ishga qabul buyrug'i", "Ishdan bo'shatish buyrug'i",
];
export const DOC_CATEGORY_VALUE = invert(DOC_CATEGORY_LABEL);

export const LEAVE_LABEL: Record<ApiLeaveType, LeaveType> = {
  annual: "Mehnat ta'tili",
  unpaid: "O'z hisobidan ta'til",
  sick: 'Kasallik varaqasi',
  business_trip: 'Xizmat safari',
  resignation: "Ishdan bo'shash",
  material_aid: 'Moddiy yordam',
  transfer: "Lavozimga o'tkazish",
  reference: "Ma'lumotnoma olish",
  other: 'Boshqa ariza',
};
export const LEAVE_VALUE = invert(LEAVE_LABEL);
/** Request types that are an absence with a date range. */
export const ABSENCE_LEAVE_TYPES: LeaveType[] = ["Mehnat ta'tili", "O'z hisobidan ta'til", 'Kasallik varaqasi', 'Xizmat safari'];

const COURSE_STATUS_LABEL: Record<ApiCourseStatus, TrainingCourse['courseStatus']> = {
  planned: 'Rejalashtirilgan',
  active: 'Faol',
  completed: 'Yakunlangan',
};

export const ANNOUNCEMENT_LABEL: Record<ApiAnnouncementCategory, Announcement['category']> = {
  news: 'Yangilik',
  hr: "HR e'loni",
  event: 'Korporativ tadbir',
  recognition: "Rag'batlantirish",
};
export const ANNOUNCEMENT_VALUE = invert(ANNOUNCEMENT_LABEL);

const TONES = ['blue', 'teal', 'indigo', 'rose', 'amber', 'emerald', 'violet', 'slate'];

/** Stable avatar colour per employee id. */
function toneFor(id: number): string {
  return TONES[id % TONES.length];
}

export function toEmployee(e: ApiEmployee): Employee {
  return {
    id: String(e.id),
    fullName: displayName(e.fullName),
    position: e.positionTitle || 'Lavozim belgilanmagan',
    roleCategory: (e.positionLevel ? POSITION_LEVEL_LABELS[e.positionLevel] : 'Mutaxassis') as RoleCategory,
    department: e.departmentName || "Bo'lim belgilanmagan",
    branch: e.branchName ?? null,
    birthYear: e.birthDate ? Number(e.birthDate.slice(0, 4)) : null,
    birthDateLabel: formatDateUz(e.birthDate),
    hireDate: formatDateUz(e.hireDate),
    tenureLabel: tenureLabel(e.hireDate, e.dismissalDate),
    gender: e.gender === 'female' ? 'Ayol' : 'Erkak',
    genderLabel: e.gender === 'female' ? 'Ayol' : e.gender === 'male' ? 'Erkak' : "Ko'rsatilmagan",
    incompleteFields: e.incompleteFields ?? [],
    familyStatus: e.familyStatus || '—',
    previousExperience: e.previousExperience || '—',
    points: null,
    rank: null,
    certificatesCount: e.certificatesCount,
    vacationDaysLeft: e.vacationDaysLeft,
    status: STATUS_LABEL[e.status],
    avatarTone: toneFor(e.id),
    photoUrl: e.hasPhoto ? `/api/employees/${e.id}/photo?v=${encodeURIComponent(e.updatedAt)}` : null,
    raw: e,
  };
}

function fileFields(
  kind: 'documents' | 'certificates' | 'leave-requests',
  r: { id: number; fileId: number | null; fileName: string | null; status: ApiApproval; reviewComment?: string | null }
) {
  return {
    fileUrl: r.fileId ? `/api/${kind}/${r.id}/file?f=${r.fileId}` : null,
    fileName: r.fileName,
    uploadUrl: `/api/${kind}/${r.id}/file`,
    rawStatus: r.status,
    reviewComment: r.reviewComment ?? null,
  };
}

export function toDocument(d: ApiDocument): HrDocument {
  return {
    ...fileFields('documents', d),
    id: String(d.id),
    employeeId: String(d.employeeId),
    employeeName: displayName(d.employeeName),
    category: DOC_CATEGORY_LABEL[d.category],
    title: d.title,
    issuer: d.issuer || '—',
    issuedDate: d.issuedDate ? formatDateUz(d.issuedDate) : '—',
    expiryDate: d.expiryDate ? formatDateUz(d.expiryDate) : 'Muddatsiz',
    verificationStatus: APPROVAL_LABEL[d.status],
  };
}

export function toCertificate(c: ApiCertificate): Certificate {
  return {
    ...fileFields('certificates', c),
    id: String(c.id),
    employeeId: String(c.employeeId),
    employeeName: displayName(c.employeeName),
    title: c.title,
    provider: c.provider,
    issuedDate: formatDateUz(c.issuedDate),
    expiryDate: c.expiryDate ? formatDateUz(c.expiryDate) : 'Muddatsiz',
    scorePoints: c.scorePoints,
    approvalStatus: APPROVAL_LABEL[c.status],
  };
}

export function toLeaveRequest(l: ApiLeaveRequest): LeaveRequest {
  return {
    ...fileFields('leave-requests', l),
    id: String(l.id),
    employeeId: String(l.employeeId),
    employeeName: displayName(l.employeeName),
    leaveType: LEAVE_LABEL[l.leaveType] ?? 'Boshqa ariza',
    isAbsence: Boolean(l.startDate),
    startDate: l.startDate ? formatDateUz(l.startDate) : '',
    endDate: l.endDate ? formatDateUz(l.endDate) : '',
    daysCount: l.daysCount,
    subject: l.subject,
    reason: l.reason,
    requestStatus: APPROVAL_LABEL[l.status],
  };
}

export function toCourse(c: ApiCourse, perspective: 'admin' | 'employee'): TrainingCourse {
  return {
    id: String(c.id),
    title: c.title,
    category: c.category,
    instructor: c.instructor,
    durationHours: c.durationHours,
    deadlineDate: c.deadlineDate ? formatDateUz(c.deadlineDate) : 'Belgilanmagan',
    progressPercent: perspective === 'employee' ? (c.myProgress ?? 0) : c.averageProgress,
    enrolledCount: c.enrolledCount,
    courseStatus: COURSE_STATUS_LABEL[c.status],
    raw: c,
  };
}

export function toAnnouncement(a: ApiAnnouncement): Announcement {
  return {
    id: String(a.id),
    title: a.title,
    summary: a.summary,
    category: ANNOUNCEMENT_LABEL[a.category],
    publishDate: formatDateUz(a.publishDate),
    authorName: a.authorName,
  };
}
