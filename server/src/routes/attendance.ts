import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { nameKey, nameTokens, parseAttendanceFile } from '../attendance-import.ts';
import { audit } from '../audit.ts';
import { requireRole, requireUser, type SessionUser } from '../auth.ts';
import { query, queryOne, transaction, type Db } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Vaqt HH:MM formatida');

export interface AttendanceSettings {
  workStart: string;
  workEnd: string;
  workDays: number[];
  lateGraceMinutes: number;
}

export async function loadSettings(db?: Db): Promise<AttendanceSettings> {
  const s = await queryOne<{ work_start: string; work_end: string; work_days: number[]; late_grace_minutes: number }>(
    'SELECT work_start::text, work_end::text, work_days, late_grace_minutes FROM attendance_settings',
    [],
    db
  );
  return {
    workStart: s!.work_start.slice(0, 5),
    workEnd: s!.work_end.slice(0, 5),
    workDays: s!.work_days.map(Number),
    lateGraceMinutes: s!.late_grace_minutes,
  };
}

/**
 * Builds a matcher from terminal rows to employees:
 *  1. person id registered on the employee card (devicePersonId)
 *  2. a name alias HR linked earlier
 *  3. the name contains the employee's last and first name (any order, Cyrillic/Latin)
 * Ambiguous name matches are left unmatched for HR to resolve.
 */
export async function buildMatcher(db: Db) {
  const emps = await query<{ id: number; last_name: string; first_name: string; device_person_id: string | null }>(
    `SELECT id, last_name, first_name, device_person_id FROM employees WHERE status <> 'dismissed'`,
    [],
    db
  );
  const aliases = await query<{ name_key: string; employee_id: number }>('SELECT name_key, employee_id FROM attendance_name_aliases', [], db);
  const byDeviceId = new Map(emps.filter((e) => e.device_person_id).map((e) => [e.device_person_id!, e.id]));
  const byAlias = new Map(aliases.map((a) => [a.name_key, a.employee_id]));
  const tokenized = emps.map((e) => ({ id: e.id, last: nameTokens(e.last_name), first: nameTokens(e.first_name) }));

  return (personId: string | null, name: string): number | null => {
    if (personId && byDeviceId.has(personId)) return byDeviceId.get(personId)!;
    const key = nameKey(name);
    if (byAlias.has(key)) return byAlias.get(key)!;
    const tokens = new Set(nameTokens(name));
    const hits = tokenized.filter(
      (e) => e.last.length && e.first.length && [...e.last, ...e.first].every((t) => tokens.has(t))
    );
    return hits.length === 1 ? hits[0].id : null;
  };
}

type DayStatus = 'present' | 'late' | 'absent' | 'excused' | 'leave' | 'weekend' | 'not_yet' | 'future';

interface DayRow {
  employee_id: number;
  day: string;
  first_in: string | null;
  last_out: string | null;
  scans: number;
  leave_type: string | null;
  /** HR's note for the day: 'excused' (Sababli kelmadi), 'leave' (Ta'tilda) or 'note'. */
  note_kind?: string | null;
  note?: string | null;
  workday: boolean;
  /** Individual hours from the attendance system; NULL means the company schedule. */
  work_start?: string | null;
  work_end?: string | null;
}

function minutesOf(ts: string): number {
  const t = ts.slice(11, 16);
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
}

export function classify(r: DayRow, s: AttendanceSettings, today: string, nowMinutes: number) {
  const start = minutesOf(`0000-00-00 ${r.work_start ? r.work_start.slice(0, 5) : s.workStart}`);
  const end = minutesOf(`0000-00-00 ${r.work_end ? r.work_end.slice(0, 5) : s.workEnd}`);
  let status: DayStatus;
  let lateMinutes = 0;
  let earlyLeaveMinutes = 0;
  if (r.leave_type) status = 'leave';
  else if (r.first_in) {
    const inMin = minutesOf(r.first_in);
    lateMinutes = Math.max(0, inMin - start);
    status = lateMinutes > s.lateGraceMinutes ? 'late' : 'present';
    if (r.scans > 1 && r.last_out && r.day < today) earlyLeaveMinutes = Math.max(0, end - minutesOf(r.last_out));
  } else if (!r.workday) status = 'weekend';
  else if (r.day > today) status = 'future';
  else if (r.day === today && nowMinutes < start + s.lateGraceMinutes) status = 'not_yet';
  else status = 'absent';
  // HR's word on the day: on leave counts as leave; excused only for a day not come in.
  if (r.note_kind === 'leave' && status !== 'leave') status = 'leave';
  else if (r.note_kind === 'excused' && !r.first_in && status !== 'leave' && status !== 'weekend') status = 'excused';
  return {
    date: r.day,
    status,
    firstIn: r.first_in ? r.first_in.slice(11, 16) : null,
    lastOut: r.last_out && r.scans > 1 ? r.last_out.slice(11, 16) : null,
    scans: r.scans,
    lateMinutes: status === 'late' ? lateMinutes : 0,
    earlyLeaveMinutes,
    leaveType: r.leave_type,
    noteKind: (r.note_kind ?? null) as 'excused' | 'leave' | 'note' | null,
    note: r.note || null,
  };
}

export function localNow() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return { today: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, minutes: d.getHours() * 60 + d.getMinutes() };
}

/** Per-employee, per-day rows for employees visible to `user` in [from, to]. */
export async function dayRows(user: SessionUser, from: string, to: string, employeeId?: number) {
  const scope = employeeScope(user, 3);
  const params: unknown[] = [from, to, ...scope.params];
  let empFilter = '';
  if (employeeId) {
    params.push(employeeId);
    empFilter = ` AND e.id = $${params.length}`;
  }
  return query<DayRow & { full_name: string; department_name: string | null; position_title: string | null }>(
    `WITH days AS (SELECT d::date AS day FROM generate_series($1::date, $2::date, interval '1 day') d),
          s AS (SELECT work_days FROM attendance_settings),
          emps AS (
            SELECT e.id, e.hire_date, e.work_start::text AS work_start, e.work_end::text AS work_end,
                   concat_ws(' ', e.last_name, e.first_name) AS full_name,
                   dep.name AS department_name, p.title AS position_title
              FROM employees e
              LEFT JOIN departments dep ON dep.id = e.department_id
              LEFT JOIN positions p ON p.id = e.position_id
             WHERE e.status <> 'dismissed' AND ${scope.sql}${empFilter}),
          ev AS (
            SELECT employee_id, event_at::date AS day, min(event_at)::text AS first_in, max(event_at)::text AS last_out,
                   count(*)::int AS scans
              FROM attendance_events
             WHERE employee_id IS NOT NULL AND event_at >= $1::date AND event_at < $2::date + 1
             GROUP BY 1, 2),
          lv AS (
            SELECT DISTINCT ON (l.employee_id, d.day) l.employee_id, d.day, l.leave_type::text AS leave_type
              FROM leave_requests l JOIN days d ON d.day BETWEEN l.start_date AND l.end_date
             WHERE l.status = 'approved' AND l.leave_type IN ('annual', 'unpaid', 'sick', 'business_trip'))
     SELECT emps.id AS employee_id, emps.full_name, emps.department_name, emps.position_title, emps.work_start, emps.work_end,
            days.day::text AS day, ev.first_in, ev.last_out, COALESCE(ev.scans, 0) AS scans, lv.leave_type,
            an.kind AS note_kind, an.note,
            (extract(isodow FROM days.day)::int = ANY(s.work_days)) AS workday
       FROM emps CROSS JOIN days CROSS JOIN s
       LEFT JOIN ev ON ev.employee_id = emps.id AND ev.day = days.day
       LEFT JOIN lv ON lv.employee_id = emps.id AND lv.day = days.day
       LEFT JOIN attendance_notes an ON an.employee_id = emps.id AND an.day = days.day
      WHERE days.day >= emps.hire_date
      ORDER BY lower(emps.full_name), days.day`,
    params
  );
}

export async function attendanceRoutes(app: FastifyInstance) {
  app.get('/api/attendance/settings', async (req) => {
    requireUser(req);
    return loadSettings();
  });

  app.put('/api/attendance/settings', async (req) => {
    requireRole(req, 'hr_admin');
    const b = z
      .object({
        workStart: hhmm,
        workEnd: hhmm,
        workDays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
        lateGraceMinutes: z.number().int().min(0).max(180),
      })
      .parse(req.body);
    if (b.workEnd <= b.workStart) throw new HttpError(400, "Ish tugash vaqti boshlanishidan keyin bo'lishi kerak.");
    await query(
      `UPDATE attendance_settings SET work_start = $1, work_end = $2, work_days = $3, late_grace_minutes = $4, updated_at = now()`,
      [b.workStart, b.workEnd, [...new Set(b.workDays)].sort(), b.lateGraceMinutes]
    );
    await audit(req, 'update', 'attendance_settings', null, b);
    return loadSettings();
  });

  /** HR uploads the terminal software export (.xlsx / .csv). Re-importing the same rows is safe. */
  app.post('/api/attendance/import', async (req) => {
    const user = requireRole(req, 'hr_admin');
    if (!req.isMultipart()) throw new HttpError(400, 'Fayl multipart/form-data sifatida yuborilishi kerak.');
    const part = await req.file();
    if (!part) throw new HttpError(400, 'Fayl tanlanmagan.');
    const buf = await part.toBuffer().catch(() => {
      throw new HttpError(413, 'Fayl juda katta (10 MB gacha).');
    });
    const { events, skipped } = await parseAttendanceFile(buf, part.filename || 'davomat.xlsx');
    if (events.length === 0) throw new HttpError(400, "Faylda kelib-ketish yozuvlari topilmadi.");

    return transaction(async (db) => {
      const match = await buildMatcher(db);
      const imp = await queryOne<{ id: number }>(
        `INSERT INTO attendance_imports (file_name, uploaded_by, rows_total, rows_matched, rows_unmatched, rows_duplicate)
         VALUES ($1, $2, 0, 0, 0, 0) RETURNING id`,
        [(part.filename || 'davomat').slice(0, 255), user.id],
        db
      );
      let matched = 0;
      let unmatched = 0;
      let duplicate = 0;
      const unmatchedNames = new Map<string, number>();
      for (const ev of events) {
        const employeeId = match(ev.personId, ev.name);
        const key = nameKey(ev.name);
        const r = await query(
          `INSERT INTO attendance_events (employee_id, device_person_id, person_name, name_key, event_at, import_id)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (name_key, event_at) DO NOTHING RETURNING id`,
          [employeeId, ev.personId, ev.name, key, ev.eventAt, imp!.id],
          db
        );
        if (!r.length) duplicate++;
        else if (employeeId) matched++;
        else {
          unmatched++;
          unmatchedNames.set(ev.name, (unmatchedNames.get(ev.name) ?? 0) + 1);
        }
      }
      const times = events.map((e) => e.eventAt).sort();
      await query(
        `UPDATE attendance_imports SET rows_total = $2, rows_matched = $3, rows_unmatched = $4, rows_duplicate = $5,
                period_from = $6, period_to = $7 WHERE id = $1`,
        [imp!.id, events.length, matched, unmatched, duplicate, times[0], times[times.length - 1]],
        db
      );
      await audit(req, 'import', 'attendance', imp!.id, { file: part.filename, total: events.length, matched, unmatched, duplicate, skipped }, db);
      return {
        importId: imp!.id,
        total: events.length,
        matched,
        unmatched,
        duplicate,
        skipped,
        periodFrom: times[0],
        periodTo: times[times.length - 1],
        unmatchedNames: [...unmatchedNames.entries()].map(([name, count]) => ({ name, count })),
      };
    });
  });

  app.get('/api/attendance/imports', async (req) => {
    requireRole(req, 'hr_admin');
    return query(
      `SELECT i.id, i.file_name AS "fileName", u.username AS "uploadedBy", i.rows_total AS "total",
              i.rows_matched AS "matched", i.rows_unmatched AS "unmatched", i.rows_duplicate AS "duplicate",
              i.period_from::text AS "periodFrom", i.period_to::text AS "periodTo", i.created_at AS "createdAt"
         FROM attendance_imports i LEFT JOIN users u ON u.id = i.uploaded_by
        ORDER BY i.id DESC LIMIT 50`
    );
  });

  /** Terminal names not yet linked to an employee. */
  app.get('/api/attendance/unmatched', async (req) => {
    requireRole(req, 'hr_admin');
    return query(
      `SELECT name_key AS "nameKey", min(person_name) AS "name", min(device_person_id) AS "devicePersonId",
              count(*)::int AS "count", max(event_at)::text AS "lastSeen"
         FROM attendance_events
        WHERE employee_id IS NULL
          -- people of the live Face ID system are linked on their own panel
          AND (device_person_id IS NULL OR device_person_id NOT IN (SELECT emp_no FROM davomat_people))
        GROUP BY name_key ORDER BY count(*) DESC LIMIT 500`
    );
  });

  /** Link a terminal name to an employee once; all its past and future check-ins are matched. */
  app.post('/api/attendance/aliases', async (req) => {
    requireRole(req, 'hr_admin');
    const b = z.object({ nameKey: z.string().min(1).max(200), employeeId: z.number().int().positive() }).parse(req.body);
    return transaction(async (db) => {
      if (!(await queryOne('SELECT 1 FROM employees WHERE id = $1', [b.employeeId], db))) throw notFound('Xodim');
      await query(
        `INSERT INTO attendance_name_aliases (name_key, employee_id, created_by) VALUES ($1, $2, $3)
         ON CONFLICT (name_key) DO UPDATE SET employee_id = EXCLUDED.employee_id`,
        [b.nameKey, b.employeeId, req.user!.id],
        db
      );
      const r = await query(
        'UPDATE attendance_events SET employee_id = $2 WHERE name_key = $1 AND employee_id IS NULL RETURNING id',
        [b.nameKey, b.employeeId],
        db
      );
      await audit(req, 'link_name', 'attendance', b.employeeId, { nameKey: b.nameKey, events: r.length }, db);
      return { linked: r.length };
    });
  });

  /** One day for every visible employee, with a summary. */
  app.get('/api/attendance/daily', async (req) => {
    const user = requireUser(req);
    const { today, minutes } = localNow();
    const { date } = z.object({ date: isoDate.default(today) }).parse(req.query);
    const settings = await loadSettings();
    const rows = await dayRows(user, date, date);
    const items = rows.map((r) => ({
      employeeId: r.employee_id,
      fullName: r.full_name,
      departmentName: r.department_name,
      positionTitle: r.position_title,
      ...classify(r, settings, today, minutes),
    }));
    const summary = { present: 0, late: 0, absent: 0, excused: 0, leave: 0, weekend: 0, not_yet: 0, future: 0 } as Record<DayStatus, number>;
    for (const i of items) summary[i.status]++;
    return { date, settings, summary, items };
  });

  /** A month for one employee (own record, or anyone in the viewer's scope). */
  app.get<{ Params: { id: string } }>('/api/attendance/employee/:id', async (req) => {
    const user = requireUser(req);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { today, minutes } = localNow();
    const { month } = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).default(today.slice(0, 7)) }).parse(req.query);
    const [y, m] = month.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const settings = await loadSettings();
    const rows = await dayRows(user, `${month}-01`, `${month}-${String(last).padStart(2, '0')}`, id);
    if (!rows.length) {
      const scope = employeeScope(user, 2);
      const visible = await queryOne(`SELECT 1 FROM employees e WHERE e.id = $1 AND ${scope.sql}`, [id, ...scope.params]);
      if (!visible) throw notFound('Xodim');
    }
    const days = rows.map((r) => classify(r, settings, today, minutes));
    const totals = {
      workdays: days.filter((d) => d.status !== 'weekend' && d.status !== 'future').length,
      present: days.filter((d) => d.status === 'present').length,
      late: days.filter((d) => d.status === 'late').length,
      absent: days.filter((d) => d.status === 'absent').length,
      excused: days.filter((d) => d.status === 'excused').length,
      leave: days.filter((d) => d.status === 'leave').length,
      lateMinutes: days.reduce((s, d) => s + d.lateMinutes, 0),
    };
    return { month, settings, totals, days };
  });
}
