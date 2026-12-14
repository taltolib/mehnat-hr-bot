/**
 * The login role follows the position: the HR position gets HR administrator rights
 * (add and archive staff, upload regulations, follow everyone, assign ranks), a director
 * level position the director's, a head level position the department head's.
 */
import type { Role } from './auth.ts';
import { query, queryOne, type Db } from './db.ts';

/** Roles HR gives by hand; a position change never overrides them. */
const MANUAL_ROLES: Role[] = ['founder', 'cashier'];

export function roleForPosition(title: string | null | undefined, level: string | null | undefined): Role {
  const t = (title ?? '').trim().toLowerCase();
  if (t === 'hr') return 'hr_admin';
  if (/^(ta.?sischi|muassis)/.test(t)) return 'founder';
  if (/^kassir/.test(t)) return 'cashier';
  if (level === 'director') return 'director';
  if (level === 'head') return 'dept_head';
  if (level === 'intern') return 'intern';
  return 'employee';
}

/** Brings the employee's login role in line with their position. Returns the role if it changed. */
export async function syncRoleWithPosition(employeeId: number, db: Db): Promise<Role | null> {
  const row = await queryOne<{ id: number; role: Role; title: string | null; level: string | null }>(
    `SELECT u.id, u.role, p.title, p.level::text AS level
       FROM users u JOIN employees e ON e.id = u.employee_id LEFT JOIN positions p ON p.id = e.position_id
      WHERE u.employee_id = $1`,
    [employeeId],
    db
  );
  if (!row) return null;
  const role = roleForPosition(row.title, row.level);
  if (MANUAL_ROLES.includes(row.role) && !MANUAL_ROLES.includes(role)) return null;
  if (role === row.role) return null;
  await query('UPDATE users SET role = $2, updated_at = now() WHERE id = $1', [row.id, role], db);
  return role;
}

/** After a position is renamed or re-levelled: everyone holding it. */
export async function syncRolesForPosition(positionId: number, db: Db): Promise<void> {
  const rows = await query<{ id: number }>('SELECT id FROM employees WHERE position_id = $1', [positionId], db);
  for (const r of rows) await syncRoleWithPosition(r.id, db);
}
