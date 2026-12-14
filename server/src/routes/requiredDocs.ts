import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../audit.ts';
import { employeeScope } from '../access.ts';
import { isHr, requireRole, requireUser, type SessionUser } from '../auth.ts';
import { query, queryOne } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { REQUIRED_DOCS, isMissing, requiredDocStatus } from '../requiredDocs.ts';

const exemptBody = z.object({
  employeeId: z.number().int().positive(),
  category: z.enum(REQUIRED_DOCS.map((r) => r.category) as [string, ...string[]]),
  exempt: z.boolean(),
});

/** HR sees everyone's checklist; a department head the staff they look after. */
async function visibleIds(user: SessionUser, only?: number): Promise<number[] | null> {
  if (isHr(user)) return only ? [only] : null;
  if (user.role !== 'dept_head') return only && only === user.employeeId ? [only] : [];
  const scope = employeeScope(user, 1);
  const rows = await query<{ id: number }>(
    `SELECT e.id FROM employees e WHERE e.status <> 'dismissed' AND ${scope.sql}`,
    scope.params
  );
  const ids = rows.map((r) => r.id);
  return only ? ids.filter((x) => x === only) : ids;
}

export async function requiredDocRoutes(app: FastifyInstance) {
  /** The checklist of one employee: HR for anyone, a head for their staff, others for themselves. */
  app.get('/api/required-docs', async (req) => {
    const user = requireUser(req);
    const q = z.object({ employeeId: z.coerce.number().int().positive().optional() }).parse(req.query);
    const id = q.employeeId ?? user.employeeId;
    if (!id) return { items: [], missing: 0 };
    if (id !== user.employeeId && !(await visibleIds(user, id))?.length && !isHr(user)) {
      throw new HttpError(403, "Bu amal uchun ruxsat yo'q.");
    }
    const items = (await requiredDocStatus([id])).get(id) ?? [];
    return { items, missing: items.filter(isMissing).length };
  });

  /** HR: everyone who still owes documents; a department head: their staff. */
  app.get('/api/required-docs/summary', async (req) => {
    const user = requireUser(req);
    if (!isHr(user) && user.role !== 'dept_head') throw new HttpError(403, "Bu amal uchun ruxsat yo'q.");
    const ids = await visibleIds(user);
    const all = await requiredDocStatus(ids);
    const names = await query<{ id: number; name: string; dept: string | null }>(
      `SELECT e.id, concat_ws(' ', e.last_name, e.first_name) AS name, d.name AS dept
         FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.status <> 'dismissed'
        ORDER BY e.last_name, e.first_name`
    );
    return names
      .map((n) => ({
        employeeId: n.id,
        fullName: n.name,
        departmentName: n.dept,
        missing: (all.get(n.id) ?? []).filter(isMissing).map((i) => i.category),
      }))
      .filter((r) => all.has(r.employeeId) && r.missing.length > 0);
  });

  /** HR marks a document as not needed for this person, or needed again. */
  app.put('/api/required-docs/exempt', async (req) => {
    const user = requireRole(req, 'hr_admin');
    const b = exemptBody.parse(req.body);
    const emp = await queryOne('SELECT 1 FROM employees WHERE id = $1', [b.employeeId]);
    if (!emp) throw notFound('Xodim');
    if (b.exempt) {
      await query(
        `INSERT INTO required_doc_exempt (employee_id, category, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [b.employeeId, b.category, user.id]
      );
    } else {
      await query('DELETE FROM required_doc_exempt WHERE employee_id = $1 AND category = $2', [b.employeeId, b.category]);
    }
    await audit(req, b.exempt ? 'required_doc_exempt' : 'required_doc_needed', 'employee', b.employeeId, { category: b.category });
    const items = (await requiredDocStatus([b.employeeId])).get(b.employeeId) ?? [];
    return { items, missing: items.filter(isMissing).length };
  });
}
