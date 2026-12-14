import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.ts';
import { query, queryOne, type Db } from './db.ts';
import { HttpError } from './errors.ts';

export type Role = 'director' | 'hr_admin' | 'dept_head' | 'employee' | 'cashier' | 'founder' | 'intern';

export interface SessionUser {
  id: number;
  username: string;
  role: Role;
  employeeId: number | null;
  /** Department of the linked employee record (used to scope department heads). */
  departmentId: number | null;
  mustChangePassword: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
    sessionId: string | null;
  }
}

export const SESSION_COOKIE = 'hr_sid';
export const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
export const PASSWORD_MIN = 8;

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

export function verifyPassword(hash: string, plain: string): Promise<boolean> {
  return argon2.verify(hash, plain).catch(() => false);
}

// Used to keep login timing similar whether or not the username exists.
let dummyHash: string | null = null;
export async function getDummyHash(): Promise<string> {
  dummyHash ??= await hashPassword(randomBytes(16).toString('hex'));
  return dummyHash;
}

export function assertPasswordPolicy(password: string): void {
  if (password.length < PASSWORD_MIN) {
    throw new HttpError(400, `Parol kamida ${PASSWORD_MIN} ta belgidan iborat bo'lishi kerak.`);
  }
  if (password.length > 128) throw new HttpError(400, 'Parol juda uzun.');
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new HttpError(400, "Parolda kamida bitta harf va bitta raqam bo'lishi kerak.");
  }
}

/**
 * Passwords HR hands out (new accounts, resets). The person must replace it at the first
 * login with one that meets assertPasswordPolicy, so only the length is checked here.
 */
export function assertTemporaryPassword(password: string): void {
  if (password.length < PASSWORD_MIN) throw new HttpError(400, `Vaqtinchalik parol kamida ${PASSWORD_MIN} ta belgidan iborat bo'lishi kerak.`);
  if (password.length > 128) throw new HttpError(400, 'Parol juda uzun.');
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function createSession(
  userId: number,
  req: FastifyRequest,
  reply: FastifyReply,
  db?: Db
): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.sessionHours * 3600_000);
  await query(
    `INSERT INTO sessions (id, user_id, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5)`,
    [hashToken(token), userId, expires, req.ip, String(req.headers['user-agent'] || '').slice(0, 300)],
    db
  );
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: config.secureCookies,
    expires,
  });
}

export async function destroySession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (req.sessionId) await query('DELETE FROM sessions WHERE id = $1', [req.sessionId]);
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

export async function destroyAllSessionsForUser(userId: number, db?: Db, exceptSessionId?: string) {
  await query(
    'DELETE FROM sessions WHERE user_id = $1 AND ($2::text IS NULL OR id <> $2)',
    [userId, exceptSessionId ?? null],
    db
  );
}

interface SessionRow {
  session_id: string;
  expires_at: Date;
  last_seen_at: Date;
  user_id: number;
  username: string;
  role: Role;
  employee_id: number | null;
  department_id: number | null;
  is_blocked: boolean;
  must_change_password: boolean;
}

/** onRequest hook: resolves the session cookie into req.user (or null). */
export async function loadSession(req: FastifyRequest): Promise<void> {
  req.user = null;
  req.sessionId = null;
  const token = req.cookies[SESSION_COOKIE];
  if (!token) return;
  const id = hashToken(token);
  const row = await queryOne<SessionRow>(
    `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, u.id AS user_id, u.username, u.role,
            u.employee_id, e.department_id, u.is_blocked, u.must_change_password
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE s.id = $1`,
    [id]
  );
  if (!row) return;
  const idle = Date.now() - row.last_seen_at.getTime() > config.sessionIdleMinutes * 60_000;
  if (row.expires_at.getTime() < Date.now() || row.is_blocked || idle) {
    await query('DELETE FROM sessions WHERE id = $1', [id]);
    return;
  }
  // Activity, written at most once a minute per session.
  if (Date.now() - row.last_seen_at.getTime() > 60_000) {
    await query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [id]);
  }
  // Sliding expiry: extend when less than half of the lifetime remains.
  const remaining = row.expires_at.getTime() - Date.now();
  if (remaining < (config.sessionHours * 3600_000) / 2) {
    await query(`UPDATE sessions SET expires_at = $2, last_seen_at = now() WHERE id = $1`, [
      id,
      new Date(Date.now() + config.sessionHours * 3600_000),
    ]);
  }
  req.sessionId = id;
  req.user = {
    id: row.user_id,
    username: row.username,
    role: row.role,
    employeeId: row.employee_id,
    departmentId: row.department_id,
    mustChangePassword: row.must_change_password,
  };
}

/** Throws 401 unless signed in. Users who must change their password may only do that. */
export function requireUser(req: FastifyRequest, opts: { allowPasswordChangePending?: boolean } = {}) {
  if (!req.user) throw new HttpError(401, 'Tizimga kirish talab qilinadi.');
  if (req.user.mustChangePassword && !opts.allowPasswordChangePending) {
    throw new HttpError(403, "Avval parolingizni o'zgartiring.", 'PASSWORD_CHANGE_REQUIRED');
  }
  return req.user;
}

/** HR, the director and the founder have the same rights: they administer the portal. */
export const isHr = (user: Pick<SessionUser, 'role'>): boolean =>
  user.role === 'hr_admin' || user.role === 'director' || user.role === 'founder';

export function requireRole(req: FastifyRequest, ...roles: Role[]): SessionUser {
  const user = requireUser(req);
  // The founder has the director's rights; whatever HR may do, the director may do too.
  const role: Role = user.role === 'founder' ? 'director' : user.role;
  const allowed = roles.includes(role) || (role === 'director' && roles.includes('hr_admin'));
  if (!allowed) throw new HttpError(403, "Bu amal uchun ruxsat yo'q.");
  return user;
}
