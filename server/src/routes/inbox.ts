import type { FastifyInstance } from 'fastify';
import { employeeScope } from '../access.ts';
import { isHr, requireUser, type SessionUser } from '../auth.ts';
import { queryOne } from '../db.ts';

export interface PendingCounts {
  management: number;
  documents: number;
  certificates: number;
}

const NONE: PendingCounts = { management: 0, documents: 0, certificates: 0 };

/**
 * Red counts on the menu: requests, documents and certificates still waiting for a
 * decision. A count stays until approved or rejected. HR counts everyone; a department
 * head the staff they look after (not their own); others get zeros.
 */
export async function pendingCounts(user: SessionUser): Promise<PendingCounts> {
  if (!isHr(user) && user.role !== 'dept_head') return NONE;
  const scope = isHr(user) ? { sql: 'TRUE', params: [] as unknown[] } : employeeScope(user, 2);
  // $1 is the viewer's own employee id: a head does not count their own records.
  const self = isHr(user) ? '($1::int IS NULL OR TRUE)' : 'e.id <> $1::int';
  const where = `e.status <> 'dismissed' AND ${self} AND ${scope.sql}`;
  const row = await queryOne<PendingCounts>(
    `SELECT
       (SELECT count(*)::int FROM leave_requests l JOIN employees e ON e.id = l.employee_id
         WHERE l.status = 'pending' AND ${where}) AS management,
       (SELECT count(*)::int FROM hr_documents d JOIN employees e ON e.id = d.employee_id
         WHERE d.status = 'pending' AND ${where}) AS documents,
       (SELECT count(*)::int FROM certificates c JOIN employees e ON e.id = c.employee_id
         WHERE c.status = 'pending' AND ${where}) AS certificates`,
    [user.employeeId ?? -1, ...scope.params]
  );
  return row ?? NONE;
}

export async function inboxRoutes(app: FastifyInstance) {
  app.get('/api/inbox/pending', async (req) => pendingCounts(requireUser(req)));
}
