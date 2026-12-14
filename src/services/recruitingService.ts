import { api } from '../lib/api';

export type CandidateStatus = 'new' | 'invited' | 'reserved' | 'accepted' | 'rejected' | 'deleted';
export type CandidateFilter = 'all' | 'top' | CandidateStatus;

export interface CandidateSummary {
  id: number;
  fullName: string;
  phone: string | null;
  desiredPosition: string | null;
  aiScore: number | null;
  aiRecommendation: string | null;
  status: CandidateStatus;
  createdAt: string | null;
  interviews: number;
  hasPortfolio: boolean;
  /** HR's latest note, in the list only. */
  lastNote?: string | null;
}

export interface CandidateNote {
  id: number;
  body: string;
  status: CandidateStatus | null;
  createdBy: string | null;
  createdAt: string;
}

export interface CandidatePage {
  total: number;
  page: number;
  pageSize: number;
  counts: Record<CandidateFilter, number>;
  items: CandidateSummary[];
}

export interface Interview {
  id: number;
  candidateId: number;
  candidateName: string | null;
  candidatePhone: string | null;
  candidateStatus: string | null;
  directionId: number | null;
  directionName: string | null;
  headName: string | null;
  headPhone: string | null;
  date: string;
  time: string | null;
  createdByName: string | null;
  createdAt: string | null;
}

export interface SentMessage {
  id: number;
  kind: 'message' | 'invite' | 'accepted' | 'rejected';
  body: string;
  sent: boolean;
  error: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface CandidateCard extends CandidateSummary {
  username: string | null;
  birthDate: string | null;
  address: string | null;
  languages: string | null;
  experience: string | null;
  interests: string | null;
  education: string | null;
  longTerm: string | null;
  additionalSkills: string | null;
  portfolioText: string | null;
  aiSummary: string | null;
  aiCriteria: Record<string, unknown> | null;
  hasPhoto: boolean;
  hasResume: boolean;
  hasPortfolioFile: boolean;
  chatActive: boolean;
  interviewList: Interview[];
  messages: SentMessage[];
  notes: CandidateNote[];
  employeeId: number | null;
}

export interface Direction {
  id: number;
  name: string;
  headName: string | null;
  headPhone: string | null;
  interviews: number;
}

export interface InterviewLocation {
  id: number;
  title: string | null;
  address: string | null;
  phone: string | null;
  interviewer: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface SendResult {
  sent: boolean;
  reason: string | null;
}

export type InviteInput = { mode: 'template' } | { mode: 'location'; locationId: number } | { mode: 'custom'; text: string };

const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

export const recruitingApi = {
  status: () => api.get<{ configured: boolean; canMessage: boolean }>('/api/recruiting/status'),
  candidates: (p: { filter: CandidateFilter; q: string; page: number }) =>
    api.get<CandidatePage>(`/api/recruiting/candidates?${qs(p)}`),
  candidate: (id: number) => api.get<CandidateCard>(`/api/recruiting/candidates/${id}`),
  fileUrl: (id: number, kind: 'photo' | 'resume' | 'portfolio') => `/api/recruiting/candidates/${id}/files/${kind}`,
  setStatus: (id: number, status: 'accepted' | 'rejected' | 'reserved' | 'deleted' | 'new', note?: string) =>
    api.post<{ status: CandidateStatus; notified: boolean | null; reason: string | null }>(`/api/recruiting/candidates/${id}/status`, {
      status,
      ...(note ? { note } : {}),
    }),
  addNote: (id: number, text: string) => api.post<{ id: number }>(`/api/recruiting/candidates/${id}/notes`, { text }),
  deleteNote: (id: number, noteId: number) => api.del<{ ok: true }>(`/api/recruiting/candidates/${id}/notes/${noteId}`),
  invite: (id: number, b: InviteInput) => api.post<SendResult>(`/api/recruiting/candidates/${id}/invite`, b),
  message: (id: number, text: string) => api.post<SendResult>(`/api/recruiting/candidates/${id}/messages`, { text }),
  hire: (id: number) => api.post<{ employeeId: number }>(`/api/recruiting/candidates/${id}/hire`),
  addInterview: (id: number, b: { directionId: number; date: string; time: string | null }) =>
    api.post<{ id: number }>(`/api/recruiting/candidates/${id}/interviews`, b),
  updateInterview: (id: number, b: { directionId: number; date: string; time: string | null }) =>
    api.put<{ ok: true }>(`/api/recruiting/interviews/${id}`, b),
  deleteInterview: (id: number) => api.del<{ ok: true }>(`/api/recruiting/interviews/${id}`),
  interviews: (p: { from?: string; to?: string; directionId?: number; page?: number }) =>
    api.get<{ total: number; page: number; pageSize: number; items: Interview[] }>(`/api/recruiting/interviews?${qs(p)}`),
  directions: () => api.get<Direction[]>('/api/recruiting/directions'),
  addDirection: (b: { name: string; headName: string | null; headPhone: string | null }) =>
    api.post<{ id: number }>('/api/recruiting/directions', b),
  updateDirection: (id: number, b: { name: string; headName: string | null; headPhone: string | null }) =>
    api.put<{ ok: true }>(`/api/recruiting/directions/${id}`, b),
  deleteDirection: (id: number) => api.del<{ ok: true }>(`/api/recruiting/directions/${id}`),
  locations: () => api.get<InterviewLocation[]>('/api/recruiting/locations'),
  addLocation: (b: Omit<InterviewLocation, 'id'>) => api.post<{ id: number }>('/api/recruiting/locations', b),
  deleteLocation: (id: number) => api.del<{ ok: true }>(`/api/recruiting/locations/${id}`),
  exportUrl: (p: { type: 'candidates' | 'interviews'; format: 'xlsx' | 'pdf'; from?: string; to?: string }) =>
    `/api/recruiting/export?${qs(p)}`,
};
