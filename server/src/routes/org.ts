import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, diff } from '../audit.ts';
import { requireRole, requireUser } from '../auth.ts';
import { pool, query, queryOne, transaction } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { syncRolesForPosition } from '../positionRoles.ts';

const idParam = z.coerce.number().int().positive();
const nullableId = z.number().int().positive().nullable();

const departmentBody = z.object({
  name: z.string().trim().min(2).max(120),
  parentId: nullableId.optional(),
  headEmployeeId: nullableId.optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

const branchBody = z.object({
  name: z.string().trim().min(2).max(80),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

const positionBody = z.object({
  title: z.string().trim().min(2).max(120),
  level: z.enum(['director', 'head', 'chief_specialist', 'specialist', 'intern']),
  departmentId: nullableId.optional(),
});

function pgUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

export async function orgRoutes(app: FastifyInstance) {
  // ---- Branches (filiallar) ------------------------------------------------

  app.get('/api/branches', async (req) => {
    requireUser(req);
    return query(
      `SELECT b.id, b.name, b.sort_order AS "sortOrder",
              (SELECT count(*)::int FROM employees e WHERE e.branch_id = b.id AND e.status <> 'dismissed') AS "employeeCount"
         FROM branches b ORDER BY b.sort_order, b.name`
    );
  });

  app.post('/api/branches', async (req, reply) => {
    requireRole(req, 'hr_admin');
    const body = branchBody.parse(req.body);
    try {
      const r = await queryOne<{ id: number }>(
        'INSERT INTO branches (name, sort_order) VALUES ($1, $2) RETURNING id',
        [body.name, body.sortOrder ?? 0]
      );
      await audit(req, 'create', 'branch', r!.id, { name: body.name });
      reply.code(201);
      return r;
    } catch (err) {
      if (pgUniqueViolation(err)) throw new HttpError(409, 'Bunday nomli filial mavjud.');
      throw err;
    }
  });

  app.patch<{ Params: { id: string } }>('/api/branches/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const body = branchBody.partial().parse(req.body);
    try {
      const r = await query(
        'UPDATE branches SET name = COALESCE($2, name), sort_order = COALESCE($3, sort_order) WHERE id = $1 RETURNING id',
        [id, body.name ?? null, body.sortOrder ?? null]
      );
      if (!r.length) throw notFound('Filial');
      await audit(req, 'update', 'branch', id, body);
      return { id };
    } catch (err) {
      if (pgUniqueViolation(err)) throw new HttpError(409, 'Bunday nomli filial mavjud.');
      throw err;
    }
  });

  app.delete<{ Params: { id: string } }>('/api/branches/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const used = await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM employees WHERE branch_id = $1 AND status <> 'dismissed'`,
      [id]
    );
    if (used && used.n > 0) throw new HttpError(409, `Filialda ${used.n} ta xodim bor. Avval ularni boshqa filialga o'tkazing.`);
    const res = await query('DELETE FROM branches WHERE id = $1 RETURNING name', [id]);
    if (!res.length) throw notFound('Filial');
    await audit(req, 'delete', 'branch', id, res[0]);
    return { ok: true };
  });

  /**
   * Department heads per department for the org chart: the head set on the department,
   * every head given that department (in any branch), and a head with nothing given whose
   * card is in that department. Names only.
   */
  app.get('/api/org/heads', async (req) => {
    requireUser(req);
    return query<{ departmentId: number; employeeId: number; fullName: string; branchName: string | null }>(
      `SELECT DISTINCT ON (x.department_id, x.employee_id)
              x.department_id AS "departmentId", x.employee_id AS "employeeId",
              concat_ws(' ', NULLIF(e.last_name, '—'), e.first_name) AS "fullName", x.branch_name AS "branchName"
         FROM (
           SELECT d.id AS department_id, d.head_employee_id AS employee_id, NULL::text AS branch_name, 0 AS pri
             FROM departments d WHERE d.head_employee_id IS NOT NULL AND NOT d.archived
           UNION ALL
           SELECT s.department_id, u.employee_id, b.name, 1
             FROM user_scopes s JOIN users u ON u.id = s.user_id LEFT JOIN branches b ON b.id = s.branch_id
            WHERE s.department_id IS NOT NULL AND u.role = 'dept_head' AND NOT u.is_blocked AND u.employee_id IS NOT NULL
           UNION ALL
           SELECT he.department_id, u.employee_id, NULL, 2
             FROM users u JOIN employees he ON he.id = u.employee_id
            WHERE u.role = 'dept_head' AND NOT u.is_blocked AND he.department_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM user_scopes s WHERE s.user_id = u.id)
         ) x
         JOIN employees e ON e.id = x.employee_id AND e.status <> 'dismissed'
         JOIN departments dd ON dd.id = x.department_id AND NOT dd.archived
        ORDER BY x.department_id, x.employee_id, x.pri`
    );
  });

  // ---- Departments -------------------------------------------------------

  app.get('/api/departments', async (req) => {
    requireUser(req);
    return query(
      `SELECT d.id, d.name, d.parent_id AS "parentId", d.sort_order AS "sortOrder",
              d.head_employee_id AS "headEmployeeId",
              CASE WHEN h.id IS NULL THEN NULL ELSE concat_ws(' ', h.last_name, h.first_name) END AS "headName",
              (SELECT count(*) FROM employees e WHERE e.department_id = d.id AND e.status <> 'dismissed') AS "employeeCount"
         FROM departments d LEFT JOIN employees h ON h.id = d.head_employee_id
        WHERE NOT d.archived
        ORDER BY d.sort_order, d.name`
    );
  });

  app.post('/api/departments', async (req, reply) => {
    requireRole(req, 'hr_admin');
    const body = departmentBody.parse(req.body);
    try {
      const row = await transaction(async (db) => {
        const r = await queryOne<{ id: number }>(
          `INSERT INTO departments (name, parent_id, head_employee_id, sort_order)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [body.name, body.parentId ?? null, body.headEmployeeId ?? null, body.sortOrder ?? 0],
          db
        );
        await audit(req, 'create', 'department', r!.id, { name: body.name }, db);
        return r!;
      });
      reply.code(201);
      return row;
    } catch (err) {
      if (pgUniqueViolation(err)) throw new HttpError(409, "Bunday nomli bo'lim mavjud.");
      throw err;
    }
  });

  app.patch<{ Params: { id: string } }>('/api/departments/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const body = departmentBody.partial().parse(req.body);
    if (body.parentId === id) throw new HttpError(400, "Bo'lim o'ziga bo'ysuna olmaydi.");
    const before = await queryOne<Record<string, unknown>>(
      `SELECT name, parent_id AS "parentId", head_employee_id AS "headEmployeeId", sort_order AS "sortOrder"
         FROM departments WHERE id = $1`,
      [id]
    );
    if (!before) throw notFound("Bo'lim");
    if (body.parentId) {
      // Prevent cycles: the new parent must not be a descendant of this department.
      const cycle = await queryOne(
        `WITH RECURSIVE sub AS (
           SELECT id FROM departments WHERE id = $1
           UNION SELECT d.id FROM departments d JOIN sub ON d.parent_id = sub.id)
         SELECT 1 FROM sub WHERE id = $2`,
        [id, body.parentId]
      );
      if (cycle) throw new HttpError(400, "Bo'lim tuzilmasida aylana bog'lanish hosil bo'ladi.");
    }
    const merged = { ...before, ...body };
    try {
      await transaction(async (db) => {
        await query(
          `UPDATE departments SET name = $2, parent_id = $3, head_employee_id = $4, sort_order = $5, updated_at = now()
            WHERE id = $1`,
          [id, merged.name, merged.parentId ?? null, merged.headEmployeeId ?? null, merged.sortOrder ?? 0],
          db
        );
        const changes = diff(before, body);
        if (Object.keys(changes).length) await audit(req, 'update', 'department', id, changes, db);
      });
    } catch (err) {
      if (pgUniqueViolation(err)) throw new HttpError(409, "Bunday nomli bo'lim mavjud.");
      throw err;
    }
    return { id };
  });

  app.delete<{ Params: { id: string } }>('/api/departments/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const used = await queryOne<{ n: number }>(
      `SELECT count(*) AS n FROM employees WHERE department_id = $1 AND status <> 'dismissed'`,
      [id]
    );
    if (used && used.n > 0) {
      throw new HttpError(409, `Bo'limda ${used.n} ta xodim bor. Avval ularni boshqa bo'limga o'tkazing.`);
    }
    const res = await query('DELETE FROM departments WHERE id = $1 RETURNING name', [id]);
    if (!res.length) throw notFound("Bo'lim");
    await audit(req, 'delete', 'department', id, res[0]);
    return { ok: true };
  });

  // ---- Positions ---------------------------------------------------------

  app.get('/api/positions', async (req) => {
    requireUser(req);
    return query(
      `SELECT p.id, p.title, p.level, p.department_id AS "departmentId", d.name AS "departmentName"
         FROM positions p LEFT JOIN departments d ON d.id = p.department_id
        ORDER BY d.name NULLS FIRST, p.level, p.title`
    );
  });

  app.post('/api/positions', async (req, reply) => {
    requireRole(req, 'hr_admin');
    const body = positionBody.parse(req.body);
    try {
      const row = await queryOne<{ id: number }>(
        'INSERT INTO positions (title, level, department_id) VALUES ($1, $2, $3) RETURNING id',
        [body.title, body.level, body.departmentId ?? null]
      );
      await audit(req, 'create', 'position', row!.id, body);
      reply.code(201);
      return row;
    } catch (err) {
      if (pgUniqueViolation(err)) throw new HttpError(409, "Bu bo'limda bunday lavozim mavjud.");
      throw err;
    }
  });

  app.patch<{ Params: { id: string } }>('/api/positions/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const body = positionBody.partial().parse(req.body);
    const before = await queryOne<Record<string, unknown>>(
      'SELECT title, level, department_id AS "departmentId" FROM positions WHERE id = $1',
      [id]
    );
    if (!before) throw notFound('Lavozim');
    const m = { ...before, ...body };
    try {
      await query('UPDATE positions SET title = $2, level = $3, department_id = $4 WHERE id = $1', [
        id,
        m.title,
        m.level,
        m.departmentId ?? null,
      ]);
    } catch (err) {
      if (pgUniqueViolation(err)) throw new HttpError(409, "Bu bo'limda bunday lavozim mavjud.");
      throw err;
    }
    const changes = diff(before, body);
    if (Object.keys(changes).length) await audit(req, 'update', 'position', id, changes);
    // Renamed to or from "HR", or re-levelled: the holders' login roles follow.
    if ('title' in changes || 'level' in changes) await syncRolesForPosition(id, pool);
    return { id };
  });

  app.delete<{ Params: { id: string } }>('/api/positions/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const used = await queryOne<{ n: number }>(
      `SELECT count(*) AS n FROM employees WHERE position_id = $1 AND status <> 'dismissed'`,
      [id]
    );
    if (used && used.n > 0) throw new HttpError(409, `Bu lavozimda ${used.n} ta xodim ishlaydi.`);
    const res = await query('DELETE FROM positions WHERE id = $1 RETURNING title', [id]);
    if (!res.length) throw notFound('Lavozim');
    await audit(req, 'delete', 'position', id, res[0]);
    return { ok: true };
  });
}
