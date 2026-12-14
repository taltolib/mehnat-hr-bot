/**
 * Automatic rating points for coming to work on time: +1 for every finished working day
 * the attendance shows as "present" (in before the start time plus the grace minutes).
 * The last days are re-checked on every run, so a correction HR makes later counts:
 * a day that became "present" gets its point, one that no longer is loses it.
 */
import type { SessionUser } from './auth.ts';
import { query, transaction } from './db.ts';
import { classify, dayRows, loadSettings, localNow } from './routes/attendance.ts';
import { announceRank } from './routes/rating.ts';

export const PUNCTUALITY_POINTS = 1;
/** Finished days re-checked on every run. */
const WINDOW_DAYS = 7;

const SYSTEM: SessionUser = {
  id: 0,
  username: 'system',
  role: 'hr_admin',
  employeeId: null,
  departmentId: null,
  mustChangePassword: false,
};

function shift(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function awardPunctuality(today = localNow().today): Promise<{ awarded: number; revoked: number }> {
  const to = shift(today, -1); // only finished days
  const from = shift(today, -WINDOW_DAYS);
  const settings = await loadSettings();
  const rows = await dayRows(SYSTEM, from, to);
  const onTime = new Set<string>();
  for (const r of rows) {
    const d = classify(r, settings, today, 0);
    // Only working days: coming in on a day off is not "on time" for anything.
    if (r.workday && d.status === 'present') onTime.add(`${r.employee_id}|${r.day}`);
  }

  return transaction(async (db) => {
    const existing = await query<{ id: number; employee_id: number; day: string }>(
      `SELECT id, employee_id, ref_date::text AS day FROM rating_entries
        WHERE criterion = 'punctuality' AND status = 'approved' AND ref_date BETWEEN $1 AND $2`,
      [from, to],
      db
    );
    const have = new Set(existing.map((e) => `${e.employee_id}|${e.day}`));
    const touched = new Set<number>();

    let awarded = 0;
    for (const key of onTime) {
      if (have.has(key)) continue;
      const [employeeId, day] = key.split('|');
      const r = await query(
        `INSERT INTO rating_entries (employee_id, period, criterion, points, comment, status, submitted_by_name, reviewed_at, ref_date)
         VALUES ($1, $2, 'punctuality', $3, $4, 'approved', 'Face ID', now(), $5)
         ON CONFLICT (employee_id, ref_date) WHERE criterion = 'punctuality' AND status IN ('pending', 'approved') DO NOTHING
         RETURNING id`,
        [Number(employeeId), day.slice(0, 7), PUNCTUALITY_POINTS, `${day}: o'z vaqtida keldi`, day],
        db
      );
      if (r.length) {
        awarded++;
        touched.add(Number(employeeId));
      }
    }

    // Attendance corrected afterwards (late after all, or the check-in was removed).
    const stale = existing.filter((e) => !onTime.has(`${e.employee_id}|${e.day}`)).map((e) => e.id);
    if (stale.length) {
      await query(
        `UPDATE rating_entries SET status = 'revoked', reviewed_at = now(), review_note = 'Davomat tuzatildi: bu kun vaqtida kelish emas'
          WHERE id = ANY($1::int[])`,
        [stale],
        db
      );
    }

    for (const employeeId of touched) await announceRank(employeeId, db);
    return { awarded, revoked: stale.length };
  });
}
