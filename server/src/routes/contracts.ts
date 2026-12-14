/**
 * Employment contracts (mehnat shartnomasi). HR enters and edits them; the employee sees
 * their own. Salary is private, so nobody else (a department head included) sees them.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../audit.ts';
import { isHr, requireRole, requireUser } from '../auth.ts';
import { query, queryOne } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const body = z
  .object({
    employeeId: z.number().int().positive(),
    contractNumber: z.string().trim().min(1).max(40),
    contractDate: isoDate,
    kind: z.enum(['indefinite', 'fixed']),
    startDate: isoDate,
    endDate: isoDate.nullish().transform((v) => v ?? null),
    probationMonths: z.number().int().min(0).max(6).default(0),
    salary: z.number().min(0).max(1e12).nullish().transform((v) => v ?? null),
    rate: z.number().gt(0).max(1.5).default(1),
    note: z.string().trim().max(500).nullish().transform((v) => (v ? v : null)),
  })
  .superRefine((b, ctx) => {
    if (b.kind === 'fixed' && !b.endDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Muddatli shartnomaning tugash sanasini kiriting.' });
    if (b.kind === 'fixed' && b.endDate && b.endDate < b.startDate) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: "Tugash sanasi boshlanish sanasidan oldin bo'lmasin." });
    }
  });

const SELECT = `SELECT c.id, c.employee_id AS "employeeId", c.contract_number AS "contractNumber",
       c.contract_date::text AS "contractDate", c.kind, c.start_date::text AS "startDate", c.end_date::text AS "endDate",
       c.probation_months AS "probationMonths", c.salary::float8 AS salary, c.rate::float8 AS rate, c.note,
       c.created_at AS "createdAt", c.updated_at AS "updatedAt"
  FROM employment_contracts c`;

export async function contractRoutes(app: FastifyInstance) {
  /** Newest first: the first one is the contract in force. */
  app.get('/api/contracts', async (req) => {
    const user = requireUser(req);
    const q = z.object({ employeeId: z.coerce.number().int().positive().optional() }).parse(req.query);
    const id = q.employeeId ?? user.employeeId;
    if (!id) return [];
    if (!isHr(user) && id !== user.employeeId) throw new HttpError(403, "Bu amal uchun ruxsat yo'q.");
    return query(`${SELECT} WHERE c.employee_id = $1 ORDER BY c.start_date DESC, c.id DESC`, [id]);
  });

  app.post('/api/contracts', async (req, reply) => {
    const user = requireRole(req, 'hr_admin');
    const b = body.parse(req.body);
    const emp = await queryOne('SELECT 1 FROM employees WHERE id = $1', [b.employeeId]);
    if (!emp) throw notFound('Xodim');
    const r = await queryOne<{ id: number }>(
      `INSERT INTO employment_contracts
         (employee_id, contract_number, contract_date, kind, start_date, end_date, probation_months, salary, rate, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [b.employeeId, b.contractNumber, b.contractDate, b.kind, b.startDate, b.kind === 'fixed' ? b.endDate : null,
        b.probationMonths, b.salary, b.rate, b.note, user.id]
    );
    await audit(req, 'create', 'contract', r!.id, { employeeId: b.employeeId, number: b.contractNumber });
    reply.code(201);
    return queryOne(`${SELECT} WHERE c.id = $1`, [r!.id]);
  });

  app.put<{ Params: { id: string } }>('/api/contracts/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const b = body.parse(req.body);
    const r = await queryOne<{ id: number }>(
      `UPDATE employment_contracts SET contract_number = $2, contract_date = $3, kind = $4, start_date = $5, end_date = $6,
              probation_months = $7, salary = $8, rate = $9, note = $10, updated_at = now()
        WHERE id = $1 AND employee_id = $11 RETURNING id`,
      [id, b.contractNumber, b.contractDate, b.kind, b.startDate, b.kind === 'fixed' ? b.endDate : null,
        b.probationMonths, b.salary, b.rate, b.note, b.employeeId]
    );
    if (!r) throw notFound('Shartnoma');
    await audit(req, 'update', 'contract', id, { employeeId: b.employeeId, number: b.contractNumber });
    return queryOne(`${SELECT} WHERE c.id = $1`, [id]);
  });

  app.delete<{ Params: { id: string } }>('/api/contracts/:id', async (req) => {
    requireRole(req, 'hr_admin');
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const r = await queryOne<{ employee_id: number }>('DELETE FROM employment_contracts WHERE id = $1 RETURNING employee_id', [id]);
    if (!r) throw notFound('Shartnoma');
    await audit(req, 'delete', 'contract', id, { employeeId: r.employee_id });
    return { ok: true };
  });
}
