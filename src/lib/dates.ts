/** Date helpers. API dates are 'YYYY-MM-DD' strings (no timezone). */

const UZ_MONTHS = [
  'yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun',
  'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr',
];

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return [y, m, d];
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "1994-03-15" → "15-mart 1994-yil" */
export function formatDateUz(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = parts(iso);
  return `${d}-${UZ_MONTHS[m - 1]} ${y}-yil`;
}

/** "1994-03-15" → "15-mart" */
export function formatDayMonthUz(iso: string): string {
  const [, m, d] = parts(iso);
  return `${d}-${UZ_MONTHS[m - 1]}`;
}

/** ISO timestamp → "15.03.2026 14:05" in local time */
export function formatDateTime(ts: string | null | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Whole years between birth date and today. */
export function ageYears(birthIso: string, today = todayIso()): number {
  const [by, bm, bd] = parts(birthIso);
  const [ty, tm, td] = parts(today);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

/** "3 yil 4 oy" style tenure between start and end (default today). */
export function tenureLabel(startIso: string, endIso: string | null = null): string {
  const [sy, sm, sd] = parts(startIso);
  const [ey, em, ed] = parts(endIso ?? todayIso());
  let months = (ey - sy) * 12 + (em - sm) - (ed < sd ? 1 : 0);
  if (months < 0) months = 0;
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0 && m === 0) return '1 oydan kam';
  return [y ? `${y} yil` : '', m ? `${m} oy` : ''].filter(Boolean).join(' ');
}

/** Days from today until the given date (negative = in the past). */
export function daysUntil(iso: string, today = todayIso()): number {
  return Math.round((Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** Days until the next birthday (0 = today). Feb 29 birthdays fall on Feb 28 in common years. */
export function daysUntilBirthday(birthIso: string, today = todayIso()): number {
  const [, bm, bd] = parts(birthIso);
  const [ty] = parts(today);
  const next = (year: number) => {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const day = bm === 2 && bd === 29 && !leap ? 28 : bd;
    return `${year}-${String(bm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };
  const thisYear = daysUntil(next(ty), today);
  return thisYear >= 0 ? thisYear : daysUntil(next(ty + 1), today);
}

export function daysLeftLabel(days: number): string {
  if (days === 0) return 'Bugun';
  if (days === 1) return 'Ertaga';
  if (days < 0) return `${-days} kun o'tdi`;
  return `${days} kun qoldi`;
}

/** Current period for evaluations: "YYYY-MM". */
export function currentPeriod(): string {
  return todayIso().slice(0, 7);
}
