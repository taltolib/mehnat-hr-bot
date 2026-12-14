/**
 * What HR does to a person's attendance day, shared by the portal page (Davomat → "Vaqtni
 * qo'lda kiritish", "Holat va izoh") and the Face ID system's Telegram bot. Every change is
 * sent on to the Face ID system (pushDay), so both show the same day.
 */
import { nameKey } from './attendance-import.ts';
import { pushDay, pushNotesLater } from './davomatNotes.ts';
import { query, queryOne } from './db.ts';
import { HttpError, notFound } from './errors.ts';
import { localNow } from './routes/attendance.ts';

export interface Actor {
  /** Portal user, or null for the Telegram bot. */
  userId: number | null;
  /** Shown instead of a username when there is no portal user. */
  name: string | null;
}

export type NoteKindInput = 'excused' | 'leave' | 'note';

async function activeEmployee(employeeId: number) {
  const emp = await queryOne<{ name: string; status: string }>(
    `SELECT concat_ws(' ', last_name, first_name) AS name, status::text FROM employees WHERE id = $1`,
    [employeeId]
  );
  if (!emp) throw notFound('Xodim');
  if (emp.status === 'dismissed') throw new HttpError(400, "Ishdan bo'shagan xodim.");
  return emp;
}

/** A check-in the person could not make on the terminal. Returns the new event id. */
export async function addManualCheckin(
  b: { employeeId: number; date: string; time: string; note: string },
  actor: Actor
): Promise<number> {
  const at = `${b.date} ${b.time}:00`;
  const { today, minutes } = localNow();
  const nowStamp = `${today} ${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`;
  if (at > nowStamp) throw new HttpError(400, "Kelajakdagi vaqtni kiritib bo'lmaydi.");
  const emp = await activeEmployee(b.employeeId);
  const row = await queryOne<{ id: number }>(
    `INSERT INTO attendance_events (employee_id, person_name, name_key, event_at, source, note, created_by, actor_name)
     VALUES ($1, $2, $3, $4, 'manual', $5, $6, $7) ON CONFLICT DO NOTHING RETURNING id`,
    [b.employeeId, emp.name, nameKey(emp.name), at, b.note, actor.userId, actor.name]
  );
  if (!row) throw new HttpError(409, 'Bu xodimga shu vaqt allaqachon yozilgan.');
  pushDayLater(b.employeeId, b.date);
  return row.id;
}

/** Removes hand-entered check-ins: one by id, or all of that person's day. */
export async function deleteManualCheckins(where: { id: number } | { employeeId: number; date: string }) {
  const rows =
    'id' in where
      ? await query<{ employee_id: number; at: string }>(
          "DELETE FROM attendance_events WHERE id = $1 AND source = 'manual' RETURNING employee_id, event_at::text AS at",
          [where.id]
        )
      : await query<{ employee_id: number; at: string }>(
          `DELETE FROM attendance_events WHERE employee_id = $1 AND source = 'manual'
              AND event_at >= $2::date AND event_at < $2::date + 1 RETURNING employee_id, event_at::text AS at`,
          [where.employeeId, where.date]
        );
  for (const r of rows) pushDayLater(r.employee_id, r.at.slice(0, 10));
  return rows;
}

/**
 * One note per employee and day: saving again replaces it. With dateTo, every working day
 * from date to dateTo gets it (days off are skipped). Returns the note ids.
 */
export async function saveNotes(
  b: { employeeId: number; date: string; dateTo?: string | null; kind: NoteKindInput; note: string },
  actor: Actor
): Promise<number[]> {
  await activeEmployee(b.employeeId);
  const to = b.dateTo && b.dateTo !== b.date ? b.dateTo : null;
  const rows = await query<{ id: number }>(
    `INSERT INTO attendance_notes (employee_id, day, kind, note, created_by, actor_name)
     SELECT $1, d::date, $4, $5, $6, $7
       FROM generate_series($2::date, COALESCE($3::date, $2::date), interval '1 day') d, attendance_settings s
      WHERE $3::date IS NULL OR extract(isodow FROM d)::int = ANY(s.work_days)
     ON CONFLICT (employee_id, day) DO UPDATE
        SET kind = EXCLUDED.kind, note = EXCLUDED.note, created_by = EXCLUDED.created_by, actor_name = EXCLUDED.actor_name,
            leave_request_id = NULL, updated_at = now(), davomat_state = 'pending', davomat_error = NULL
     RETURNING id`,
    [b.employeeId, b.date, to, b.kind, b.note, actor.userId, actor.name]
  );
  if (!rows.length) throw new HttpError(400, "Bu oraliqda ish kuni yo'q.");
  return rows.map((r) => r.id);
}

/** Deletes a note (by id, or that person's day) and takes it back from the Face ID system. */
export async function deleteNote(where: { id: number } | { employeeId: number; date: string }) {
  const row =
    'id' in where
      ? await queryOne<{ employee_id: number; day: string; kind: string }>(
          'DELETE FROM attendance_notes WHERE id = $1 RETURNING employee_id, day::text AS day, kind',
          [where.id]
        )
      : await queryOne<{ employee_id: number; day: string; kind: string }>(
          'DELETE FROM attendance_notes WHERE employee_id = $1 AND day = $2 RETURNING employee_id, day::text AS day, kind',
          [where.employeeId, where.date]
        );
  if (!row) return null;
  const davomatError = await pushDay(row.employee_id, row.day);
  return { ...row, davomatError };
}

export { pushNotesLater };

export function pushDayLater(employeeId: number, day: string): void {
  void pushDay(employeeId, day).catch(() => {});
}
