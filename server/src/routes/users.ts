import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../audit.ts';
import {
  assertTemporaryPassword,
  destroyAllSessionsForUser,
  hashPassword,
  requireRole,
  USERNAME_RE,
} from '../auth.ts';
import { query, queryOne, transaction } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { usernameFor } from '../usernames.ts';
import { syncRoleWithPosition } from '../positionRoles.ts';

const idParam = z.coerce.number().int().positive();
const role = z.enum(['director', 'hr_admin', 'dept_head', 'employee', 'cashier', 'founder', 'intern']);

const createBody = z.object({
  username: z.string().trim().toLowerCase().regex(USERNAME_RE, 'Login 3–32 ta belgi: a-z, 0-9, . _ -'),
  password: z.string().max(128),
  role,
  employeeId: z.number().int().positive().nullable().optional(),
});

const updateBody = z.object({
  role: role.optional(),
  isBlocked: z.boolean().optional(),
  /** A new login name; sessions stay, the person signs in with it next time. */
  username: z.string().trim().toLowerCase().regex(USERNAME_RE, 'Login 3–32 ta belgi: a-z, 0-9, . _ -').optional(),
});

const resetBody = z.object({ password: z.string().max(128) });

const scopesBody = z.object({
  scopes: z
    .array(
      z
        .object({
          branchId: z.number().int().positive().nullable().optional(),
          departmentId: z.number().int().positive().nullable().optional(),
        })
        .refine((s) => s.branchId || s.departmentId, 'Filial yoki bo\'lim tanlanishi kerak.')
    )
    .max(100),
});

interface ScopeRow {
  userId: number;
  branchId: number | null;
  branchName: string | null;
  departmentId: number | null;
  departmentName: string | null;
}

/** user id -> the branches / departments they look after (all users when `userId` is null). */
async function scopesOf(userId: number | null): Promise<Map<number, Omit<ScopeRow, 'userId'>[]>> {
  const rows = await query<ScopeRow>(
    `SELECT s.user_id AS "userId", s.branch_id AS "branchId", b.name AS "branchName",
            s.department_id AS "departmentId", d.name AS "departmentName"
       FROM user_scopes s LEFT JOIN branches b ON b.id = s.branch_id LEFT JOIN departments d ON d.id = s.department_id
      WHERE $1::int IS NULL OR s.user_id = $1
      ORDER BY b.sort_order NULLS FIRST, b.name, d.name`,
    [userId]
  );
  const out = new Map<number, Omit<ScopeRow, 'userId'>[]>();
  for (const { userId: u, ...rest } of rows) out.set(u, [...(out.get(u) ?? []), rest]);
  return out;
}

const SELECT = `
  SELECT u.id, u.username, u.role, u.employee_id AS "employeeId", u.is_blocked AS "isBlocked",
         u.must_change_password AS "mustChangePassword", u.last_login_at AS "lastLoginAt",
         u.created_at AS "createdAt",
         CASE WHEN e.id IS NULL THEN NULL ELSE concat_ws(' ', e.last_name, e.first_name) END AS "employeeName",
         d.name AS "departmentName"
    FROM users u
    LEFT JOIN employees e ON e.id = u.employee_id
    LEFT JOIN departments d ON d.id = e.department_id`;

function needsEmployee(r: string) {
  return r === 'dept_head' || r === 'employee' || r === 'cashier' || r === 'intern';
}

export async function userRoutes(app: FastifyInstance) {
  app.get('/api/users', async (req) => {
    requireRole(req, 'hr_admin', 'director');
    const users = await query<Record<string, unknown> & { id: number }>(`${SELECT} ORDER BY u.username`);
    const scopes = await scopesOf(null);
    return users.map((u) => ({ ...u, scopes: scopes.get(u.id) ?? [] }));
  });

  app.get<{ Params: { id: string } }>('/api/users/:id/scopes', async (req) => {
    requireRole(req, 'hr_admin', 'director');
    const id = idParam.parse(req.params.id);
    return { scopes: (await scopesOf(id)).get(id) ?? [] };
  });

  /**
   * The branches and departments a department head looks after. The list replaces the
   * old one; an empty list means "their own department" again.
   */
  app.put<{ Params: { id: string } }>('/api/users/:id/scopes', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const { scopes } = scopesBody.parse(req.body);
    await transaction(async (db) => {
      const u = await queryOne<{ role: string }>('SELECT role FROM users WHERE id = $1 FOR UPDATE', [id], db);
      if (!u) throw notFound('Foydalanuvchi');
      if (u.role !== 'dept_head' && scopes.length) {
        throw new HttpError(400, "Bo'lim va filial faqat bo'lim boshlig'iga biriktiriladi.");
      }
      for (const s of scopes) {
        if (s.branchId && !(await queryOne('SELECT 1 FROM branches WHERE id = $1', [s.branchId], db))) {
          throw new HttpError(400, 'Filial topilmadi.');
        }
        if (s.departmentId && !(await queryOne('SELECT 1 FROM departments WHERE id = $1 AND NOT archived', [s.departmentId], db))) {
          throw new HttpError(400, "Bo'lim topilmadi.");
        }
      }
      await query('DELETE FROM user_scopes WHERE user_id = $1', [id], db);
      for (const s of scopes) {
        await query(
          `INSERT INTO user_scopes (user_id, branch_id, department_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [id, s.branchId ?? null, s.departmentId ?? null],
          db
        );
      }
      await audit(req, 'update', 'user_scopes', id, { scopes }, db);
    });
    return { scopes: (await scopesOf(id)).get(id) ?? [] };
  });

  app.post('/api/users', async (req, reply) => {
    requireRole(req, 'hr_admin');
    const body = createBody.parse(req.body);
    assertTemporaryPassword(body.password);
    if (needsEmployee(body.role) && !body.employeeId) {
      throw new HttpError(400, "Bu rol uchun akkaunt xodimga bog'lanishi kerak.");
    }
    const id = await transaction(async (db) => {
      if (body.employeeId) {
        const emp = await queryOne<{ status: string }>('SELECT status FROM employees WHERE id = $1', [body.employeeId], db);
        if (!emp) throw notFound('Xodim');
        if (emp.status === 'dismissed') throw new HttpError(400, "Arxivdagi xodimga akkaunt ochib bo'lmaydi.");
        if (await queryOne('SELECT 1 FROM users WHERE employee_id = $1', [body.employeeId], db)) {
          throw new HttpError(409, 'Bu xodimning akkaunti allaqachon mavjud.');
        }
      }
      if (await queryOne('SELECT 1 FROM users WHERE username = $1', [body.username], db)) {
        throw new HttpError(409, 'Bu login band. Boshqa login tanlang.');
      }
      const r = await queryOne<{ id: number }>(
        `INSERT INTO users (username, password_hash, role, employee_id) VALUES ($1, $2, $3, $4) RETURNING id`,
        [body.username, await hashPassword(body.password), body.role, body.employeeId ?? null],
        db
      );
      await audit(req, 'create', 'user', r!.id, { username: body.username, role: body.role }, db);
      return r!.id;
    });
    reply.code(201);
    return queryOne(`${SELECT} WHERE u.id = $1`, [id]);
  });

  /**
   * Opens an employee account, with one starting password, for every active employee who
   * has none. Each must change it at the first login (must_change_password).
   */
  app.post('/api/users/bulk-employee-accounts', async (req, reply) => {
    requireRole(req, 'hr_admin');
    const { password } = z.object({ password: z.string().max(128) }).parse(req.body);
    assertTemporaryPassword(password);
    const created = await transaction(async (db) => {
      const emps = await query<{ id: number; last_name: string; first_name: string }>(
        `SELECT e.id, e.last_name, e.first_name FROM employees e
          WHERE e.status <> 'dismissed' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id)
          ORDER BY lower(e.last_name), lower(e.first_name)`,
        [],
        db
      );
      const taken = new Set((await query<{ username: string }>('SELECT username FROM users', [], db)).map((u) => u.username));
      const out: { employeeId: number; fullName: string; username: string }[] = [];
      for (const e of emps) {
        const username = usernameFor(e.last_name, e.first_name, (u) => taken.has(u));
        taken.add(username);
        const r = await queryOne<{ id: number }>(
          `INSERT INTO users (username, password_hash, role, employee_id, must_change_password)
           VALUES ($1, $2, 'employee', $3, true) RETURNING id`,
          [username, await hashPassword(password), e.id],
          db
        );
        // HR, director and head positions get their rights straight away.
        const role = (await syncRoleWithPosition(e.id, db)) ?? 'employee';
        await audit(req, 'create', 'user', r!.id, { username, role, bulk: true }, db);
        out.push({ employeeId: e.id, fullName: [e.last_name === '—' ? '' : e.last_name, e.first_name].filter(Boolean).join(' '), username });
      }
      return out;
    });
    reply.code(201);
    return { created };
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id', async (req) => {
    const me = requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const body = updateBody.parse(req.body);
    // Nobody blocks themselves or drops their own administrator rights (HR and director are equal).
    if (id === me.id && (body.isBlocked || (body.role && body.role !== 'hr_admin' && body.role !== 'director' && body.role !== 'founder'))) {
      throw new HttpError(400, "O'z akkauntingizni bloklab yoki rolini tushirib bo'lmaydi.");
    }
    await transaction(async (db) => {
      const before = await queryOne<{ role: string; is_blocked: boolean; employee_id: number | null }>(
        'SELECT role, is_blocked, employee_id FROM users WHERE id = $1 FOR UPDATE',
        [id],
        db
      );
      if (!before) throw notFound('Foydalanuvchi');
      const nextRole = body.role ?? before.role;
      if (needsEmployee(nextRole) && !before.employee_id) {
        throw new HttpError(400, "Bu rol uchun akkaunt xodimga bog'lanishi kerak.");
      }
      if (body.isBlocked === false && before.employee_id) {
        const emp = await queryOne<{ status: string }>('SELECT status FROM employees WHERE id = $1', [before.employee_id], db);
        if (emp?.status === 'dismissed') {
          throw new HttpError(400, 'Avval xodimni arxivdan qaytaring.');
        }
      }
      // Never leave the system without an active HR admin.
      if (before.role === 'hr_admin' && (nextRole !== 'hr_admin' || body.isBlocked)) {
        const others = await queryOne<{ n: number }>(
          `SELECT count(*) AS n FROM users WHERE role = 'hr_admin' AND NOT is_blocked AND id <> $1`,
          [id],
          db
        );
        if (!others || others.n === 0) throw new HttpError(400, 'Tizimda kamida bitta faol HR admin qolishi kerak.');
      }
      if (body.username !== undefined) {
        const taken = await queryOne('SELECT 1 FROM users WHERE username = $1 AND id <> $2', [body.username, id], db);
        if (taken) throw new HttpError(409, 'Bu login band. Boshqa login tanlang.');
        await query('UPDATE users SET username = $2 WHERE id = $1', [id, body.username], db);
      }
      await query(
        `UPDATE users SET role = $2, is_blocked = $3, updated_at = now() WHERE id = $1`,
        [id, nextRole, body.isBlocked ?? before.is_blocked],
        db
      );
      if (body.isBlocked || nextRole !== before.role) await destroyAllSessionsForUser(id, db);
      await audit(req, 'update', 'user', id, body, db);
    });
    return queryOne(`${SELECT} WHERE u.id = $1`, [id]);
  });

  /** HR sets a temporary password; the user must change it at next login. */
  app.post<{ Params: { id: string } }>('/api/users/:id/reset-password', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const { password } = resetBody.parse(req.body);
    assertTemporaryPassword(password);
    const hash = await hashPassword(password);
    await transaction(async (db) => {
      const r = await query(
        `UPDATE users SET password_hash = $2, must_change_password = true, updated_at = now() WHERE id = $1 RETURNING id`,
        [id, hash],
        db
      );
      if (!r.length) throw notFound('Foydalanuvchi');
      await destroyAllSessionsForUser(id, db);
      await audit(req, 'reset_password', 'user', id, undefined, db);
    });
    return { ok: true };
  });

  app.get('/api/login-history', async (req) => {
    requireRole(req, 'hr_admin', 'director');
    const q = z
      .object({
        userId: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      })
      .parse(req.query);
    return query(
      `SELECT id, user_id AS "userId", username, success, reason, ip, user_agent AS "userAgent", created_at AS "createdAt"
         FROM login_history WHERE ($1::int IS NULL OR user_id = $1)
        ORDER BY created_at DESC LIMIT $2`,
      [q.userId ?? null, q.limit]
    );
  });

  app.get('/api/audit-log', async (req) => {
    requireRole(req, 'hr_admin', 'director');
    const q = z
      .object({
        entity: z.string().max(40).optional(),
        entityId: z.string().max(40).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      })
      .parse(req.query);
    return query(
      `SELECT id, user_id AS "userId", username, action, entity, entity_id AS "entityId", details, ip,
              created_at AS "createdAt"
         FROM audit_log
        WHERE ($1::text IS NULL OR entity = $1) AND ($2::text IS NULL OR entity_id = $2)
        ORDER BY created_at DESC LIMIT $3`,
      [q.entity ?? null, q.entityId ?? null, q.limit]
    );
  });
}
