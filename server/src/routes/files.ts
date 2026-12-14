import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { audit } from '../audit.ts';
import { requireUser, type SessionUser, isHr as hasHrRights } from '../auth.ts';
import { query, queryOne } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { deleteFileRow, removeFromDisk, sendStoredFile, sendThumbnail, thumbnailFor, withUpload } from '../files.ts';
import { transaction } from '../db.ts';
import { CONFIDENTIAL_CATEGORIES, seesConfidential } from './records.ts';

/** Records that can carry one attached scan. */
const KINDS = {
  documents: { table: 'hr_documents', entity: 'document', hasCreator: true, confidential: true },
  certificates: { table: 'certificates', entity: 'certificate', hasCreator: true, confidential: false },
  'leave-requests': { table: 'leave_requests', entity: 'leave_request', hasCreator: false, confidential: false },
  education: { table: 'education', entity: 'education', hasCreator: true, confidential: false },
} as const;
type Kind = keyof typeof KINDS;

const params = z.object({
  kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]),
  id: z.coerce.number().int().positive(),
});

interface RecordRow {
  employee_id: number;
  status: string;
  file_id: number | null;
  created_by: number | null;
  category: string | null;
}

/** Loads a record the user may see (same rules as the list endpoints), or 404. */
async function loadVisible(user: SessionUser, kind: Kind, id: number): Promise<RecordRow> {
  const k = KINDS[kind];
  const scope = employeeScope(user, 2);
  const row = await queryOne<RecordRow>(
    `SELECT r.employee_id, r.status::text AS status, r.file_id,
            ${k.hasCreator ? 'r.created_by' : 'NULL::int AS created_by'},
            ${k.confidential ? 'r.category::text AS category' : 'NULL::text AS category'}
       FROM ${k.table} r JOIN employees e ON e.id = r.employee_id
      WHERE r.id = $1 AND ${scope.sql}`,
    [id, ...scope.params]
  );
  if (!row) throw notFound(kind === 'documents' ? 'Hujjat' : kind === 'certificates' ? 'Sertifikat' : kind === 'education' ? "Ta'lim ma'lumoti" : 'Ariza');
  if (
    k.confidential &&
    (CONFIDENTIAL_CATEGORIES as readonly string[]).includes(row.category ?? '') &&
    !seesConfidential(user) &&
    user.employeeId !== row.employee_id
  ) {
    throw notFound('Hujjat');
  }
  return row;
}

const isConfidential = (r: RecordRow) => (CONFIDENTIAL_CATEGORIES as readonly string[]).includes(r.category ?? '');

async function readSinglePart(req: FastifyRequest) {
  if (!req.isMultipart()) throw new HttpError(400, 'Fayl multipart/form-data sifatida yuborilishi kerak.');
  const part = await req.file();
  if (!part) throw new HttpError(400, 'Fayl tanlanmagan.');
  return part;
}

export async function fileRoutes(app: FastifyInstance) {
  /**
   * Attach or replace the scan of a document / certificate / leave request.
   * HR may always do it. The owner may do it until the record is approved, and
   * whoever submitted it (e.g. a department head) while it is pending.
   * A non-HR upload sends a rejected record back to review.
   */
  app.post<{ Params: { kind: string; id: string } }>('/api/:kind/:id/file', async (req) => {
    const user = requireUser(req);
    const { kind, id } = params.parse(req.params);
    const rec = await loadVisible(user, kind, id);
    const isHr = hasHrRights(user);
    const isOwner = user.employeeId === rec.employee_id;
    const isSubmitter = rec.created_by === user.id;
    if (!isHr && !(isOwner && rec.status !== 'approved') && !(isSubmitter && rec.status === 'pending')) {
      throw new HttpError(403, "Tasdiqlangan yozuvning faylini faqat HR bo'limi almashtira oladi.");
    }

    const part = await readSinglePart(req);
    const k = KINDS[kind];
    const fileId = await withUpload(part, user.id, undefined, async (stored, db) => {
      const resubmit = !isHr && rec.status === 'rejected';
      await query(
        `UPDATE ${k.table} SET file_id = $2, ${resubmit ? `status = 'pending',` : ''} updated_at = now() WHERE id = $1`,
        [id, stored.id],
        db
      );
      const obsolete = await deleteFileRow(rec.file_id, db);
      await audit(req, 'upload_file', k.entity, id, { fileId: stored.id, replaced: rec.file_id !== null, resubmitted: resubmit }, db);
      return { result: stored.id, obsolete };
    });
    return { id, fileId };
  });

  /** Download (or ?inline=1 to preview) the attached scan. Every access is audited. */
  app.get<{ Params: { kind: string; id: string }; Querystring: { inline?: string } }>(
    '/api/:kind/:id/file',
    async (req, reply) => {
      const user = requireUser(req);
      const { kind, id } = params.parse(req.params);
      const rec = await loadVisible(user, kind, id);
      if (!rec.file_id) throw new HttpError(404, 'Bu yozuvga fayl biriktirilmagan.');
      await audit(req, isConfidential(rec) ? 'view_confidential' : 'download_file', KINDS[kind].entity, id, {
        fileId: rec.file_id,
      });
      return sendStoredFile(reply, rec.file_id, req.query.inline === '1');
    }
  );

  /** A small JPEG of the scan for the cards (cached by the browser). */
  app.get<{ Params: { kind: string; id: string } }>('/api/:kind/:id/thumb', async (req, reply) => {
    const user = requireUser(req);
    const { kind, id } = params.parse(req.params);
    const rec = await loadVisible(user, kind, id);
    if (!rec.file_id) throw new HttpError(404, 'Bu yozuvga fayl biriktirilmagan.');
    return sendThumbnail(reply, await thumbnailFor(rec.file_id));
  });

  // ---- Profile photo -------------------------------------------------------

  const empId = z.coerce.number().int().positive();

  app.post<{ Params: { id: string } }>('/api/employees/:id/photo', async (req) => {
    const user = requireUser(req);
    const id = empId.parse(req.params.id);
    if (!hasHrRights(user) && user.employeeId !== id) {
      throw new HttpError(403, "Faqat o'z fotosuratingizni yuklay olasiz.");
    }
    const emp = await queryOne<{ photo_file_id: number | null }>('SELECT photo_file_id FROM employees WHERE id = $1', [id]);
    if (!emp) throw notFound('Xodim');
    const part = await readSinglePart(req);
    const fileId = await withUpload(part, user.id, ['image/jpeg', 'image/png'], async (stored, db) => {
      await query('UPDATE employees SET photo_file_id = $2, updated_at = now() WHERE id = $1', [id, stored.id], db);
      const obsolete = await deleteFileRow(emp.photo_file_id, db);
      await audit(req, 'upload_photo', 'employee', id, { fileId: stored.id }, db);
      return { result: stored.id, obsolete };
    });
    return { id, photoFileId: fileId };
  });

  app.delete<{ Params: { id: string } }>('/api/employees/:id/photo', async (req) => {
    const user = requireUser(req);
    const id = empId.parse(req.params.id);
    if (!hasHrRights(user) && user.employeeId !== id) throw new HttpError(403, "Bu amal uchun ruxsat yo'q.");
    const key = await transaction(async (db) => {
      const emp = await queryOne<{ photo_file_id: number | null }>(
        'SELECT photo_file_id FROM employees WHERE id = $1 FOR UPDATE',
        [id],
        db
      );
      if (!emp) throw notFound('Xodim');
      await query('UPDATE employees SET photo_file_id = NULL, updated_at = now() WHERE id = $1', [id], db);
      await audit(req, 'delete_photo', 'employee', id, undefined, db);
      return deleteFileRow(emp.photo_file_id, db);
    });
    await removeFromDisk(key);
    return { ok: true };
  });

  /** Photos are visible to anyone who may see the employee record. */
  app.get<{ Params: { id: string } }>('/api/employees/:id/photo', async (req, reply) => {
    requireUser(req);
    const id = empId.parse(req.params.id);
    // Photos are shown in the staff directory to every colleague; other files stay scoped.
    const emp = await queryOne<{ photo_file_id: number | null }>(
      `SELECT e.photo_file_id FROM employees e WHERE e.id = $1 AND e.status <> 'dismissed'`,
      [id]
    );
    if (!emp?.photo_file_id) throw notFound('Fotosurat');
    return sendStoredFile(reply, emp.photo_file_id, true);
  });
}

