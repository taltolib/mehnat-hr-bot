/** Rules of the points system: criteria, ranks, offices. Mirrors migration 009. */

export interface Criterion {
  key: string;
  label: string;
  /** Allowed point values; a penalty instead uses the min..max range. */
  options?: number[];
  min?: number;
  max?: number;
  defaultPoints: number;
  /** The employee may report this themselves; HR confirms it. */
  selfSubmit: boolean;
  /** Awarded only by the system, never entered by hand. */
  auto?: boolean;
}

export const CRITERIA: Criterion[] = [
  { key: 'revenue', label: "Tushum bo'yicha", options: [5, 10], defaultPoints: 10, selfSubmit: false },
  { key: 'work_quality', label: 'Ish sifati', options: [5, 10], defaultPoints: 10, selfSubmit: false },
  { key: 'new_service', label: "Yangi xizmat o'rganganligi", options: [5], defaultPoints: 5, selfSubmit: true },
  { key: 'new_value', label: 'Yangi qiymat yaratish va mijoz jalb qilish', options: [10], defaultPoints: 10, selfSubmit: false },
  { key: 'development', label: 'Kasbiy rivojlanish, sertifikat va malaka oshirish', options: [5], defaultPoints: 5, selfSubmit: true },
  { key: 'crm_idea', label: 'CRM ni yengillashtirish uchun kreativ taklif', options: [5], defaultPoints: 5, selfSubmit: true },
  { key: 'rules', label: 'Intizom: ichki tartib va CRM qoidalariga amal qilish', options: [10], defaultPoints: 10, selfSubmit: false },
  { key: 'book', label: "Yangi kitob o'qish", options: [10], defaultPoints: 10, selfSubmit: true },
  { key: 'client_recognition', label: "Mijozlar e'tirofi", options: [5], defaultPoints: 5, selfSubmit: false },
  { key: 'courtesy', label: 'Xushmuomalalik', options: [5], defaultPoints: 5, selfSubmit: false },
  { key: 'team_event', label: 'Jamoaviy tadbirlar', options: [5], defaultPoints: 5, selfSubmit: false },
  { key: 'execution', label: "Ijro intizomi: topshiriqlarni o'z vaqtida bajarish", options: [5], defaultPoints: 5, selfSubmit: false },
  { key: 'knowledge_test', label: "Bilim testidan o'tish (malaka va bilim darajasi)", options: [10], defaultPoints: 10, selfSubmit: false, auto: true },
  { key: 'punctuality', label: "Ishga o'z vaqtida kelish (Face ID)", options: [1], defaultPoints: 1, selfSubmit: false, auto: true },
  { key: 'manager_score', label: 'Bevosita rahbar bahosi', options: [5, 10], defaultPoints: 10, selfSubmit: false },
  { key: 'certificate', label: 'Sertifikat (tasdiqlangan)', min: 2, max: 5, defaultPoints: 5, selfSubmit: false, auto: true },
  { key: 'penalty', label: 'Jarima: tartib yoki CRM qoidasini buzish', min: -50, max: -1, defaultPoints: -5, selfSubmit: false },
];

export const criterionByKey = (key: string) => CRITERIA.find((c) => c.key === key);

export function pointsAllowed(c: Criterion, points: number): boolean {
  if (c.options) return c.options.includes(points);
  return Number.isInteger(points) && points >= c.min! && points <= c.max!;
}


export const RANKS = [
  { level: 1, title: 'Stajyor', subtitle: 'Yangi xodim, ishni o\'rganmoqda', badge: '⭐', from: 0 },
  { level: 2, title: 'Junior', subtitle: 'Mustaqil ishlaydigan mutaxassis', badge: '⭐⭐', from: 101 },
  { level: 3, title: 'Middle', subtitle: 'Tajribali mutaxassis', badge: '⭐⭐⭐', from: 301 },
  { level: 4, title: 'Senior', subtitle: "Yetakchi mutaxassis, boshqalarga yo'l ko'rsatadi", badge: '⭐⭐⭐⭐', from: 1000 },
  { level: 5, title: 'Ekspert', subtitle: "Eng yuqori daraja: innovatsiya va top natijalar", badge: '🌟', from: 4000 },
] as const;

export function rankFor(total: number, assigned?: number | null) {
  const byPoints = [...RANKS].reverse().find((r) => total >= r.from) ?? RANKS[0];
  // HR may set a rank by hand: it is the floor, points can still lift it higher.
  const byHr = assigned ? RANKS.find((r) => r.level === assigned) : undefined;
  return byHr && byHr.level > byPoints.level ? byHr : byPoints;
}

/** The next rank above the current one and the points still missing (0 when already past it). */
export function nextRankFor(total: number, assigned?: number | null) {
  const current = rankFor(total, assigned);
  const next = RANKS.find((r) => r.level > current.level);
  return next ? { title: next.title, from: next.from, missing: Math.max(0, next.from - total) } : null;
}

/** One star for every 100 points. */
export const starsFor = (total: number) => Math.max(0, Math.floor(total / 100));

export const NOMINATIONS = [
  { key: 'general', title: 'Oylik Generali', icon: '🏆', meaning: 'Oyning eng yuqori balli va tushumi' },
  { key: 'innovator', title: 'Kreativ Boshqaruvchi', icon: '💡', meaning: 'Eng yaxshi takliflar' },
  { key: 'reader', title: 'Bilim Sherifi', icon: '📚', meaning: 'Kitobxonlik, malaka oshirish va bilim testi' },
  { key: 'discipline', title: 'Temir Intizom', icon: '🛡', meaning: 'Oy davomida birorta jarima olmagan' },
  { key: 'clients', title: "Mijozlar Do'sti", icon: '🤝', meaning: "Mijozlardan eng ko'p e'tirof" },
] as const;
