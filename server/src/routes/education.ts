import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { audit } from '../audit.ts';
import { requireRole, requireUser, isHr as hasHrRights } from '../auth.ts';
import { query, queryOne, transaction } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { deleteFileRow, removeFromDisk } from '../files.ts';
import { notifyUsers, userOfEmployee, usersWithRole, without } from '../notify.ts';

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const body = z.object({
  employeeId: z.number().int().positive(),
  institution: z.string().trim().min(2).max(200),
  degree: z.enum(['bachelor', 'master', 'phd', 'specialist', 'vocational', 'other']),
  specialty: z.string().trim().min(2).max(200),
  field: optText(200),
  diplomaNumber: optText(40),
  graduationYear: z.number().int().min(1950).max(2100),
});

const DECISION: Record<string, string> = { approved: 'tasdiqlandi', rejected: 'rad etildi', pending: "qayta ko'rib chiqishga qaytarildi" };

export async function educationRoutes(app: FastifyInstance) {
  app.get('/api/education', async (req) => {
    const user = requireUser(req);
    const f = z.object({ employeeId: z.coerce.number().int().positive().optional() }).parse(req.query);
    const scope = employeeScope(user, 1);
    const params: unknown[] = [...scope.params];
    let extra = '';
    if (f.employeeId) {
      params.push(f.employeeId);
      extra = ` AND ed.employee_id = $${params.length}`;
    }
    return query(
      `SELECT ed.id, ed.employee_id AS "employeeId", concat_ws(' ', e.last_name, e.first_name) AS "employeeName",
              ed.institution, ed.degree, ed.specialty, ed.field, ed.diploma_number AS "diplomaNumber",
              ed.graduation_year AS "graduationYear", ed.status, ed.review_comment AS "reviewComment",
              ed.created_at AS "createdAt",
              f.id AS "fileId", f.original_name AS "fileName", f.mime_type AS "fileType", f.size_bytes AS "fileSize"
         FROM education ed JOIN employees e ON e.id = ed.employee_id
         LEFT JOIN files f ON f.id = ed.file_id
        WHERE ${scope.sql}${extra}
        ORDER BY ed.graduation_year DESC, ed.id DESC`,
      params
    );
  });

  /** The employee adds their own record (pending); HR may add for anyone (approved). */
  app.post('/api/education', async (req, reply) => {
    const user = requireUser(req);
    const b = body.parse(req.body);
    const isHr = hasHrRights(user);
    if (!isHr && user.employeeId !== b.employeeId) throw new HttpError(403, "Faqat o'zingizning ma'lumotingizni qo'sha olasiz.");
    const row = await transaction(async (db) => {
      const emp = await queryOne<{ status: string; name: string }>(
        `SELECT status, concat_ws(' ', last_name, first_name) AS name FROM employees WHERE id = $1`,
        [b.employeeId],
        db
      );
      if (!emp) throw notFound('Xodim');
      if (emp.status === 'dismissed') throw new HttpError(400, "Arxivdagi xodim uchun yozuv qo'shib bo'lmaydi.");
      const r = await queryOne<{ id: number }>(
        `INSERT INTO education (employee_id, institution, degree, specialty, field, diploma_number, graduation_year, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [b.employeeId, b.institution, b.degree, b.specialty, b.field, b.diplomaNumber, b.graduationYear, isHr ? 'approved' : 'pending', user.id],
        db
      );
      await audit(req, 'create', 'education', r!.id, { employeeId: b.employeeId, institution: b.institution }, db);
      if (!isHr) {
        await notifyUsers(without(await usersWithRole(['hr_admin'], db), user.id), {
          kind: 'submission',
          title: `Ta'lim ma'lumoti yuborildi: ${emp.name}`,
          body: `${b.institution}, ${b.graduationYear}`,
          link: 'documents',
          dedupeKey: `sub-edu:${r!.id}`,
        }, db);
      }
      return r!;
    });
    reply.code(201);
    return row;
  });

  app.post<{ Params: { id: string } }>('/api/education/:id/review', async (req) => {
    const user = requireRole(req, 'hr_admin');
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { status, comment } = z
      .object({ status: z.enum(['approved', 'rejected', 'pending']), comment: optText(500) })
      .parse(req.body);
    const r = await queryOne<{ employee_id: number; institution: string }>(
      `UPDATE education SET status = $2, review_comment = $3, reviewed_by = $4, reviewed_at = now(), updated_at = now()
        WHERE id = $1 RETURNING employee_id, institution`,
      [id, status, comment, user.id]
    );
    if (!r) throw notFound("Ta'lim ma'lumoti");
    await audit(req, 'review', 'education', id, { status, comment });
    await notifyUsers(await userOfEmployee(r.employee_id), {
      kind: 'review',
      title: `Ta'lim ma'lumoti ${DECISION[status]}: ${r.institution}`,
      body: comment,
      link: 'my_info',
      dedupeKey: `rev-edu:${id}:${Date.now()}`,
    });
    return { id, status };
  });

  /** HR deletes any record; the owner may delete their own until it is approved. */
  app.delete<{ Params: { id: string } }>('/api/education/:id', async (req) => {
    const user = requireUser(req);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const key = await transaction(async (db) => {
      const r = await queryOne<{ employee_id: number; status: string; file_id: number | null }>(
        'SELECT employee_id, status, file_id FROM education WHERE id = $1 FOR UPDATE',
        [id],
        db
      );
      if (!r) throw notFound("Ta'lim ma'lumoti");
      const isOwner = user.employeeId === r.employee_id;
      if (!hasHrRights(user) && !(isOwner && r.status !== 'approved')) {
        throw new HttpError(403, "Tasdiqlangan yozuvni faqat HR bo'limi o'chira oladi.");
      }
      await query('DELETE FROM education WHERE id = $1', [id], db);
      await audit(req, 'delete', 'education', id, { employeeId: r.employee_id }, db);
      return deleteFileRow(r.file_id, db);
    });
    await removeFromDisk(key);
    return { ok: true };
  });
}
