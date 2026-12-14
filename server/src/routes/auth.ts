import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../audit.ts';
import {
  assertPasswordPolicy,
  createSession,
  destroyAllSessionsForUser,
  destroySession,
  getDummyHash,
  hashPassword,
  requireUser,
  verifyPassword,
  type Role,
} from '../auth.ts';
import { config } from '../config.ts';
import { query, queryOne, transaction } from '../db.ts';
import { HttpError } from '../errors.ts';

const loginBody = z.object({
  username: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(128),
});

const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
});

async function profileFor(userId: number) {
  return queryOne(
    `SELECT u.id, u.username, u.role, u.employee_id AS "employeeId",
            u.must_change_password AS "mustChangePassword",
            e.department_id AS "departmentId",
            CASE WHEN e.id IS NULL THEN NULL
                 ELSE concat_ws(' ', e.last_name, e.first_name, e.middle_name) END AS "fullName"
       FROM users u LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.id = $1`,
    [userId]
  );
}

export async function authRoutes(app: FastifyInstance, opts: { loginRateLimit?: number } = {}) {
  app.post(
    '/api/auth/login',
    {
      config: {
        // Per IP + username: offices often share one public IP behind NAT.
        rateLimit: {
          hook: 'preHandler', // run after body parsing so the username is available
          max: opts.loginRateLimit ?? config.loginRateLimit,
          timeWindow: '5 minutes',
          keyGenerator: (req) => {
            const u = (req.body as { username?: unknown } | undefined)?.username;
            return `${req.ip}:${typeof u === 'string' ? u.trim().toLowerCase().slice(0, 64) : ''}`;
          },
        },
      },
    },
    async (req, reply) => {
      const { username, password } = loginBody.parse(req.body);
      const ua = String(req.headers['user-agent'] || '').slice(0, 300);
      const user = await queryOne<{
        id: number;
        password_hash: string;
        role: Role;
        is_blocked: boolean;
      }>('SELECT id, password_hash, role, is_blocked FROM users WHERE username = $1', [username]);

      const ok = await verifyPassword(user?.password_hash ?? (await getDummyHash()), password);
      const reason = !user || !ok ? 'invalid_credentials' : user.is_blocked ? 'blocked' : null;

      await query(
        `INSERT INTO login_history (user_id, username, success, reason, ip, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [user?.id ?? null, username, reason === null, reason, req.ip, ua]
      );

      if (reason === 'invalid_credentials') throw new HttpError(401, "Login yoki parol noto'g'ri.");
      if (reason === 'blocked') {
        throw new HttpError(403, 'Akkauntingiz bloklangan. HR bo\'limiga murojaat qiling.');
      }

      await transaction(async (db) => {
        await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user!.id], db);
        await createSession(user!.id, req, reply, db);
      });
      return { user: await profileFor(user!.id) };
    }
  );

  app.post('/api/auth/logout', async (req, reply) => {
    await destroySession(req, reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const user = requireUser(req, { allowPasswordChangePending: true });
    return { user: await profileFor(user.id) };
  });

  app.post('/api/auth/change-password', async (req) => {
    const user = requireUser(req, { allowPasswordChangePending: true });
    const { currentPassword, newPassword } = changePasswordBody.parse(req.body);
    const row = await queryOne<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [user.id]
    );
    if (!row || !(await verifyPassword(row.password_hash, currentPassword))) {
      throw new HttpError(400, "Joriy parol noto'g'ri.");
    }
    if (currentPassword === newPassword) {
      throw new HttpError(400, "Yangi parol eskisidan farq qilishi kerak.");
    }
    assertPasswordPolicy(newPassword);
    const hash = await hashPassword(newPassword);
    await transaction(async (db) => {
      await query(
        `UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now() WHERE id = $1`,
        [user.id, hash],
        db
      );
      // Sign out other devices; keep the current session.
      await destroyAllSessionsForUser(user.id, db, req.sessionId ?? undefined);
      await audit(req, 'change_password', 'user', user.id, undefined, db);
    });
    return { user: await profileFor(user.id) };
  });
}
