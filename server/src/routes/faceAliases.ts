/**
 * "Qo'shimcha Face ID" on the employee card (HR): numbers of other branches' terminals that
 * count as this person's scans. See davomatAliases.ts.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../audit.ts';
import { requireRole } from '../auth.ts';
import { addAlias, faceBranches, homeBranch, listAliases, removeAlias } from '../davomatAliases.ts';
import { queryOne } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';

const idParam = z.coerce.number().int().positive();
export const deviceNo = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_]{1,32}$/, "Qurilmadagi raqamni yozing (faqat raqam yoki lotin harflari).");

async function empNoOf(id: number) {
  const e = await queryOne<{ device_person_id: string | null; status: string }>(
    'SELECT device_person_id, status::text FROM employees WHERE id = $1',
    [id]
  );
  if (!e) throw notFound('Xodim');
  return e.device_person_id;
}

export async function faceAliasRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>('/api/employees/:id/face-aliases', async (req) => {
    requireRole(req, 'hr_admin');
    const empNo = await empNoOf(idParam.parse(req.params.id));
    const branches = await faceBranches();
    return {
      empNo,
      homeBranch: empNo ? homeBranch(branches, empNo) : null,
      branches: branches.map((b) => b.name),
      aliases: empNo ? await listAliases(empNo) : [],
    };
  });

  app.post<{ Params: { id: string } }>('/api/employees/:id/face-aliases', async (req, reply) => {
    const user = requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const b = z.object({ branch: z.string().min(1).max(100), deviceNo, merge: z.boolean().default(false) }).parse(req.body);
    const empNo = await empNoOf(id);
    if (!empNo) throw new HttpError(400, "Avval xodimning asosiy Face ID raqamini kiriting.");
    const row = await addAlias({ empNo, branch: b.branch, deviceNo: b.deviceNo, merge: b.merge, actor: `HR portal: ${user.username}` });
    await audit(req, 'add_face_alias', 'employee', id, { alias: row.alias, branch: row.branch, merged: b.merge });
    return reply.code(201).send(row);
  });

  app.delete<{ Params: { id: string; alias: string } }>('/api/employees/:id/face-aliases/:alias', async (req) => {
    requireRole(req, 'hr_admin');
    const id = idParam.parse(req.params.id);
    const alias = z.string().min(1).max(64).parse(req.params.alias);
    const empNo = await empNoOf(id);
    if (!empNo) throw notFound("Qo'shimcha raqam");
    await removeAlias(empNo, alias);
    await audit(req, 'remove_face_alias', 'employee', id, { alias });
    return { ok: true };
  });
}
