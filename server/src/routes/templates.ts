/**
 * Templates (shablonlar): rules ("Oltin qoida"), regulations, blank forms. HR, the director
 * and the founder upload them for everyone or for one department; a department head for the
 * departments in their care. Everyone sees the general ones and those of their own
 * department, and may view and download them.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { audit } from '../audit.ts';
import { isHr, requireUser, type SessionUser } from '../auth.ts';
import { query, queryOne, transaction } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { OFFICE_TYPES, deleteFileRow, removeFromDisk, sendStoredFile, withUpload } from '../files.ts';
import { notifyUsers, without } from '../notify.ts';

const meta = z.object({
  title: z.string().trim().min(2, 'Shablon nomini yozing (kamida 2 belgi).').max(160),
  description: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((v) => (v ? v : null)),
  departmentId: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
});

/** Departments the user may publish for; `all` also allows "for everyone". */
async function publishable(user: SessionUser): Promise<{ all: boolean; ids: number[] }> {
  if (isHr(user)) {
    const rows = await query<{ id: number }>('SELECT id FROM departments WHERE NOT archived');
    return { all: true, ids: rows.map((r) => r.id) };
  }
  if (user.role !== 'dept_head') return { all: false, ids: [] };
  const scope = employeeScope(user, 1);
  const rows = await query<{ id: number }>(
    `SELECT DISTINCT e.department_id AS id FROM employees e
      WHERE e.department_id IS NOT NULL AND e.status <> 'dismissed' AND ${scope.sql}`,
    scope.params
  );
  return { all: false, ids: rows.map((r) => r.id) };
}

/** The viewer's own department. */
async function ownDepartment(user: SessionUser): Promise<number | null> {
  if (!user.employeeId) return null;
  const r = await queryOne<{ department_id: number | null }>('SELECT department_id FROM employees WHERE id = $1', [user.employeeId]);
  return r?.department_id ?? null;
}

interface Row {
  id: number;
  department_id: number | null;
  file_id: number;
  created_by: number | null;
}

/** HR changes any template; a head the ones they published, for a department still in their care. */
async function canManage(user: SessionUser, t: Row): Promise<boolean> {
  if (isHr(user)) return true;
  if (user.role !== 'dept_head' || t.created_by !== user.id) return false;
  return t.department_id !== null && (await publishable(user)).ids.includes(t.department_id);
}

async function visibleTemplate(user: SessionUser, id: number): Promise<Row> {
  const t = await queryOne<Row>('SELECT id, department_id, file_id, created_by FROM templates WHERE id = $1', [id]);
  if (!t) throw notFound('Shablon');
  if (isHr(user) || t.department_id === null || t.created_by === user.id) return t;
  if (t.department_id === (await ownDepartment(user))) return t;
  if ((await publishable(user)).ids.includes(t.department_id)) return t;
  throw notFound('Shablon');
}

async function checkTarget(user: SessionUser, departmentId: number | null) {
  const p = await publishable(user);
  if (departmentId === null ? !p.all : !p.ids.includes(departmentId)) {
    throw new HttpError(403, departmentId === null ? "Hamma uchun shablonni faqat HR bo'limi joylay oladi. Bo'limni tanlang." : "Bu bo'lim uchun shablon joylay olmaysiz.");
  }
}

/** Users who will see a new template (except its author). */
async function audience(departmentId: number | null, except: number): Promise<number[]> {
  const rows = await query<{ id: number }>(
    `SELECT u.id FROM users u LEFT JOIN employees e ON e.id = u.employee_id
      WHERE NOT u.is_blocked AND ($1::int IS NULL OR e.department_id = $1)`,
    [departmentId]
  );
  return without(rows.map((r) => r.id), except);
}

/** Multipart form: the text fields come before the file. */
async function readForm(req: FastifyRequest) {
  if (!req.isMultipart()) throw new HttpError(400, 'Fayl multipart/form-data sifatida yuborilishi kerak.');
  const part = await req.file();
  if (!part) throw new HttpError(400, 'Faylni tanlang.');
  const field = (k: string) => {
    const f = part.fields[k] as { value?: unknown } | undefined;
    return typeof f?.value === 'string' ? f.value : undefined;
  };
  return { part, field };
}

const SELECT = `SELECT t.id, t.title, t.description, t.department_id AS "departmentId", d.name AS "departmentName",
       f.id AS "fileId", f.original_name AS "fileName", f.mime_type AS "fileType", f.size_bytes AS "fileSize",
       t.created_by AS "createdById", COALESCE(concat_ws(' ', ce.last_name, ce.first_name), cu.username) AS "createdBy",
       t.created_at AS "createdAt", t.updated_at AS "updatedAt"
  FROM templates t
  JOIN files f ON f.id = t.file_id
  LEFT JOIN departments d ON d.id = t.department_id
  LEFT JOIN users cu ON cu.id = t.created_by
  LEFT JOIN employees ce ON ce.id = cu.employee_id`;

export async function templateRoutes(app: FastifyInstance) {
  app.get('/api/templates', async (req) => {
    const user = requireUser(req);
    const [p, own] = [await publishable(user), await ownDepartment(user)];
    const rows = await query<Row & { departmentId: number | null; createdById: number | null }>(
      `${SELECT}
        WHERE $1::boolean OR t.department_id IS NULL OR t.department_id = $2 OR t.department_id = ANY($3::int[]) OR t.created_by = $4
        ORDER BY t.department_id NULLS FIRST, lower(t.title)`,
      [isHr(user), own, p.ids, user.id]
    );
    const out = [];
    for (const r of rows) {
      out.push({
        ...r,
        canManage: await canManage(user, { id: r.id, department_id: r.departmentId, file_id: 0, created_by: r.createdById }),
      });
    }
    return out;
  });

  /** For the upload form: may the user publish, and for which departments. */
  app.get('/api/templates/targets', async (req) => {
    const user = requireUser(req);
    const p = await publishable(user);
    const deps = p.ids.length
      ? await query<{ id: number; name: string }>('SELECT id, name FROM departments WHERE id = ANY($1::int[]) ORDER BY name', [p.ids])
      : [];
    return { canPublish: p.all || deps.length > 0, all: p.all, departments: deps };
  });

  app.post('/api/templates', async (req, reply) => {
    const user = requireUser(req);
    const { part, field } = await readForm(req);
    const m = meta.parse({ title: field('title'), description: field('description'), departmentId: field('departmentId') || null });
    await checkTarget(user, m.departmentId);
    const id = await withUpload(part, user.id, OFFICE_TYPES, async (stored, db) => {
      const r = await queryOne<{ id: number }>(
        `INSERT INTO templates (title, description, department_id, file_id, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [m.title, m.description, m.departmentId, stored.id, user.id],
        db
      );
      await audit(req, 'create', 'template', r!.id, { title: m.title, departmentId: m.departmentId }, db);
      return { result: r!.id, obsolete: null };
    });
    await notifyUsers(await audience(m.departmentId, user.id), {
      kind: 'announcement',
      title: `Yangi shablon: ${m.title}`,
      body: m.description,
      link: 'templates',
      dedupeKey: `template:${id}`,
    });
    reply.code(201);
    return queryOne(`${SELECT} WHERE t.id = $1`, [id]);
  });

  /** Rename, describe or move to another department. */
  app.patch<{ Params: { id: string } }>('/api/templates/:id', async (req) => {
    const user = requireUser(req);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const t = await visibleTemplate(user, id);
    if (!(await canManage(user, t))) throw new HttpError(403, "Bu shablonni o'zgartira olmaysiz.");
    const m = meta.parse(req.body);
    if (m.departmentId !== t.department_id) await checkTarget(user, m.departmentId);
    await query('UPDATE templates SET title = $2, description = $3, department_id = $4, updated_at = now() WHERE id = $1', [
      id, m.title, m.description, m.departmentId,
    ]);
    await audit(req, 'update', 'template', id, { title: m.title, departmentId: m.departmentId });
    return queryOne(`${SELECT} WHERE t.id = $1`, [id]);
  });

  /** Replace the file (a new version of the same template). */
  app.post<{ Params: { id: string } }>('/api/templates/:id/file', async (req) => {
    const user = requireUser(req);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const t = await visibleTemplate(user, id);
    if (!(await canManage(user, t))) throw new HttpError(403, "Bu shablonni o'zgartira olmaysiz.");
    const { part } = await readForm(req);
    const fileId = await withUpload(part, user.id, OFFICE_TYPES, async (stored, db) => {
      await query('UPDATE templates SET file_id = $2, updated_at = now() WHERE id = $1', [id, stored.id], db);
      const obsolete = await deleteFileRow(t.file_id, db);
      await audit(req, 'upload_file', 'template', id, { fileId: stored.id }, db);
      return { result: stored.id, obsolete };
    });
    return { id, fileId };
  });

  app.delete<{ Params: { id: string } }>('/api/templates/:id', async (req) => {
    const user = requireUser(req);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const t = await visibleTemplate(user, id);
    if (!(await canManage(user, t))) throw new HttpError(403, "Bu shablonni o'chira olmaysiz.");
    const key = await transaction(async (db) => {
      await query('DELETE FROM templates WHERE id = $1', [id], db);
      await audit(req, 'delete', 'template', id, {}, db);
      return deleteFileRow(t.file_id, db);
    });
    await removeFromDisk(key);
    return { ok: true };
  });

  /** View (?inline=1) or download. */
  app.get<{ Params: { id: string }; Querystring: { inline?: string } }>('/api/templates/:id/file', async (req, reply) => {
    const user = requireUser(req);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const t = await visibleTemplate(user, id);
    return sendStoredFile(reply, t.file_id, req.query.inline === '1');
  });
}
