/** API calls used by the portal. All authorisation is enforced by the server. */
import {
  ANNOUNCEMENT_VALUE,
  APPROVAL_VALUE,
  DOC_CATEGORY_VALUE,
  LEAVE_VALUE,
  toAnnouncement,
  toCertificate,
  toDocument,
  toEmployee,
  toLeaveRequest,
} from '../lib/adapters';
import { api } from '../lib/api';
import { isAdminRole } from '../types/api';
import type {
  ApiAnnouncement,
  ApiAuditEntry,
  ApiCertificate,
  ApiCourse,
  ApiBranch,
  ApiDepartment,
  ApiDocument,
  ApiEmployee,
  ApiLeaveRequest,
  ApiLoginEntry,
  ApiPosition,
  ApiUser,
  ApiUserScope,
  AttendanceDaily,
  AttendanceImportEntry,
  AttendanceImportResult,
  AttendanceMonth,
  AttendanceSettings,
  AttendanceUnmatched,
  Me,
  PositionLevel,
  Role,
} from '../types/api';
import type {
  Announcement,
  ApprovalStatus,
  Certificate,
  DocumentCategory,
  Employee,
  HrDocument,
  LeaveRequest,
  LeaveType,
} from '../types/hr';

// ---- Auth ------------------------------------------------------------------

export const authApi = {
  me: () => api.get<{ user: Me }>('/api/auth/me').then((r) => r.user),
  login: (username: string, password: string) =>
    api.post<{ user: Me }>('/api/auth/login', { username, password }).then((r) => r.user),
  logout: () => api.post('/api/auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post<{ user: Me }>('/api/auth/change-password', { currentPassword, newPassword }).then((r) => r.user),
};

// ---- Workspace snapshot ------------------------------------------------------

export interface Workspace {
  employees: Employee[];
  dismissed: Employee[];
  branches: ApiBranch[];
  departments: ApiDepartment[];
  positions: ApiPosition[];
  documents: HrDocument[];
  certificates: Certificate[];
  leaveRequests: LeaveRequest[];
  /** Raw courses; the view model depends on perspective (see toCourse). */
  courses: ApiCourse[];
  announcements: Announcement[];
}

/** Loads everything the signed-in user may see. The server scopes each list by role. */
export async function loadWorkspace(me: Me): Promise<Workspace> {
  const [emps, dismissed, departments, positions, docs, certs, leaves, courses, anns, points, branches] = await Promise.all([
    api.get<{ items: ApiEmployee[] }>('/api/employees?limit=500'),
    isAdminRole(me.role)
      ? api.get<{ items: ApiEmployee[] }>('/api/employees?status=dismissed&limit=500')
      : Promise.resolve({ items: [] as ApiEmployee[] }),
    api.get<ApiDepartment[]>('/api/departments'),
    api.get<ApiPosition[]>('/api/positions'),
    api.get<ApiDocument[]>('/api/documents'),
    api.get<ApiCertificate[]>('/api/certificates'),
    api.get<ApiLeaveRequest[]>('/api/leave-requests'),
    api.get<ApiCourse[]>('/api/courses'),
    api.get<ApiAnnouncement[]>('/api/announcements'),
    // Points rating (no upper limit) for every active colleague; optional for the page to work.
    api
      .get<{ employeeId: number; totalPoints: number; rank: { title: string; badge: string } }[]>('/api/directory')
      .catch(() => []),
    api.get<ApiBranch[]>('/api/branches'),
  ]);
  const pointsOf = new Map(points.map((p) => [String(p.employeeId), p]));
  const withPoints = (e: Employee): Employee => {
    const p = pointsOf.get(e.id);
    return p ? { ...e, points: p.totalPoints, rank: p.rank } : e;
  };
  return {
    employees: emps.items.map(toEmployee).map(withPoints),
    dismissed: dismissed.items.map(toEmployee),
    branches,
    departments,
    positions,
    documents: docs.map(toDocument),
    certificates: certs.map(toCertificate),
    leaveRequests: leaves.map(toLeaveRequest),
    courses,
    announcements: anns.map(toAnnouncement),
  };
}

// ---- Employees ---------------------------------------------------------------

export interface EmployeeInput {
  lastName: string;
  firstName: string;
  middleName: string | null;
  birthDate: string;
  gender: 'male' | 'female';
  phone: string | null;
  email: string | null;
  address: string | null;
  passportSeries: string | null;
  passportNumber: string | null;
  passportIssuedBy: string | null;
  passportIssuedDate: string | null;
  branchId: number | null;
  departmentId: number | null;
  positionId: number | null;
  managerId: number | null;
  hireDate: string;
  status: 'active' | 'on_leave' | 'probation';
  familyStatus: string | null;
  previousExperience: string | null;
  vacationDaysLeft: number;
  devicePersonId: string | null;
}

export interface AccountInput {
  username: string;
  password: string;
  role: Role;
}

export const employeesApi = {
  create: (input: EmployeeInput, account: AccountInput | null) =>
    api.post<ApiEmployee>('/api/employees', { ...input, account }),
  update: (id: number, input: Partial<EmployeeInput>) => api.patch<ApiEmployee>(`/api/employees/${id}`, input),
  archive: (id: number, dismissalDate: string, reason: string | null) =>
    api.post<ApiEmployee>(`/api/employees/${id}/archive`, { dismissalDate, reason }),
  restore: (id: number) => api.post<ApiEmployee>(`/api/employees/${id}/restore`),
  uploadPhoto: (id: number, file: File) => api.upload(`/api/employees/${id}/photo`, file),
  deletePhoto: (id: number) => api.del(`/api/employees/${id}/photo`),
};

/** Attach or replace a scan; `uploadUrl` comes from the record view model. */
export const uploadRecordFile = (uploadUrl: string, file: File) => api.upload<{ fileId: number }>(uploadUrl, file);

// ---- Records -----------------------------------------------------------------

export const recordsApi = {
  createDocument: (p: {
    employeeId: string;
    category: DocumentCategory;
    title: string;
    issuer: string;
    issuedDate: string;
    expiryDate: string;
  }) =>
    api.post<{ id: number }>('/api/documents', {
      employeeId: Number(p.employeeId),
      category: DOC_CATEGORY_VALUE[p.category],
      title: p.title,
      issuer: p.issuer || null,
      issuedDate: p.issuedDate || null,
      expiryDate: p.expiryDate || null,
    }),
  reviewDocument: (id: string, status: ApprovalStatus, comment?: string) =>
    api.post(`/api/documents/${id}/review`, { status: APPROVAL_VALUE[status], comment: comment ?? null }),
  /** HR or the department head: removes the record and its scan; the employee is told why. */
  deleteDocument: (id: string, reason: string) =>
    api.del(`/api/documents/${id}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`),

  createCertificate: (p: {
    employeeId: string;
    title: string;
    provider: string;
    issuedDate: string;
    expiryDate: string;
    scorePoints: number;
  }) =>
    api.post<{ id: number }>('/api/certificates', {
      employeeId: Number(p.employeeId),
      title: p.title,
      provider: p.provider,
      issuedDate: p.issuedDate,
      expiryDate: p.expiryDate || null,
      scorePoints: p.scorePoints,
    }),
  /** Approving gives the certificate `points` (2-5). */
  reviewCertificate: (id: string, status: ApprovalStatus, points?: number, comment?: string) =>
    api.post(`/api/certificates/${id}/review`, { status: APPROVAL_VALUE[status], comment: comment ?? null, ...(points ? { points } : {}) }),

  createLeaveRequest: (p: { employeeId: string; leaveType: LeaveType; startDate: string; endDate: string; subject: string; reason: string }) =>
    api.post<{ id: number }>('/api/leave-requests', {
      employeeId: Number(p.employeeId),
      leaveType: LEAVE_VALUE[p.leaveType],
      startDate: p.startDate || null,
      endDate: p.endDate || null,
      subject: p.subject.trim() || null,
      reason: p.reason,
    }),
  reviewLeaveRequest: (id: string, status: ApprovalStatus) =>
    api.post(`/api/leave-requests/${id}/review`, { status: APPROVAL_VALUE[status] }),

  createCourse: (p: { title: string; category: string; instructor: string; durationHours: number; deadlineDate: string }) =>
    api.post<{ id: number }>('/api/courses', { ...p, deadlineDate: p.deadlineDate || null }),
  advanceCourse: (id: string) => api.post<{ myProgress: number }>(`/api/courses/${id}/progress`, { step: 20 }),
  setCourseAssignees: (id: string | number, employeeIds: string[]) =>
    api.put<{ assigned: number; added: number }>(`/api/courses/${id}/assignees`, { employeeIds: employeeIds.map(Number) }),

  createAnnouncement: (p: {
    title: string;
    summary: string;
    category: Announcement['category'];
    publishDate: string;
    authorName: string;
  }) =>
    api.post('/api/announcements', {
      ...p,
      category: ANNOUNCEMENT_VALUE[p.category],
      publishDate: p.publishDate || undefined,
    }),
};

// ---- Attendance ----------------------------------------------------------------

export const attendanceApi = {
  daily: (date: string) => api.get<AttendanceDaily>(`/api/attendance/daily?date=${date}`),
  month: (employeeId: number, month: string) => api.get<AttendanceMonth>(`/api/attendance/employee/${employeeId}?month=${month}`),
  settings: () => api.get<AttendanceSettings>('/api/attendance/settings'),
  saveSettings: (s: AttendanceSettings) => api.put<AttendanceSettings>('/api/attendance/settings', s),
  importFile: (file: File) => api.upload<AttendanceImportResult>('/api/attendance/import', file),
  imports: () => api.get<AttendanceImportEntry[]>('/api/attendance/imports'),
  unmatched: () => api.get<AttendanceUnmatched[]>('/api/attendance/unmatched'),
  linkName: (nameKey: string, employeeId: number) => api.post<{ linked: number }>('/api/attendance/aliases', { nameKey, employeeId }),
};

// ---- Administration (HR admin) -------------------------------------------------

export const adminApi = {
  users: () => api.get<ApiUser[]>('/api/users'),
  createUser: (p: { username: string; password: string; role: Role; employeeId: number | null }) =>
    api.post<ApiUser>('/api/users', p),
  updateUser: (id: number, p: { role?: Role; isBlocked?: boolean; username?: string }) => api.patch<ApiUser>(`/api/users/${id}`, p),
  resetPassword: (id: number, password: string) => api.post(`/api/users/${id}/reset-password`, { password }),
  loginHistory: () => api.get<ApiLoginEntry[]>('/api/login-history?limit=200'),
  auditLog: () => api.get<ApiAuditEntry[]>('/api/audit-log?limit=200'),

  createDepartment: (p: { name: string; parentId: number | null; headEmployeeId: number | null }) =>
    api.post('/api/departments', p),
  updateDepartment: (id: number, p: { name?: string; parentId?: number | null; headEmployeeId?: number | null }) =>
    api.patch(`/api/departments/${id}`, p),
  deleteDepartment: (id: number) => api.del(`/api/departments/${id}`),

  createBranch: (name: string) => api.post('/api/branches', { name }),
  renameBranch: (id: number, name: string) => api.patch(`/api/branches/${id}`, { name }),
  deleteBranch: (id: number) => api.del(`/api/branches/${id}`),
  scopes: (userId: number) => api.get<{ scopes: ApiUserScope[] }>(`/api/users/${userId}/scopes`),
  /** The branches / departments a department head looks after (replaces the list). */
  setScopes: (userId: number, scopes: { branchId: number | null; departmentId: number | null }[]) =>
    api.put<{ scopes: ApiUserScope[] }>(`/api/users/${userId}/scopes`, { scopes }),

  createPosition: (p: { title: string; level: PositionLevel; departmentId: number | null }) =>
    api.post('/api/positions', p),
  deletePosition: (id: number) => api.del(`/api/positions/${id}`),
};

// ---- Downloads -----------------------------------------------------------------

function downloadBlob(content: string, type: string, filename: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

export function downloadEmployeesCsv(employees: Employee[]): void {
  const headers = ['T/r', 'F.I.Sh.', "Tug'ilgan sana", 'Lavozimi', "Bo'limi", 'Ishga kirgan', 'Ish staji', 'Sertifikatlar', 'Ball', 'Holati'];
  const rows = employees.map((e, i) => [
    i + 1,
    e.fullName,
    e.raw.birthDate ?? '',
    e.position,
    e.department,
    e.raw.hireDate,
    e.tenureLabel,
    e.certificatesCount,
    e.points ?? '',
    e.status,
  ]);
  const csv = '﻿' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
  downloadBlob(csv, 'text/csv;charset=utf-8;', `xodimlar_${new Date().toISOString().slice(0, 10)}.csv`);
}

/** Downloads the attached scan, if any. Returns false when nothing is attached. */
export function downloadRecordFile(rec: { fileUrl: string | null }): boolean {
  if (!rec.fileUrl) return false;
  const link = document.createElement('a');
  link.href = rec.fileUrl;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}
