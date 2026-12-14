/**
 * HR side of the live Face ID sync (status, "sync now", linking terminal people to
 * employees) and check-ins HR enters by hand when someone could not scan.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { addManualCheckin, deleteManualCheckins, deleteNote, saveNotes } from '../attendanceActions.ts';
import { audit } from '../audit.ts';
import { requireRole } from '../auth.ts';
import { config } from '../config.ts';
import { applySchedules, syncDavomat } from '../davomat.ts';
import { createEmployeesFromDavomat } from '../davomatEmployees.ts';
import { NOTE_LABEL, pushNote, pushNotesLater } from '../davomatNotes.ts';
import { pool, query, queryOne, transaction } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { buildMatcher, localNow } from './attendance.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Vaqt HH:MM formatida');

export async function attendanceSyncRoutes(app: FastifyInstance) {
  app.get('/api/attendance/davomat', async (req) => {
    requireRole(req, 'hr_admin');
    const state = await queryOne<{
      last_run_at: Date | null;
      last_success_at: Date | null;
      last_error: string | null;
      events_imported: number;
    }>('SELECT last_run_at, last_success_at, last_error, events_imported FROM davomat_sync_state');
    const people = await query<{
      emp_no: string;
      name: string;
      work_start: string | null;
      work_end: string | null;
      active: boolean;
      employee_id: number | null;
      employee_name: string | null;
      events: number;
      unlinked: number;
      last_seen: string | null;
    }>(
      `SELECT p.emp_no, p.name, left(p.work_start::text, 5) AS work_start, left(p.work_end::text, 5) AS work_end, p.active,
              e.id AS employee_id, concat_ws(' ', e.last_name, e.first_name) AS employee_name,
              COALESCE(ev.events, 0)::int AS events, COALESCE(ev.unlinked, 0)::int AS unlinked, ev.last_seen
         FROM davomat_people p
         LEFT JOIN employees e ON e.device_person_id = p.emp_no
         LEFT JOIN (SELECT device_person_id, count(*) AS events, count(*) FILTER (WHERE employee_id IS NULL) AS unlinked,
                           max(event_at)::text AS last_seen
                      FROM attendance_events WHERE source = 'davomat' GROUP BY 1) ev ON ev.device_person_id = p.emp_no
        ORDER BY (e.id IS NOT NULL), p.active DESC, lower(p.name)`
    );
    // Suggest an employee by name for people not linked yet; HR confirms.
    const match = await buildMatcher(pool);
    const carded = new Set(
      (await query<{ id: number }>('SELECT id FROM employees WHERE device_person_id IS NOT NULL')).map((r) => r.id)
    );
    return {
      configured: Boolean(config.davomatDatabaseUrl),
      intervalSeconds: config.davomatSyncSeconds,
      lastRunAt: state?.last_run_at ?? null,
      lastSuccessAt: state?.last_success_at ?? null,
      lastError: state?.last_error ?? null,
      eventsImported: state?.events_imported ?? 0,
      people: people.map((p) => {
        const guess = p.employee_id ? null : match(null, p.name);
        // An employee whose card carries another terminal id is a namesake, not a match.
        const suggested = guess !== null && carded.has(guess) ? null : guess;
        return {
          empNo: p.emp_no,
          name: p.name,
          workStart: p.work_start,
          workEnd: p.work_end,
          active: p.active,
          employeeId: p.employee_id,
          employeeName: p.employee_id ? p.employee_name : null,
          suggestedEmployeeId: suggested,
          events: p.events,
          unlinked: p.unlinked,
          lastSeen: p.last_seen,
        };
      }),
    };
  });

  app.post('/api/attendance/davomat/sync', async (req) => {
    requireRole(req, 'hr_admin');
    if (!config.davomatDatabaseUrl) throw new HttpError(400, "Davomat tizimi ulanmagan (DAVOMAT_DATABASE_URL sozlanmagan).");
    try {
      return await syncDavomat();
    } catch (err) {
      req.log.warn({ err }, 'davomat sync failed');
      throw new HttpError(502, "Davomat tizimiga ulanib bo'lmadi. Birozdan keyin qayta urinib ko'ring.");
    }
  });

  /** Links a terminal person to an employee (or unlinks with employeeId null). */
  app.post('/api/attendance/davomat/link', async (req) => {
    requireRole(req, 'hr_admin');
    const b = z
      .object({ empNo: z.string().min(1).max(64), employeeId: z.number().int().positive().nullable() })
      .parse(req.body);
    return transaction(async (db) => {
      const person = await queryOne<{ name: string }>('SELECT name FROM davomat_people WHERE emp_no = $1', [b.empNo], db);
      if (!person) throw notFound('Davomat tizimidagi xodim');
      const current = await queryOne<{ id: number }>('SELECT id FROM employees WHERE device_person_id = $1', [b.empNo], db);

      if (b.employeeId === null) {
        if (current) {
          await query('UPDATE employees SET device_person_id = NULL, work_start = NULL, work_end = NULL WHERE id = $1', [current.id], db);
          await query("UPDATE attendance_events SET employee_id = NULL WHERE device_person_id = $1 AND source <> 'manual'", [b.empNo], db);
          await audit(req, 'unlink_device', 'attendance', current.id, { empNo: b.empNo }, db);
        }
        return { linked: 0 };
      }

      const emp = await queryOne<{ device_person_id: string | null; status: string; name: string }>(
        `SELECT device_person_id, status::text, concat_ws(' ', last_name, first_name) AS name FROM employees WHERE id = $1`,
        [b.employeeId],
        db
      );
      if (!emp) throw notFound('Xodim');
      if (emp.status === 'dismissed') throw new HttpError(400, "Ishdan bo'shagan xodimga bog'lab bo'lmaydi.");
      if (current && current.id !== b.employeeId)
        throw new HttpError(409, "Bu Face ID boshqa xodimga bog'langan. Avval uni ajrating.");
      if (emp.device_person_id && emp.device_person_id !== b.empNo)
        throw new HttpError(409, `${emp.name} kartasida boshqa Face ID (${emp.device_person_id}) yozilgan. Avval uni ajrating.`);

      await query('UPDATE employees SET device_person_id = $2 WHERE id = $1', [b.employeeId, b.empNo], db);
      // Every check-in of this terminal id belongs to this employee, including name guesses.
      const r = await query(
        "UPDATE attendance_events SET employee_id = $1 WHERE device_person_id = $2 AND source <> 'manual' RETURNING id",
        [b.employeeId, b.empNo],
        db
      );
      await applySchedules(db);
      await audit(req, 'link_device', 'attendance', b.employeeId, { empNo: b.empNo, events: r.length }, db);
      return { linked: r.length };
    });
  });

  /** Creates portal employees for terminal people nobody is linked to yet. */
  app.post('/api/attendance/davomat/create', async (req) => {
    const user = requireRole(req, 'hr_admin');
    const b = z.object({ empNos: z.array(z.string().min(1).max(64)).min(1).max(500) }).parse(req.body);
    return transaction(async (db) => {
      const people = await query<{ emp_no: string; name: string; work_start: string | null; work_end: string | null; first_seen: string | null }>(
        `SELECT p.emp_no, p.name, left(p.work_start::text, 5) AS work_start, left(p.work_end::text, 5) AS work_end,
                (SELECT min(event_at)::date::text FROM attendance_events ev WHERE ev.device_person_id = p.emp_no) AS first_seen
           FROM davomat_people p WHERE p.emp_no = ANY($1::text[]) ORDER BY p.emp_no`,
        [b.empNos],
        db
      );
      const r = await createEmployeesFromDavomat(
        people.map((p) => ({ empNo: p.emp_no, name: p.name, workStart: p.work_start, workEnd: p.work_end, firstSeen: p.first_seen })),
        { userId: user.id, username: user.username },
        localNow().today,
        db
      );
      return { created: r.created.length, skipped: r.skipped };
    });
  });

  // ---- Check-ins entered by HR -------------------------------------------------------

  app.get('/api/attendance/manual', async (req) => {
    requireRole(req, 'hr_admin');
    const { date } = z.object({ date: isoDate.default(localNow().today) }).parse(req.query);
    return query(
      `SELECT ev.id, ev.employee_id AS "employeeId", concat_ws(' ', e.last_name, e.first_name) AS "fullName",
              left(ev.event_at::text, 16) AS "at", ev.note, COALESCE(u.username, ev.actor_name) AS "createdBy", ev.created_at AS "createdAt"
         FROM attendance_events ev
         JOIN employees e ON e.id = ev.employee_id
         LEFT JOIN users u ON u.id = ev.created_by
        WHERE ev.source = 'manual' AND ev.event_at >= $1::date AND ev.event_at < $1::date + 1
        ORDER BY ev.event_at, ev.id`,
      [date]
    );
  });

  app.post('/api/attendance/manual', async (req, reply) => {
    const user = requireRole(req, 'hr_admin');
    const b = z
      .object({
        employeeId: z.number().int().positive(),
        date: isoDate,
        time: hhmm,
        note: z.string().trim().min(3, 'Sababini yozing').max(300),
      })
      .parse(req.body);
    const id = await addManualCheckin(b, { userId: user.id, name: null });
    await audit(req, 'manual_checkin', 'attendance', b.employeeId, { at: `${b.date} ${b.time}`, note: b.note });
    reply.code(201);
    return { id };
  });

  app.delete<{ Params: { id: string } }>('/api/attendance/manual/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await deleteManualCheckins({ id });
    if (!row) throw notFound('Qo\'lda kiritilgan vaqt');
    await audit(req, 'delete_manual_checkin', 'attendance', row.employee_id, { at: row.at });
    return { ok: true };
  });

  // ---- Day notes by HR: "Sababli kelmadi", "Ta'tilda" or a comment ---------------------

  const noteSelect = `SELECT n.id, n.employee_id AS "employeeId", concat_ws(' ', e.last_name, e.first_name) AS "fullName",
              n.day::text AS date, n.kind, n.note, COALESCE(u.username, n.actor_name) AS "createdBy", n.updated_at AS "updatedAt",
              n.davomat_state AS "davomatState", n.davomat_error AS "davomatError", n.davomat_sent_at AS "davomatSentAt",
              n.leave_request_id AS "leaveRequestId"
         FROM attendance_notes n
         JOIN employees e ON e.id = n.employee_id
         LEFT JOIN users u ON u.id = n.created_by`;

  app.get('/api/attendance/notes', async (req) => {
    requireRole(req, 'hr_admin');
    const { date } = z.object({ date: isoDate.default(localNow().today) }).parse(req.query);
    return query(`${noteSelect} WHERE n.day = $1 ORDER BY lower(e.last_name), lower(e.first_name)`, [date]);
  });

  /**
   * One note per employee and day: saving again replaces it. With dateTo, every working day
   * from date to dateTo gets it (days off are skipped). Sent on to the Face ID system.
   */
  app.put('/api/attendance/notes', async (req) => {
    const user = requireRole(req, 'hr_admin');
    const b = z
      .object({
        employeeId: z.number().int().positive(),
        date: isoDate,
        dateTo: isoDate.nullish(),
        kind: z.enum(['excused', 'leave', 'note']),
        note: z.string().trim().max(300).default(''),
      })
      .refine((x) => x.kind !== 'note' || x.note.length >= 3, { message: 'Izohni yozing', path: ['note'] })
      .refine((x) => !x.dateTo || x.dateTo >= x.date, { message: "«Gacha» sanasi boshlanish sanasidan oldin bo'lmasin", path: ['dateTo'] })
      .refine((x) => !x.dateTo || (Date.parse(x.dateTo) - Date.parse(x.date)) / 86_400_000 <= 92, {
        message: "Bir yo'la ko'pi bilan 3 oy kiritiladi",
        path: ['dateTo'],
      })
      .parse(req.body);
    const ids = await saveNotes(b, { userId: user.id, name: null });
    if (b.dateTo && b.dateTo !== b.date) {
      await audit(req, 'attendance_note', 'attendance', b.employeeId, { date: b.date, dateTo: b.dateTo, kind: b.kind, note: b.note, days: ids.length });
      pushNotesLater(ids);
      return { days: ids.length };
    }
    await audit(req, 'attendance_note', 'attendance', b.employeeId, { date: b.date, kind: b.kind, note: b.note });
    await pushNote(ids[0]);
    return { days: 1, ...(await queryOne(`${noteSelect} WHERE n.id = $1`, [ids[0]])) };
  });

  app.delete<{ Params: { id: string } }>('/api/attendance/notes/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const row = await deleteNote({ id });
    if (!row) throw notFound('Izoh');
    await audit(req, 'delete_attendance_note', 'attendance', row.employee_id, { date: row.day, kind: row.kind });
    return { ok: true, davomatError: row.davomatError, label: NOTE_LABEL[row.kind as keyof typeof NOTE_LABEL] };
  });
}
