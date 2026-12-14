import { api } from '../lib/api';

export type TestStatus = 'in_progress' | 'grading' | 'needs_review' | 'completed' | 'cancelled_cheat';

export interface TestSummary {
  id: number;
  employeeId: number;
  employeeName: string;
  departmentName: string | null;
  status: TestStatus;
  startedAt: string;
  completedAt: string | null;
  timedOut: boolean;
  warnings: number;
  totalScore: number | null;
  maxScore: number | null;
  percentage: number | null;
  passingScore: number;
  passed: boolean | null;
  pointsAwarded: number | null;
  voided: boolean;
}

export interface RunningQuestion {
  id: number;
  type: 'closed' | 'open';
  text: string;
  options: { id: number; text: string }[];
  selectedOption: number | null;
  answerText: string;
}

export interface RunningTest extends TestSummary {
  remainingSeconds: number;
  maxWarnings: number;
  questions: RunningQuestion[];
}

export interface ResultQuestion {
  id: number;
  type: 'closed' | 'open';
  text: string;
  selectedText: string | null;
  answerText: string | null;
  isCorrect: boolean | null;
  score: number | null;
  maxScore: number;
  gradedByHr: boolean;
  evaluation: { explanation?: string; strengths?: string[]; weaknesses?: string[] } | null;
  correctText?: string | null;
  sampleAnswer?: string | null;
  criteria?: string | null;
}

export interface TestResult extends TestSummary {
  events: { eventType: string; createdAt: string }[];
  questions: ResultQuestion[];
}

export interface TestConfig {
  durationMinutes: number;
  closedCount: number;
  openCount: number;
  passingScore: number;
}

export interface MyTests {
  config: TestConfig;
  blocked: string | null;
  runningId: number | null;
  history: TestSummary[];
}

export interface AdminDepartment extends TestConfig {
  id: number;
  name: string;
  approvedClosed: number;
  approvedOpen: number;
  drafts: number;
}

export interface TestDocument {
  id: number;
  departmentId: number;
  filename: string;
  chars: number;
  truncated: boolean;
  generationStatus: 'idle' | 'running' | 'done' | 'failed';
  generationError: string | null;
}

export interface BankQuestion {
  id: number;
  type: 'closed' | 'open';
  text: string;
  options: { id: number; text: string; correct: boolean }[];
  explanation: string | null;
  criteria: string | null;
  sampleAnswer: string | null;
  /** Where it came from and which "generate" run made it. */
  origin: 'document' | 'general' | 'math';
  batchAt: string;
  documentId: number | null;
  documentName: string | null;
}

export const testApi = {
  me: () => api.get<MyTests>('/api/tests/me'),
  start: () => api.post<RunningTest>('/api/tests/start'),
  session: (id: number) => api.get<RunningTest | TestResult>(`/api/tests/sessions/${id}`),
  saveAnswer: (id: number, questionId: number, body: { selectedOption?: number; answerText?: string }) =>
    api.put(`/api/tests/sessions/${id}/answers/${questionId}`, body),
  event: (id: number, eventType: string) =>
    api.post<{ warnings: number; maxWarnings: number; terminated: boolean }>(`/api/tests/sessions/${id}/events`, { eventType }),
  submit: (id: number) => api.post<TestResult>(`/api/tests/sessions/${id}/submit`),

  admin: () =>
    api.get<{ aiConfigured: boolean; departments: AdminDepartment[]; documents: TestDocument[]; bank: { closed: number; open: number } }>('/api/tests/admin'),
  saveConfig: (departmentId: number, config: TestConfig) => api.put(`/api/tests/config/${departmentId}`, config),
  uploadDocument: (departmentId: number, file: File) =>
    api.upload<{ id: number; truncated: boolean }>(`/api/tests/documents?departmentId=${departmentId}`, file),
  deleteDocument: (id: number, withQuestions: boolean) => api.del(`/api/tests/documents/${id}?withQuestions=${withQuestions}`),
  generate: (id: number) => api.post(`/api/tests/documents/${id}/generate`),
  questions: (departmentId: number, status: 'draft' | 'approved') =>
    api.get<BankQuestion[]>(`/api/tests/questions?departmentId=${departmentId}&status=${status}`),
  setQuestion: (id: number, status: 'approved' | 'rejected') => api.patch(`/api/tests/questions/${id}`, { status }),
  approveDrafts: (departmentId: number) => api.post('/api/tests/questions/approve-drafts', { departmentId }),

  results: () => api.get<TestSummary[]>('/api/tests/results'),
  result: (id: number) => api.get<TestResult>(`/api/tests/results/${id}`),
  grade: (id: number, scores: { questionId: number; score: number }[]) =>
    api.post<{ status: TestStatus }>(`/api/tests/results/${id}/grade`, { scores }),
  retryAi: (id: number) => api.post(`/api/tests/results/${id}/retry-ai`),
  voidResult: (id: number) => api.post(`/api/tests/results/${id}/void`),
};
