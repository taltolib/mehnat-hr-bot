import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertCanReview, employeeScope, headsOfEmployee } from '../access.ts';
import { audit } from '../audit.ts';
import { requireRole, requireUser, type SessionUser, isHr } from '../auth.ts';
import { query, queryOne, transaction, type Db } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { deleteFileRow, removeFromDisk } from '../files.ts';
import { allActiveUsers, notifyUsers, userOfEmployee, usersWithRole, without } from '../notify.ts';
import { awardCertificatePoints, CERTIFICATE_POINTS, revokeCertificatePoints } from './rating.ts';
import { syncLeaveRequestNotes } from '../davomatNotes.ts';

/** HR and department heads see every document of the staff in their scope, confidential ones too. */
export const seesConfidential = (user: SessionUser): boolean => isHr(user) || user.role === 'dept_head';

const DECISION: Record<string, string> = { approved: 'tasdiqlandi', rejected: 'rad etildi', pending: "qayta ko'rib chiqishga qaytarildi" };

/** Tell HR (and optionally the director) that an employee sent something for review. */
async function notifySubmission(
  user: SessionUser,
  employeeId: number,
  what: string,
  link: string,
  key: string,
  db: Db,
  alsoDirector = false
) {
  if (isHr(user)) return;
  const emp = await queryOne<{ name: string }>(
    `SELECT concat_ws(' ', last_name, first_name) AS name FROM employees WHERE id = $1`,
    [employeeId],
    db
  );
  const to = [
    ...(await usersWithRole(alsoDirector ? ['hr_admin', 'director', 'founder'] : ['hr_admin'], db)),
    // The department head who looks after this employee may decide too.
    ...(await headsOfEmployee(employeeId, db)),
  ];
  await notifyUsers(without(to, user.id), {
    kind: 'submission',
    title: `${what}: ${emp?.name ?? ''}`,
    body: 'Tasdiqlash kutilmoqda',
    link,
    dedupeKey: key,
  }, db);
}

async function notifyDecision(employeeId: number, what: string, title: string, status: string, comment: string | null, link: string, key: string) {
  await notifyUsers(await userOfEmployee(employeeId), {
    kind: 'review',
    title: `${what} ${DECISION[status] ?? status}: ${title}`,
    body: comment,
    link,
    dedupeKey: key,
  });
}

const idParam = z.coerce.number().int().positive();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Sana YYYY-MM-DD formatida bo'lishi kerak");
const optDate = isoDate.nullish().transform((v) => v ?? null);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

/** Document categories only HR admin and the employee themselves may see. */
/** Seen only by HR, the department head and the employee: records about health, police, identity and home. */
export const CONFIDENTIAL_CATEGORIES = ['criminal_record', 'narcology', 'psychiatric', 'medical', 'passport', 'residence', 'military', 'mymehnat', 'contract', 'application', 'hiring_order', 'dismissal_order'] as const;

const reviewBody = z.object({
  status: z.enum(['approved', 'rejected', 'pending']),
  comment: optText(500),
});

/**
 * Checks that `user` may submit a record for `employeeId`:
 *  - hr_admin: any non-archived employee
 *  - dept_head: themselves or staff of their department
 *  - director/founder: themselves only, except dismissal_order (needed to archive)
 *  - everyone else: only themselves
 */
async function assertCanSubmitFor(user: SessionUser, employeeId: number, db: Db, category?: string) {
  const scope = employeeScope(user, 2);
  const emp = await queryOne<{ status: string }>(
    `SELECT e.status FROM employees e WHERE e.id = $1 AND ${scope.sql}`,
    [employeeId, ...scope.params],
    db
  );
  if (!emp) throw notFound('Xodim');
  if ((user.role === 'director' || user.role === 'founder') && user.employeeId !== employeeId && category !== 'dismissal_order') {
    throw new HttpError(403, "Bu amal uchun ruxsat yo'q.");
  }
  if (emp.status === 'dismissed') throw new HttpError(400, 'Arxivdagi xodim uchun yozuv qo\'shib bo\'lmaydi.');
}

/** Initial status: HR's own entries are approved unless HR says otherwise; others start pending. */
function initialStatus(user: SessionUser, requested?: 'pending' | 'approved') {
  return isHr(user) ? (requested ?? 'approved') : 'pending';
}

export async function recordRoutes(app: FastifyInstance) {
  // ---- HR documents ------------------------------------------------------

  const docBody = z.object({
    employeeId: z.number().int().positive(),
    category: z.enum(['diploma', 'criminal_record', 'narcology', 'contract', 'application', 'hiring_order', 'dismissal_order', 'other', 'passport', 'psychiatric', 'residence', 'mymehnat', 'medical', 'military']),
    title: z.string().trim().min(2).max(160),
    issuer: optText(160),
    issuedDate: optDate,
    expiryDate: optDate,
    status: z.enum(['pending', 'approved']).optional(),
  });

  app.get('/api/documents', async (req) => {
    const user = requireUser(req);
    const f = z.object({ employeeId: z.coerce.number().int().positive().optional() }).parse(req.query);
    const scope = employeeScope(user, 1);
    const params: unknown[] = [...scope.params];
    let extra = '';
    if (!seesConfidential(user)) {
      params.push(user.employeeId ?? -1, CONFIDENTIAL_CATEGORIES);
      extra += ` AND (d.employee_id = $${params.length - 1} OR NOT (d.category = ANY($${params.length}::doc_category[])))`;
    }
    if (f.employeeId) {
      params.push(f.employeeId);
      extra += ` AND d.employee_id = $${params.length}`;
    }
    return query(
      `SELECT d.id, d.employee_id AS "employeeId", concat_ws(' ', e.last_name, e.first_name) AS "employeeName",
              d.category, d.title, d.issuer, d.issued_date AS "issuedDate", d.expiry_date AS "expiryDate",
              d.status, d.review_comment AS "reviewComment", d.reviewed_at AS "reviewedAt",
              d.created_at AS "createdAt", d.created_by = $${params.length + 1} AS "createdByMe",
              f.id AS "fileId", f.original_name AS "fileName", f.mime_type AS "fileType", f.size_bytes AS "fileSize"
         FROM hr_documents d JOIN employees e ON e.id = d.employee_id
         LEFT JOIN files f ON f.id = d.file_id
        WHERE ${scope.sql}${extra}
        ORDER BY d.created_at DESC`,
      [...params, user.id]
    );
  });

  app.post('/api/documents', async (req, reply) => {
    const user = requireUser(req);
    const body = docBody.parse(req.body);
    if (body.expiryDate && body.issuedDate && body.expiryDate < body.issuedDate) {
      throw new HttpError(400, 'Amal qilish muddati berilgan sanadan oldin bo\'lishi mumkin emas.');
    }
    const row = await transaction(async (db) => {
      await assertCanSubmitFor(user, body.employeeId, db, body.category);
      const r = await queryOne<{ id: number }>(
        `INSERT INTO hr_documents (employee_id, category, title, issuer, issued_date, expiry_date, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [body.employeeId, body.category, body.title, body.issuer, body.issuedDate, body.expiryDate,
         initialStatus(user, body.status), user.id],
        db
      );
      await audit(req, 'create', 'document', r!.id, { employeeId: body.employeeId, category: body.category }, db);
      await notifySubmission(user, body.employeeId, 'Yangi hujjat yuborildi', 'documents', `sub-doc:${r!.id}`, db);
      return r!;
    });
    reply.code(201);
    return row;
  });

  app.post<{ Params: { id: string } }>('/api/documents/:id/review', async (req) => {
    const user = requireUser(req);
    const id = idParam.parse(req.params.id);
    const { status, comment } = reviewBody.parse(req.body);
    const owner = await queryOne<{ employee_id: number }>('SELECT employee_id FROM hr_documents WHERE id = $1', [id]);
    if (!owner) throw notFound('Hujjat');
    await assertCanReview(user, owner.employee_id);
    const r = await query<{ employee_id: number; title: string }>(
      `UPDATE hr_documents SET status = $2, review_comment = $3, reviewed_by = $4, reviewed_at = now(), updated_at = now()
        WHERE id = $1 RETURNING employee_id, title`,
      [id, status, comment, user.id]
    );
    if (!r.length) throw notFound('Hujjat');
    await audit(req, 'review', 'document', id, { status, comment });
    await notifyDecision(r[0].employee_id, 'Hujjat', r[0].title, status, comment, 'documents', `rev-doc:${id}:${Date.now()}`);
    return { id, status };
  });

  /**
   * A wrong document is deleted by HR or the department head who looks after the
   * employee (not their own). The employee is told why and uploads it again.
   */
  app.delete<{ Params: { id: string }; Querystring: { reason?: string } }>('/api/documents/:id', async (req) => {
    const user = requireUser(req);
    const id = idParam.parse(req.params.id);
    const reason = z.string().trim().max(300).optional().parse(req.query.reason) || null;
    const owner = await queryOne<{ employee_id: number }>('SELECT employee_id FROM hr_documents WHERE id = $1', [id]);
    if (!owner) throw notFound('Hujjat');
    await assertCanReview(user, owner.employee_id);
    const { key, r } = await transaction(async (db) => {
      const r = await queryOne<{ employee_id: number; category: string; title: string; file_id: number | null }>(
        'DELETE FROM hr_documents WHERE id = $1 RETURNING employee_id, category, title, file_id',
        [id],
        db
      );
      if (!r) throw notFound('Hujjat');
      await audit(req, 'delete', 'document', id, { employeeId: r.employee_id, category: r.category, title: r.title, reason }, db);
      return { key: await deleteFileRow(r.file_id, db), r };
    });
    await removeFromDisk(key);
    await notifyUsers(without(await userOfEmployee(r.employee_id), user.id), {
      kind: 'review',
      title: `Hujjatingiz o'chirildi: ${r.title}`,
      body: `${reason ? `Sabab: ${reason}. ` : ''}Iltimos, to'g'ri hujjatni qayta yuklang.`,
      link: 'documents',
      dedupeKey: `del-doc:${id}`,
    });
    return { ok: true };
  });

  // ---- Certificates ------------------------------------------------------

  const certBody = z.object({
    employeeId: z.number().int().positive(),
    title: z.string().trim().min(2).max(160),
    provider: z.string().trim().min(2).max(160),
    issuedDate: isoDate,
    expiryDate: optDate,
    /** Points when HR adds it already approved (2-5); otherwise chosen when approving. */
    scorePoints: z.number().int().min(0).max(100).default(0),
    status: z.enum(['pending', 'approved']).optional(),
  });

  app.get('/api/certificates', async (req) => {
    const user = requireUser(req);
    const f = z.object({ employeeId: z.coerce.number().int().positive().optional() }).parse(req.query);
    const scope = employeeScope(user, 1);
    const params: unknown[] = [...scope.params];
    let extra = '';
    if (f.employeeId) {
      params.push(f.employeeId);
      extra = ` AND c.employee_id = $${params.length}`;
    }
    return query(
      `SELECT c.id, c.employee_id AS "employeeId", concat_ws(' ', e.last_name, e.first_name) AS "employeeName",
              c.title, c.provider, c.issued_date AS "issuedDate", c.expiry_date AS "expiryDate",
              c.score_points AS "scorePoints", c.status, c.review_comment AS "reviewComment",
              c.created_at AS "createdAt", c.created_by = $${params.length + 1} AS "createdByMe",
              f.id AS "fileId", f.original_name AS "fileName", f.mime_type AS "fileType", f.size_bytes AS "fileSize"
         FROM certificates c JOIN employees e ON e.id = c.employee_id
         LEFT JOIN files f ON f.id = c.file_id
        WHERE ${scope.sql}${extra}
        ORDER BY c.issued_date DESC, c.id DESC`,
      [...params, user.id]
    );
  });

  app.post('/api/certificates', async (req, reply) => {
    const user = requireUser(req);
    const body = certBody.parse(req.body);
    if (body.expiryDate && body.expiryDate < body.issuedDate) {
      throw new HttpError(400, 'Amal qilish muddati berilgan sanadan oldin bo\'lishi mumkin emas.');
    }
    const row = await transaction(async (db) => {
      await assertCanSubmitFor(user, body.employeeId, db);
      const r = await queryOne<{ id: number }>(
        `INSERT INTO certificates (employee_id, title, provider, issued_date, expiry_date, score_points, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [body.employeeId, body.title, body.provider, body.issuedDate, body.expiryDate, body.scorePoints,
         initialStatus(user, body.status), user.id],
        db
      );
      await audit(req, 'create', 'certificate', r!.id, { employeeId: body.employeeId, title: body.title }, db);
      await notifySubmission(user, body.employeeId, 'Yangi sertifikat yuborildi', 'certificates', `sub-cert:${r!.id}`, db);
      // HR's own entry is approved at once, so it earns its points now.
      if (initialStatus(user, body.status) === 'approved') {
        const points = Math.min(CERTIFICATE_POINTS.max, Math.max(CERTIFICATE_POINTS.min, body.scorePoints || CERTIFICATE_POINTS.max));
        await query('UPDATE certificates SET score_points = $2 WHERE id = $1', [r!.id, points], db);
        await awardCertificatePoints(r!.id, points, user, db);
      }
      return r!;
    });
    reply.code(201);
    return row;
  });

  /**
   * Approving a certificate gives it 2-5 points (the approver's choice, 5 if not given);
   * the employee and everyone else hear about it. Rejecting it later takes them back.
   */
  app.post<{ Params: { id: string } }>('/api/certificates/:id/review', async (req) => {
    const user = requireUser(req);
    const id = idParam.parse(req.params.id);
    const { status, comment } = reviewBody.parse(req.body);
    const { points } = z
      .object({ points: z.number().int().min(CERTIFICATE_POINTS.min).max(CERTIFICATE_POINTS.max).default(CERTIFICATE_POINTS.max) })
      .parse({ points: (req.body as { points?: unknown } | null)?.points ?? undefined });
    const owner = await queryOne<{ employee_id: number }>('SELECT employee_id FROM certificates WHERE id = $1', [id]);
    if (!owner) throw notFound('Sertifikat');
    await assertCanReview(user, owner.employee_id);
    const r = await transaction(async (db) => {
      const rows = await query<{ employee_id: number; title: string }>(
        `UPDATE certificates SET status = $2::approval_status, review_comment = $3, reviewed_by = $4, reviewed_at = now(), updated_at = now(),
                score_points = CASE WHEN $2::approval_status = 'approved' THEN $5 ELSE score_points END
          WHERE id = $1 RETURNING employee_id, title`,
        [id, status, comment, user.id, points],
        db
      );
      if (!rows.length) throw notFound('Sertifikat');
      if (status === 'approved') await awardCertificatePoints(id, points, user, db);
      else await revokeCertificatePoints(id, db);
      return rows;
    });
    await audit(req, 'review', 'certificate', id, { status, comment, ...(status === 'approved' ? { points } : {}) });
    await notifyDecision(r[0].employee_id, 'Sertifikat', r[0].title, status, comment, 'certificates', `rev-cert:${id}:${Date.now()}`);
    return { id, status };
  });

  app.delete<{ Params: { id: string } }>('/api/certificates/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const key = await transaction(async (db) => {
      const r = await queryOne<{ employee_id: number; title: string; file_id: number | null }>(
        'DELETE FROM certificates WHERE id = $1 RETURNING employee_id, title, file_id',
        [id],
        db
      );
      if (!r) throw notFound('Sertifikat');
      await audit(req, 'delete', 'certificate', id, { employeeId: r.employee_id, title: r.title }, db);
      return deleteFileRow(r.file_id, db);
    });
    await removeFromDisk(key);
    return { ok: true };
  });

  // ---- Leave requests ----------------------------------------------------

  /** Types that are an absence with dates (shown in attendance, annual deducts balance). */
  const ABSENCE_TYPES = ['annual', 'unpaid', 'sick', 'business_trip'] as const;
  const REQUEST_TYPES = [...ABSENCE_TYPES, 'resignation', 'material_aid', 'transfer', 'reference', 'other'] as const;
  const REQUEST_TITLE: Record<string, string> = {
    annual: "Ta'til arizasi", unpaid: "Ta'til arizasi", sick: 'Kasallik varaqasi', business_trip: 'Xizmat safari arizasi',
    resignation: "Ishdan bo'shash arizasi", material_aid: 'Moddiy yordam arizasi', transfer: "Lavozimga o'tkazish arizasi",
    reference: "Ma'lumotnoma so'rovi", other: 'Ariza',
  };
  const isAbsence = (t: string) => (ABSENCE_TYPES as readonly string[]).includes(t);

  const leaveBody = z.object({
    employeeId: z.number().int().positive(),
    leaveType: z.enum(REQUEST_TYPES),
    startDate: isoDate.nullish(),
    endDate: isoDate.nullish(),
    subject: z.string().trim().min(2).max(160).nullish(),
    reason: z.string().trim().min(2).max(3000),
  });

  const daysBetween = (a: string, b: string) =>
    Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

  app.get('/api/leave-requests', async (req) => {
    const user = requireUser(req);
    const scope = employeeScope(user, 1);
    return query(
      `SELECT l.id, l.employee_id AS "employeeId", concat_ws(' ', e.last_name, e.first_name) AS "employeeName",
              l.leave_type AS "leaveType", l.start_date AS "startDate", l.end_date AS "endDate",
              l.days_count AS "daysCount", l.subject, l.reason, l.status, l.created_at AS "createdAt",
              f.id AS "fileId", f.original_name AS "fileName", f.mime_type AS "fileType", f.size_bytes AS "fileSize"
         FROM leave_requests l JOIN employees e ON e.id = l.employee_id
         LEFT JOIN files f ON f.id = l.file_id
        WHERE ${scope.sql}
        ORDER BY l.created_at DESC`,
      scope.params
    );
  });

  app.post('/api/leave-requests', async (req, reply) => {
    const user = requireUser(req);
    const body = leaveBody.parse(req.body);
    const leaveManager = isHr(user) || user.role === 'director';
    if (!leaveManager && user.employeeId !== body.employeeId) {
      throw new HttpError(403, "Faqat o'zingiz uchun ariza yubora olasiz.");
    }
    const absence = isAbsence(body.leaveType);
    let startDate: string | null = null, endDate: string | null = null, days: number | null = null;
    if (absence) {
      if (!body.startDate || !body.endDate) throw new HttpError(400, "Boshlanish va tugash sanasini kiriting.");
      startDate = body.startDate; endDate = body.endDate;
      days = daysBetween(startDate, endDate);
      if (days < 1) throw new HttpError(400, "Tugash sanasi boshlanish sanasidan oldin bo'lishi mumkin emas.");
      if (days > 365) throw new HttpError(400, "Muddat juda uzun.");
    }
    if (body.leaveType === 'other' && !body.subject) throw new HttpError(400, 'Ariza mavzusini kiriting.');
    const row = await transaction(async (db) => {
      const emp = await queryOne<{ status: string }>('SELECT status FROM employees WHERE id = $1', [body.employeeId], db);
      if (!emp) throw notFound('Xodim');
      if (emp.status === 'dismissed') throw new HttpError(400, "Arxivdagi xodim uchun ariza berib bo'lmaydi.");
      const r = await queryOne<{ id: number }>(
        `INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days_count, subject, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [body.employeeId, body.leaveType, startDate, endDate, days, body.subject ?? null, body.reason],
        db
      );
      await audit(req, 'create', 'leave_request', r!.id, { employeeId: body.employeeId, type: body.leaveType, days }, db);
      if (!leaveManager) {
        await notifySubmission(user, body.employeeId, `Yangi ${REQUEST_TITLE[body.leaveType].toLowerCase()}`, 'management', `sub-leave:${r!.id}`, db, true);
      }
      return r!;
    });
    reply.code(201);
    return row;
  });

  /**
   * Decision by HR (director, founder) or the department head who looks after the
   * employee. Nobody reviews their own request. Approving annual leave deducts the days.
   */
  app.post<{ Params: { id: string } }>('/api/leave-requests/:id/review', async (req) => {
    const user = requireUser(req);
    const id = idParam.parse(req.params.id);
    const { status } = reviewBody.parse(req.body);
    await transaction(async (db) => {
      const lr = await queryOne<{ employee_id: number; leave_type: string; days_count: number | null; status: string }>(
        'SELECT employee_id, leave_type, days_count, status FROM leave_requests WHERE id = $1 FOR UPDATE',
        [id],
        db
      );
      if (!lr) throw notFound('Ariza');
      await assertCanReview(user, lr.employee_id, db);
      if (lr.employee_id === user.employeeId) {
        throw new HttpError(403, "O'z arizangizni o'zingiz ko'rib chiqa olmaysiz.");
      }
      if (lr.status === status) return;
      if (lr.leave_type === 'annual' && lr.days_count) {
        // +days when undoing an approval, -days when approving.
        const delta = (lr.status === 'approved' ? lr.days_count : 0) - (status === 'approved' ? lr.days_count : 0);
        if (delta !== 0) {
          const upd = await query(
            `UPDATE employees SET vacation_days_left = vacation_days_left + $2, updated_at = now()
              WHERE id = $1 AND vacation_days_left + $2 >= 0 RETURNING id`,
            [lr.employee_id, delta],
            db
          );
          if (!upd.length) throw new HttpError(400, "Xodimda yetarli ta'til kuni qolmagan.");
        }
      }
      await query(
        `UPDATE leave_requests SET status = $2, reviewed_by = $3, reviewed_at = now(), updated_at = now() WHERE id = $1`,
        [id, status, user.id],
        db
      );
      await audit(req, 'review', 'leave_request', id, { status }, db);
      await notifyUsers(await userOfEmployee(lr.employee_id, db), {
        kind: 'review',
        title: `${REQUEST_TITLE[lr.leave_type] ?? 'Ariza'}ngiz ${DECISION[status] ?? status}`,
        link: 'work_leave',
        dedupeKey: `rev-leave:${id}:${Date.now()}`,
      }, db);
    });
    // Approved absence days become day notes (and reach the Face ID system); undoing takes them back.
    await syncLeaveRequestNotes(id).catch((err) => req.log.warn({ err }, 'leave notes'));
    return { id, status };
  });

  // ---- Courses -----------------------------------------------------------

  const courseBody = z.object({
    title: z.string().trim().min(2).max(160),
    category: z.string().trim().min(2).max(60),
    instructor: z.string().trim().min(2).max(100),
    durationHours: z.number().int().min(1).max(1000),
    deadlineDate: optDate,
    status: z.enum(['planned', 'active', 'completed']).default('active'),
  });

  app.get('/api/courses', async (req) => {
    const user = requireUser(req);
    // Assignees: only the people the viewer may see (HR: everyone; a head: their staff).
    const scope = employeeScope(user, 2);
    return query(
      `SELECT c.id, c.title, c.category, c.instructor, c.duration_hours AS "durationHours",
              c.deadline_date AS "deadlineDate", c.status,
              (SELECT count(*) FROM course_enrollments ce WHERE ce.course_id = c.id) AS "enrolledCount",
              COALESCE((SELECT round(avg(progress_percent))::int FROM course_enrollments ce WHERE ce.course_id = c.id), 0)
                AS "averageProgress",
              mine.progress_percent AS "myProgress",
              (mine.assigned_at IS NOT NULL) AS "assignedToMe",
              COALESCE((SELECT json_agg(json_build_object('employeeId', e.id, 'name', concat_ws(' ', e.last_name, e.first_name),
                                                          'progress', ce.progress_percent) ORDER BY e.last_name, e.first_name)
                          FROM course_enrollments ce JOIN employees e ON e.id = ce.employee_id
                         WHERE ce.course_id = c.id AND ce.assigned_at IS NOT NULL AND ${scope.sql}), '[]'::json) AS "assignees"
         FROM courses c
         LEFT JOIN course_enrollments mine ON mine.course_id = c.id AND mine.employee_id = $1
        ORDER BY c.created_at DESC`,
      [user.employeeId ?? -1, ...scope.params]
    );
  });

  app.post('/api/courses', async (req, reply) => {
    requireRole(req, 'hr_admin');
    const body = courseBody.parse(req.body);
    const r = await queryOne<{ id: number }>(
      `INSERT INTO courses (title, category, instructor, duration_hours, deadline_date, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [body.title, body.category, body.instructor, body.durationHours, body.deadlineDate, body.status, req.user!.id]
    );
    await audit(req, 'create', 'course', r!.id, { title: body.title });
    reply.code(201);
    return r;
  });

  app.patch<{ Params: { id: string } }>('/api/courses/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const body = courseBody.partial().parse(req.body);
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const cols: Record<string, string> = {
      title: 'title', category: 'category', instructor: 'instructor',
      durationHours: 'duration_hours', deadlineDate: 'deadline_date', status: 'status',
    };
    const keys = Object.keys(cols).filter((k) => k in raw);
    if (!keys.length) return { id };
    const r = await query(
      `UPDATE courses SET ${keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(', ')}, updated_at = now()
        WHERE id = $1 RETURNING id`,
      [id, ...keys.map((k) => (body as Record<string, unknown>)[k])]
    );
    if (!r.length) throw notFound('Kurs');
    await audit(req, 'update', 'course', id, Object.fromEntries(keys.map((k) => [k, raw[k]])));
    return { id };
  });

  /**
   * HR assigns a course to one or more employees. The list is the full set of
   * assignees: new ones get an enrollment (progress 0) and a notification; ones
   * left out lose the assignment (their enrollment stays only if they made progress).
   */
  app.put<{ Params: { id: string } }>('/api/courses/:id/assignees', async (req) => {
    const user = requireRole(req, 'hr_admin', 'director');
    const id = idParam.parse(req.params.id);
    const { employeeIds } = z.object({ employeeIds: z.array(z.number().int().positive()).max(1000) }).parse(req.body);
    const ids = [...new Set(employeeIds)];
    const added = await transaction(async (db) => {
      const course = await queryOne<{ title: string }>('SELECT title FROM courses WHERE id = $1 FOR UPDATE', [id], db);
      if (!course) throw notFound('Kurs');
      if (ids.length) {
        const ok = await query<{ id: number }>(
          `SELECT id FROM employees WHERE id = ANY($1::int[]) AND status <> 'dismissed'`, [ids], db);
        if (ok.length !== ids.length) throw new HttpError(400, "Tanlangan xodimlardan biri topilmadi yoki arxivda.");
      }
      await query(
        `DELETE FROM course_enrollments WHERE course_id = $1 AND assigned_at IS NOT NULL
            AND NOT (employee_id = ANY($2::int[])) AND progress_percent = 0`, [id, ids], db);
      await query(
        `UPDATE course_enrollments SET assigned_at = NULL, assigned_by = NULL, updated_at = now()
          WHERE course_id = $1 AND assigned_at IS NOT NULL AND NOT (employee_id = ANY($2::int[]))`, [id, ids], db);
      const rows = await query<{ employee_id: number }>(
        `INSERT INTO course_enrollments (course_id, employee_id, assigned_by, assigned_at)
         SELECT $1, x, $3, now() FROM unnest($2::int[]) AS x
         ON CONFLICT (course_id, employee_id) DO UPDATE
           SET assigned_by = EXCLUDED.assigned_by, assigned_at = EXCLUDED.assigned_at, updated_at = now()
           WHERE course_enrollments.assigned_at IS NULL
         RETURNING employee_id`,
        [id, ids, user.id], db);
      await audit(req, 'assign', 'course', id, { employeeIds: ids }, db);
      for (const r of rows) {
        await notifyUsers(await userOfEmployee(r.employee_id, db), {
          kind: 'announcement',
          title: `Sizga kurs biriktirildi: ${course.title}`,
          link: 'learning',
          dedupeKey: `course-assign:${id}:${r.employee_id}:${Date.now()}`,
        }, db);
      }
      return rows.length;
    });
    return { id, assigned: ids.length, added };
  });

  /** The signed-in employee records progress on a course (enrolling on first call). */
  app.post<{ Params: { id: string } }>('/api/courses/:id/progress', async (req) => {
    const user = requireUser(req);
    if (!user.employeeId) throw new HttpError(400, "Akkauntingiz xodim profiliga bog'lanmagan.");
    const id = idParam.parse(req.params.id);
    const { step } = z.object({ step: z.number().int().min(1).max(100).default(20) }).parse(req.body ?? {});
    const course = await queryOne<{ status: string }>('SELECT status FROM courses WHERE id = $1', [id]);
    if (!course) throw notFound('Kurs');
    if (course.status !== 'active') throw new HttpError(400, 'Kurs faol emas.');
    const row = await queryOne<{ progress: number }>(
      `INSERT INTO course_enrollments (course_id, employee_id, progress_percent, completed_at)
       VALUES ($1, $2, LEAST($3, 100), CASE WHEN $3 >= 100 THEN now() END)
       ON CONFLICT (course_id, employee_id) DO UPDATE
         SET progress_percent = LEAST(course_enrollments.progress_percent + $3, 100),
             completed_at = CASE WHEN course_enrollments.progress_percent + $3 >= 100
                                 THEN COALESCE(course_enrollments.completed_at, now()) END,
             updated_at = now()
       RETURNING progress_percent AS progress`,
      [id, user.employeeId, step]
    );
    return { id, myProgress: row!.progress };
  });

  // ---- Announcements -----------------------------------------------------

  const annBody = z.object({
    title: z.string().trim().min(2).max(160),
    summary: z.string().trim().min(4).max(2000),
    category: z.enum(['news', 'hr', 'event', 'recognition']),
    publishDate: isoDate.optional(),
    authorName: z.string().trim().min(2).max(100),
  });

  app.get('/api/announcements', async (req) => {
    requireUser(req);
    return query(
      `SELECT id, title, summary, category, publish_date AS "publishDate", author_name AS "authorName",
              created_at AS "createdAt"
         FROM announcements ORDER BY publish_date DESC, id DESC LIMIT 200`
    );
  });

  app.post('/api/announcements', async (req, reply) => {
    requireRole(req, 'hr_admin');
    const body = annBody.parse(req.body);
    const r = await queryOne<{ id: number }>(
      `INSERT INTO announcements (title, summary, category, publish_date, author_name, created_by)
       VALUES ($1, $2, $3, COALESCE($4::date, current_date), $5, $6) RETURNING id`,
      [body.title, body.summary, body.category, body.publishDate ?? null, body.authorName, req.user!.id]
    );
    await audit(req, 'create', 'announcement', r!.id, { title: body.title });
    await notifyUsers(without(await allActiveUsers(), req.user!.id), {
      kind: 'announcement',
      title: `Yangi e'lon: ${body.title}`,
      body: body.summary.slice(0, 300),
      link: 'notifications',
      dedupeKey: `ann:${r!.id}`,
    });
    reply.code(201);
    return r;
  });

  app.delete<{ Params: { id: string } }>('/api/announcements/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const r = await query('DELETE FROM announcements WHERE id = $1 RETURNING title', [id]);
    if (!r.length) throw notFound("E'lon");
    await audit(req, 'delete', 'announcement', id, r[0]);
    return { ok: true };
  });
}
