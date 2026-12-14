import { api } from '../lib/api';

export interface RatingCriterion {
  key: string;
  label: string;
  options?: number[];
  min?: number;
  max?: number;
  defaultPoints: number;
  selfSubmit: boolean;
  auto?: boolean;
}

export interface RatingRank {
  level: number;
  title: string;
  subtitle: string;
  badge: string;
  from: number;
}

export interface RatingMeta {
  criteria: RatingCriterion[];
  ranks: RatingRank[];
  offices: string[];
  nominations: { key: string; title: string; icon: string; meaning: string }[];
  currentPeriod: string;
}

export interface LeaderboardRow {
  place: number;
  employeeId: number;
  fullName: string;
  departmentName: string | null;
  positionTitle: string | null;
  office: string | null;
  basePoints: number;
  monthPoints: number;
  totalPoints: number;
  rank: RatingRank;
  stars: number;
  /** Rank set by HR (1..5), null when it follows points. */
  assignedRank: number | null;
}

export interface Nomination {
  key: string;
  title: string;
  icon: string;
  meaning: string;
  winners: { employeeId: number; fullName: string }[];
}

/** A row of the Bilim Sherifi table: book and development points plus the knowledge test. */
export interface KnowledgeRow {
  place: number;
  employeeId: number;
  fullName: string;
  departmentName: string | null;
  readingPoints: number;
  testPoints: number;
  /** This month's knowledge test result, null when not taken. */
  testPercent: number | null;
  points: number;
}

export interface Leaderboard {
  period: string;
  rows: LeaderboardRow[];
  knowledge: KnowledgeRow[];
  nominations: Nomination[];
}

export type RatingStatus = 'pending' | 'approved' | 'rejected' | 'revoked';

export interface RatingEntry {
  id: number;
  employeeId: number;
  employeeName: string;
  period: string;
  criterion: string;
  points: number;
  comment: string | null;
  status: RatingStatus;
  submittedByName: string;
  reviewNote: string | null;
  createdAt: string;
}

export interface RatingCard {
  employeeId: number;
  fullName: string;
  basePoints: number;
  office: string | null;
  monthPoints: number;
  totalPoints: number;
  rank: RatingRank;
  stars: number;
  nextRank: { title: string; from: number; missing: number } | null;
  entries: RatingEntry[];
}

export type StandingsRange = 'day' | 'month' | 'year' | 'total';

export interface StandingRow {
  place: number;
  employeeId: number;
  fullName: string;
  departmentName: string | null;
  positionTitle: string | null;
  /** Points earned within the range. */
  points: number;
  photoUrl: string | null;
  totalPoints: number;
  rank: RatingRank;
  stars: number;
}

export interface Standings {
  range: StandingsRange;
  /** YYYY-MM-DD (day), YYYY-MM (month) or YYYY (year). */
  period: string;
  rows: StandingRow[];
}

export const ratingApi = {
  standings: (range: StandingsRange) => api.get<Standings>(`/api/rating/standings?range=${range}`),
  meta: () => api.get<RatingMeta>('/api/rating/meta'),
  /** `mine`: the management view of a department head, only the staff they look after. */
  leaderboard: (period: string, office: string, mine = false) => {
    const q = new URLSearchParams({ period });
    if (office) q.set('office', office);
    if (mine) q.set('mine', '1');
    return api.get<Leaderboard>(`/api/rating/leaderboard?${q}`);
  },
  card: (employeeId: number) => api.get<RatingCard>(`/api/rating/employees/${employeeId}`),
  pending: () => api.get<RatingEntry[]>('/api/rating/entries/pending'),
  submit: (body: { employeeId: number; period: string; criterion: string; points: number; comment: string }) =>
    api.post<{ id: number; status: RatingStatus }>('/api/rating/entries', body),
  review: (id: number, action: 'approve' | 'reject' | 'revoke', note?: string) =>
    api.post(`/api/rating/entries/${id}/${action}`, { note: note ?? null }),
  saveProfile: (employeeId: number, basePoints: number, office: string | null, assignedRank: number | null) =>
    api.put(`/api/rating/profiles/${employeeId}`, { basePoints, office, assignedRank }),
};
