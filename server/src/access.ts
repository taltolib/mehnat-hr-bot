import { isHr } from './auth.ts';
import type { SessionUser } from './auth.ts';
import { query, queryOne, type Db } from './db.ts';
import { HttpError } from './errors.ts';

/**
 * Row-level scope for the employees table (alias `e`), expressed as a SQL
 * condition plus its parameters. Parameter numbering starts at `startIndex`.
 *
 *  - director, founder, hr_admin: every employee
 *  - dept_head: themselves, their direct reports, and the branches / departments HR gave
 *    them (user_scopes); without any, their own card's branch and department (a branch
 *    alone: the whole branch; both: that department in that branch)
 *  - employee, cashier, intern: themselves and their direct reports (e.g. a manager's operators)
 */
export function employeeScope(user: SessionUser, startIndex: number): { sql: string; params: unknown[] } {
  const self = `$${startIndex}`;
  switch (user.role) {
    case 'director':
    case 'founder':
    case 'hr_admin':
      return { sql: 'TRUE', params: [] };
    case 'dept_head': {
      const uid = `$${startIndex + 1}`;
      return {
        // HR, the director and the founder are never in a head's care, even in their branch.
        sql: `(e.id = ${self} OR e.manager_id = ${self}
               OR (NOT EXISTS (SELECT 1 FROM users au WHERE au.employee_id = e.id
                                AND au.role IN ('hr_admin', 'director', 'founder'))
               AND (EXISTS (SELECT 1 FROM user_scopes s WHERE s.user_id = ${uid}
                           AND (s.branch_id IS NULL OR s.branch_id = e.branch_id)
                           AND (s.department_id IS NULL OR s.department_id = e.department_id))
               OR (NOT EXISTS (SELECT 1 FROM user_scopes s WHERE s.user_id = ${uid})
                   AND EXISTS (SELECT 1 FROM employees he WHERE he.id = ${self}
                                AND (he.branch_id IS NOT NULL OR he.department_id IS NOT NULL)
                                AND (he.branch_id IS NULL OR he.branch_id = e.branch_id)
                                AND (he.department_id IS NULL OR he.department_id = e.department_id))))))`,
        params: [user.employeeId ?? -1, user.id],
      };
    }
    case 'employee':
    case 'cashier':
    case 'intern':
      return { sql: `(e.id = ${self} OR e.manager_id = ${self})`, params: [user.employeeId ?? -1] };
  }
}

/**
 * Personal data (contacts, address, family status, passport) is visible only to
 * HR admin and the employee themselves. Director and department heads see work
 * information only.
 */
/** Department heads whose scope covers this employee (for notifications). */
export async function headsOfEmployee(employeeId: number, db?: Db): Promise<number[]> {
  const rows = await query<{ id: number }>(
    `SELECT u.id FROM users u
       JOIN employees e ON e.id = $1
       LEFT JOIN employees ue ON ue.id = u.employee_id
      WHERE u.role = 'dept_head' AND NOT u.is_blocked AND u.employee_id IS DISTINCT FROM e.id
        AND (e.manager_id = u.employee_id
          OR EXISTS (SELECT 1 FROM user_scopes s WHERE s.user_id = u.id
                      AND (s.branch_id IS NULL OR s.branch_id = e.branch_id)
                      AND (s.department_id IS NULL OR s.department_id = e.department_id))
          OR (NOT EXISTS (SELECT 1 FROM user_scopes s WHERE s.user_id = u.id)
              AND (ue.branch_id IS NOT NULL OR ue.department_id IS NOT NULL)
              AND (ue.branch_id IS NULL OR ue.branch_id = e.branch_id)
              AND (ue.department_id IS NULL OR ue.department_id = e.department_id)))`,
    [employeeId],
    db
  );
  return rows.map((r) => r.id);
}

/**
 * HR reviews anyone's records; a department head those of the staff they look after,
 * never their own.
 */
export async function assertCanReview(user: SessionUser, employeeId: number, db?: Db): Promise<void> {
  if (isHr(user)) return;
  if (user.role !== 'dept_head') throw new HttpError(403, "Bu amal uchun ruxsat yo'q.");
  if (user.employeeId === employeeId) throw new HttpError(403, "O'z hujjat va arizangizni o'zingiz ko'rib chiqa olmaysiz.");
  const scope = employeeScope(user, 2);
  const ok = await queryOne(`SELECT 1 FROM employees e WHERE e.id = $1 AND ${scope.sql}`, [employeeId, ...scope.params], db);
  if (!ok) throw new HttpError(403, "Bu xodim sizga biriktirilmagan.");
}

export function canSeePersonal(user: SessionUser, employeeId: number): boolean {
  return isHr(user) || user.employeeId === employeeId;
}
