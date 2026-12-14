import { api } from '../lib/api';
import type { FileRef, WorkTask } from './taskService';

export interface DailyTask {
  id: number;
  /** The item this stage belongs to (null: a top item). */
  parentId: number | null;
  depth: number;
  text: string;
  done: boolean;
  /** When it was ticked (HH:MM), or null. A tick is final. */
  checkedAt: string | null;
  note: string | null;
  files: FileRef[];
}

/** One line of a sent sheet. */
export interface SheetLine {
  kind: 'daily' | 'task' | 'step';
  id?: number;
  text: string;
  depth: number;
  done: boolean;
  at: string | null;
  note: string | null;
  files: FileRef[];
  dueAt?: string;
  status?: string;
  createdBy?: string | null;
}

export type DailySheet =
  | { eligible: false }
  | {
      eligible: true;
      day: string;
      deadline: string;
      /** Sunday: no sheet. */
      weekend: boolean;
      /** Saturday: the sheet is optional. */
      optional: boolean;
      locked: boolean;
      sent: boolean;
      secondsLeft: number;
      /** HR or the department head approved today's sheet. */
      approved: boolean;
      approvedAt: string | null;
      approvedBy: string | null;
      tasks: DailyTask[];
      /** Tasks given to the person that are under way today. */
      workTasks: WorkTask[];
      done: number;
      total: number;
      percent: number;
    };

export interface DailyReportRow {
  /** Null while the day's sheets are not yet sent. */
  reportId: number | null;
  employeeId: number;
  fullName: string;
  departmentName: string | null;
  positionTitle: string | null;
  photoUrl: string | null;
  items: SheetLine[];
  done: number;
  total: number;
  percent: number;
  approvedAt: string | null;
  approvedBy: string | null;
}

export interface DailyReports {
  day: string;
  today: string;
  deadline: string;
  sent: boolean;
  live: boolean;
  weekend: boolean;
  optional: boolean;
  people: number;
  filled: number;
  approved: number;
  avgPercent: number;
  rows: DailyReportRow[];
}

export const dailyApi = {
  me: () => api.get<DailySheet>('/api/daily/me'),
  add: (text: string, parentId?: number | null) => api.post<{ id: number }>('/api/daily/tasks', { text, parentId: parentId ?? null }),
  edit: (id: number, text: string) => api.put<{ id: number }>(`/api/daily/tasks/${id}`, { text }),
  remove: (id: number) => api.del<{ id: number }>(`/api/daily/tasks/${id}`),
  /** Ticks an item. Final: there is no unticking. */
  check: (id: number) => api.put<{ id: number; done: boolean }>(`/api/daily/tasks/${id}/check`, { done: true }),
  note: (id: number, note: string) => api.put<{ id: number }>(`/api/daily/tasks/${id}/note`, { note }),
  attach: (id: number, file: File) => api.upload<{ id: number }>(`/api/daily/tasks/${id}/files`, file),
  detach: (fileId: number) => api.del<{ id: number }>(`/api/daily/files/${fileId}`),
  fileUrl: (fileId: number) => `/api/daily/files/${fileId}`,
  approve: (reportId: number) => api.post<{ id: number; approvedAt: string; approvedBy: string | null }>(`/api/daily/reports/${reportId}/approve`),
  reports: (day?: string) => api.get<DailyReports>(`/api/daily/reports${day ? `?day=${day}` : ''}`),
};
