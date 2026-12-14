import { api } from '../lib/api';

export interface DavomatPerson {
  empNo: string;
  name: string;
  workStart: string | null;
  workEnd: string | null;
  active: boolean;
  employeeId: number | null;
  employeeName: string | null;
  suggestedEmployeeId: number | null;
  events: number;
  unlinked: number;
  lastSeen: string | null;
}

export interface DavomatStatus {
  configured: boolean;
  intervalSeconds: number;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  eventsImported: number;
  people: DavomatPerson[];
}

export interface ManualCheckin {
  id: number;
  employeeId: number;
  fullName: string;
  at: string;
  note: string;
  createdBy: string | null;
  createdAt: string;
}

export type AttendanceNoteKind = 'excused' | 'leave' | 'note';

export interface AttendanceNote {
  id: number;
  employeeId: number;
  fullName: string;
  date: string;
  kind: AttendanceNoteKind;
  note: string;
  createdBy: string | null;
  updatedAt: string;
  /** Copy in the Face ID system: sent, waiting, failed (davomatError says why) or no system. */
  davomatState: 'pending' | 'sent' | 'error' | 'off';
  davomatError: string | null;
  davomatSentAt: string | null;
  /** Set when the note comes from an approved leave request. */
  leaveRequestId: number | null;
}

export const attendanceSyncApi = {
  status: () => api.get<DavomatStatus>('/api/attendance/davomat'),
  syncNow: () => api.post<{ people: number; imported: number; matched: number }>('/api/attendance/davomat/sync'),
  link: (empNo: string, employeeId: number | null) =>
    api.post<{ linked: number }>('/api/attendance/davomat/link', { empNo, employeeId }),
  createEmployees: (empNos: string[]) =>
    api.post<{ created: number; skipped: { empNo: string; name: string; reason: string }[] }>('/api/attendance/davomat/create', { empNos }),
  manual: (date: string) => api.get<ManualCheckin[]>(`/api/attendance/manual?date=${date}`),
  addManual: (b: { employeeId: number; date: string; time: string; note: string }) =>
    api.post<{ id: number }>('/api/attendance/manual', b),
  deleteManual: (id: number) => api.del<{ ok: true }>(`/api/attendance/manual/${id}`),
  notes: (date: string) => api.get<AttendanceNote[]>(`/api/attendance/notes?date=${date}`),
  /** With dateTo: every working day from date to dateTo. */
  saveNote: (b: { employeeId: number; date: string; dateTo?: string | null; kind: AttendanceNoteKind; note: string }) =>
    api.put<{ days: number }>('/api/attendance/notes', b),
  deleteNote: (id: number) => api.del<{ ok: true; davomatError: string | null }>(`/api/attendance/notes/${id}`),
};
