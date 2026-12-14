import { api } from '../lib/api';

export interface FileRef {
  id: number;
  name: string;
  mime: string;
  size: number;
}

export interface TaskStep {
  id: number;
  parentId: number | null;
  depth: number;
  text: string;
  done: boolean;
  /** DD.MM HH:MM once ticked. A tick is final. */
  doneAt: string | null;
  note: string | null;
  files: FileRef[];
}

export type TaskStatus = 'scheduled' | 'not_started' | 'in_progress' | 'done' | 'overdue';
export type TaskApproval = 'pending' | 'approved' | 'rejected';

export interface WorkTask {
  id: number;
  title: string;
  description: string | null;
  assignee: { id: number; fullName: string; departmentName: string | null; photoUrl: string | null };
  createdBy: string | null;
  createdByUserId: number | null;
  approval: TaskApproval;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectReason: string | null;
  startsAt: string;
  dueAt: string;
  doneAt: string | null;
  note: string | null;
  files: FileRef[];
  status: TaskStatus;
  /** The kanban column. */
  board: 'todo' | 'doing' | 'done';
  stepsDone: number;
  stepsTotal: number;
  percent: number;
  currentStep: string | null;
  steps: TaskStep[];
}

export interface Assignable {
  id: number;
  fullName: string;
  departmentName: string | null;
  self: boolean;
  /** False: the task goes first as a request to the person's department head. */
  direct: boolean;
}

export type TaskView = 'mine' | 'given' | 'team' | 'requests';

export const taskApi = {
  list: (view: TaskView) => api.get<WorkTask[]>(`/api/tasks?view=${view}`),
  get: (id: number) => api.get<WorkTask>(`/api/tasks/${id}`),
  assignable: () => api.get<Assignable[]>('/api/tasks/assignable'),
  create: (body: { title: string; description: string | null; assigneeIds: number[]; startsAt: string; dueAt: string }) =>
    api.post<{ ids: number[]; requested: number }>('/api/tasks', body),
  update: (id: number, body: { title?: string; description?: string | null; startsAt?: string; dueAt?: string }) =>
    api.patch<{ id: number }>(`/api/tasks/${id}`, body),
  remove: (id: number) => api.del<{ id: number }>(`/api/tasks/${id}`),
  decide: (id: number, approve: boolean, reason?: string) => api.post<{ id: number }>(`/api/tasks/${id}/decision`, { approve, reason: reason ?? null }),
  done: (id: number) => api.post<{ id: number }>(`/api/tasks/${id}/done`),
  stage: (id: number, stage: 'todo' | 'doing') => api.put<{ id: number }>(`/api/tasks/${id}/stage`, { stage }),
  note: (id: number, note: string) => api.put<{ id: number }>(`/api/tasks/${id}/note`, { note }),
  addStep: (id: number, text: string, parentId?: number | null) => api.post<{ id: number }>(`/api/tasks/${id}/steps`, { text, parentId: parentId ?? null }),
  editStep: (stepId: number, text: string) => api.put<{ id: number }>(`/api/tasks/steps/${stepId}`, { text }),
  removeStep: (stepId: number) => api.del<{ id: number }>(`/api/tasks/steps/${stepId}`),
  stepDone: (stepId: number) => api.post<{ id: number }>(`/api/tasks/steps/${stepId}/done`),
  stepNote: (stepId: number, note: string) => api.put<{ id: number }>(`/api/tasks/steps/${stepId}/note`, { note }),
  attach: (id: number, file: File, stepId?: number | null) => api.upload<{ id: number }>(`/api/tasks/${id}/files${stepId ? `?stepId=${stepId}` : ''}`, file),
  detach: (fileId: number) => api.del<{ id: number }>(`/api/tasks/files/${fileId}`),
  fileUrl: (fileId: number) => `/api/tasks/files/${fileId}`,
};

export const STATUS_LABEL: Record<TaskStatus, string> = {
  scheduled: 'Rejada',
  not_started: 'Boshlanmagan',
  in_progress: 'Jarayonda',
  done: 'Bajarildi',
  overdue: "Muddati o'tgan",
};

export const STATUS_CLASS: Record<TaskStatus, string> = {
  scheduled: 'bg-slate-100 text-slate-600',
  not_started: 'bg-sky-50 text-sky-700',
  in_progress: 'bg-amber-50 text-amber-700',
  done: 'bg-emerald-50 text-emerald-700',
  overdue: 'bg-red-50 text-red-700',
};

/** DD.MM HH:MM in local time. */
export function when(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const EVIDENCE_MAX_MB = 50;
export const ACCEPT_EVIDENCE = 'image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.heic,.mov';

export function checkEvidence(file: File): string | null {
  if (file.size > EVIDENCE_MAX_MB * 1024 * 1024) return `Fayl hajmi ${EVIDENCE_MAX_MB} MB dan oshmasligi kerak.`;
  return null;
}
