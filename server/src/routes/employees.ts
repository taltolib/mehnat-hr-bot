import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { canSeePersonal, employeeScope } from '../access.ts';
import { audit, diff } from '../audit.ts';
import {
  assertTemporaryPassword,
  destroyAllSessionsForUser,
  hashPassword,
  requireRole,
  requireUser,
  USERNAME_RE,
  type SessionUser,
  isHr as hasHrRights,
} from '../auth.ts';
import { query, queryOne, transaction, type Db } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { notifyUsers, userOfEmployee, usersWithRole, without } from '../notify.ts';
import { roleForPosition, syncRoleWithPosition } from '../positionRoles.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana YYYY-MM-DD formatida bo\'lishi kerak');
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const employeeFields = {
  lastName: z.string().trim().min(1).max(60),
  firstName: z.string().trim().min(1).max(60),
  middleName: optText(60),
  birthDate: isoDate,
  gender: z.enum(['male', 'female']),
  phone: optText(32),
  email: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Email noto'g'ri"),
  address: optText(300),
  passportSeries: optText(4),
  passportNumber: optText(16),
  passportIssuedBy: optText(200),
  passportIssuedDate: isoDate.nullish().transform((v) => v ?? null),
  branchId: z.number().int().positive().nullish().transform((v) => v ?? null),
  departmentId: z.number().int().positive().nullish().transform((v) => v ?? null),
  positionId: z.number().int().positive().nullish().transform((v) => v ?? null),
  managerId: z.number().int().positive().nullish().transform((v) => v ?? null),
  hireDate: isoDate,
  status: z.enum(['active', 'on_leave', 'probation']),
  familyStatus: optText(60),
  previousExperience: optText(1000),
  vacationDaysLeft: z.number().int().min(0).max(365),
  /** Person/employee number on the Face ID terminal. */
  devicePersonId: optText(64),
};

const createBody = z.object({
  ...employeeFields,
  status: employeeFields.status.default('active'),
  vacationDaysLeft: employeeFields.vacationDaysLeft.default(21),
  account: z
    .object({
      username: z.string().trim().toLowerCase().regex(USERNAME_RE, "Login 3–32 ta belgi: a-z, 0-9, . _ -"),
      password: z.string().max(128),
      role: z.enum(['director', 'hr_admin', 'dept_head', 'employee', 'cashier', 'founder', 'intern']).default('employee'),
    })
    .nullish(),
});

const updateBody = z.object(employeeFields).partial();

/**
 * What a department head may change for the staff they look after: work details and
 * names, not personal data (contacts, passport, family) or the Face ID number.
 */
const headUpdateBody = z
  .object(employeeFields)
  .pick({
    lastName: true, firstName: true, middleName: true, birthDate: true, gender: true,
    branchId: true, departmentId: true, positionId: true, managerId: true,
    hireDate: true, status: true, previousExperience: true, vacationDaysLeft: true,
  })
  .partial();

/**
 * What employees fill in about themselves once HR has opened their account: personal and
 * passport details, contacts, past experience. Work details (department, position, hire
 * date, status) stay with HR. Employees also correct their own name; HR is told.
 */
const selfUpdateBody = z
  .object({
    lastName: employeeFields.lastName,
    firstName: employeeFields.firstName,
    middleName: employeeFields.middleName,
    birthDate: employeeFields.birthDate,
    gender: employeeFields.gender,
    phone: employeeFields.phone,
    email: employeeFields.email,
    address: employeeFields.address,
    passportSeries: employeeFields.passportSeries,
    passportNumber: employeeFields.passportNumber,
    passportIssuedBy: employeeFields.passportIssuedBy,
    passportIssuedDate: employeeFields.passportIssuedDate,
    familyStatus: employeeFields.familyStatus,
    previousExperience: employeeFields.previousExperience,
  })
  .partial();

const archiveBody = z.object({
  dismissalDate: isoDate,
  reason: optText(300),
});

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  departmentId: z.coerce.number().int().positive().optional(),
  positionId: z.coerce.number().int().positive().optional(),
  birthYear: z.coerce.number().int().min(1900).max(2100).optional(),
  status: z.enum(['active', 'on_leave', 'probation', 'dismissed', 'all']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** camelCase API field -> DB column */
const COLUMNS: Record<string, string> = {
  lastName: 'last_name',
  firstName: 'first_name',
  middleName: 'middle_name',
  birthDate: 'birth_date',
  gender: 'gender',
  phone: 'phone',
  email: 'email',
  address: 'address',
  passportSeries: 'passport_series',
  passportNumber: 'passport_number',
  passportIssuedBy: 'passport_issued_by',
  passportIssuedDate: 'passport_issued_date',
  branchId: 'branch_id',
  departmentId: 'department_id',
  positionId: 'position_id',
  managerId: 'manager_id',
  hireDate: 'hire_date',
  status: 'status',
  familyStatus: 'family_status',
  previousExperience: 'previous_experience',
  vacationDaysLeft: 'vacation_days_left',
  devicePersonId: 'device_person_id',
};
const PASSPORT_KEYS = ['passportSeries', 'passportNumber', 'passportIssuedBy', 'passportIssuedDate'];

const SELECT = `
  SELECT e.id, e.last_name, e.first_name, e.middle_name, e.birth_date, e.gender,
         e.phone, e.email, e.address,
         e.passport_series, e.passport_number, e.passport_issued_by, e.passport_issued_date,
         e.branch_id, b.name AS branch_name, e.department_id, d.name AS department_name,
         e.position_id, p.title AS position_title, p.level AS position_level,
         e.manager_id, em.id AS eff_manager_id, concat_ws(' ', m.last_name, m.first_name) AS manager_name,
         e.hire_date, e.dismissal_date, e.dismissal_reason, e.status,
         e.family_status, e.previous_experience, e.vacation_days_left, e.photo_file_id, e.device_person_id, e.incomplete_fields, e.created_at, e.updated_at,
         u.id AS user_id, u.username, u.role AS user_role, u.is_blocked AS user_blocked,
         u.last_login_at AS user_last_login_at,
         (SELECT count(*) FROM certificates c WHERE c.employee_id = e.id AND c.status = 'approved') AS certificates_count
    FROM employees e
    LEFT JOIN branches b ON b.id = e.branch_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    -- The founder (an active founder account linked to a profile) stands above everyone.
    LEFT JOIN LATERAL (
      SELECT fu.employee_id AS id FROM users fu
       WHERE fu.role = 'founder' AND NOT fu.is_blocked AND fu.employee_id IS NOT NULL
       ORDER BY fu.id LIMIT 1
    ) f ON true
    -- Direct manager: the one HR set; otherwise the department head; for heads, the
    -- director and staff without a department, the founder.
    LEFT JOIN LATERAL (
      SELECT CASE
        WHEN e.manager_id IS NOT NULL THEN e.manager_id
        WHEN f.id = e.id THEN NULL
        WHEN d.head_employee_id IS NOT NULL AND d.head_employee_id <> e.id
             AND NOT EXISTS (SELECT 1 FROM departments h WHERE h.head_employee_id = e.id) THEN d.head_employee_id
        ELSE f.id END AS id
    ) em ON true
    LEFT JOIN employees m ON m.id = em.id
    LEFT JOIN users u ON u.employee_id = e.id`;

type Row = Record<string, any>;

function present(row: Row, viewer: SessionUser) {
  const personal = canSeePersonal(viewer, row.id);
  return {
    id: row.id,
    lastName: row.last_name,
    firstName: row.first_name,
    middleName: row.middle_name,
    fullName: [row.last_name, row.first_name, row.middle_name].filter(Boolean).join(' '),
    birthDate: row.birth_date,
    gender: row.gender,
    incompleteFields: row.incomplete_fields ?? [],
    phone: personal ? row.phone : null,
    email: personal ? row.email : null,
    address: personal ? row.address : null,
    passport: personal
      ? {
          series: row.passport_series,
          number: row.passport_number,
          issuedBy: row.passport_issued_by,
          issuedDate: row.passport_issued_date,
        }
      : null,
    departmentId: row.department_id,
    branchId: row.branch_id ?? null,
    branchName: row.branch_name ?? null,
    departmentName: row.department_name,
    positionId: row.position_id,
    positionTitle: row.position_title,
    positionLevel: row.position_level,
    managerId: row.manager_id,
    managerName: row.manager_name || null,
    /** The manager shown: the one HR set, or the department head / founder automatically. */
    effectiveManagerId: row.eff_manager_id ?? null,
    managerAuto: row.manager_id === null && row.eff_manager_id !== null,
    hireDate: row.hire_date,
    dismissalDate: row.dismissal_date,
    dismissalReason: row.dismissal_reason,
    status: row.status,
    familyStatus: personal ? row.family_status : null,
    previousExperience: row.previous_experience,
    vacationDaysLeft: row.vacation_days_left,
    hasPhoto: row.photo_file_id !== null,
    devicePersonId: hasHrRights(viewer) ? row.device_person_id : null,
    ratingAt: row.rating_at ?? null,
    certificatesCount: row.certificates_count,
    account:
      hasHrRights(viewer) && row.user_id
        ? {
            userId: row.user_id,
            username: row.username,
            role: row.user_role,
            isBlocked: row.user_blocked,
            lastLoginAt: row.user_last_login_at,
          }
        : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadVisible(req: FastifyRequest, id: number, db?: Db) {
  const user = requireUser(req);
  const scope = employeeScope(user, 2);
  const row = await queryOne<Row>(`${SELECT} WHERE e.id = $1 AND ${scope.sql}`, [id, ...scope.params], db);
  if (!row) throw notFound('Xodim');
  return { user, row };
}

/** Rejects references to departments/positions/managers that don't exist or don't fit. */
async function validateRefs(
  data: { branchId?: number | null; departmentId?: number | null; positionId?: number | null; managerId?: number | null },
  selfId: number | null,
  db: Db
) {
  if (data.branchId != null) {
    if (!(await queryOne('SELECT 1 FROM branches WHERE id = $1', [data.branchId], db))) {
      throw new HttpError(400, 'Filial topilmadi.');
    }
  }
  if (data.departmentId != null) {
    if (!(await queryOne('SELECT 1 FROM departments WHERE id = $1 AND NOT archived', [data.departmentId], db))) {
      throw new HttpError(400, "Bo'lim topilmadi.");
    }
  }
  if (data.positionId != null) {
    const pos = await queryOne<{ department_id: number | null }>(
      'SELECT department_id FROM positions WHERE id = $1',
      [data.positionId],
      db
    );
    if (!pos) throw new HttpError(400, 'Lavozim topilmadi.');
  }
  if (data.managerId != null) {
    if (data.managerId === selfId) throw new HttpError(400, "Xodim o'ziga rahbar bo'la olmaydi.");
    const mgr = await queryOne<{ status: string }>('SELECT status FROM employees WHERE id = $1', [data.managerId], db);
    if (!mgr) throw new HttpError(400, 'Rahbar topilmadi.');
    if (mgr.status === 'dismissed') throw new HttpError(400, "Ishdan bo'shagan xodim rahbar bo'la olmaydi.");
  }
}

/** Attach previously unmatched check-ins that carry this terminal person id. */
async function linkDeviceEvents(employeeId: number, devicePersonId: unknown, db: Db) {
  if (typeof devicePersonId !== 'string' || !devicePersonId) return;
  const taken = await queryOne<{ id: number }>(
    'SELECT id FROM employees WHERE device_person_id = $1 AND id <> $2',
    [devicePersonId, employeeId],
    db
  );
  if (taken) throw new HttpError(409, 'Bu Face ID raqami boshqa xodimga biriktirilgan.');
  await query(
    'UPDATE attendance_events SET employee_id = $1 WHERE device_person_id = $2 AND employee_id IS NULL',
    [employeeId, devicePersonId],
    db
  );
}

/** Opens a new position-history entry (closing the current one) with name snapshots. */
async function recordPosition(
  employeeId: number,
  startDate: string | null,
  changedBy: number,
  db: Db
): Promise<{ departmentName: string | null; positionTitle: string | null }> {
  await query(
    `UPDATE position_history SET end_date = GREATEST(current_date, start_date)
      WHERE employee_id = $1 AND end_date IS NULL`,
    [employeeId],
    db
  );
  const r = await queryOne<{ department_name: string | null; position_title: string | null }>(
    `INSERT INTO position_history (employee_id, department_id, department_name, position_id, position_title, start_date, changed_by)
     SELECT e.id, e.department_id, d.name, e.position_id, p.title, COALESCE($2::date, current_date), $3
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
      WHERE e.id = $1
     RETURNING department_name, position_title`,
    [employeeId, startDate, changedBy],
    db
  );
  return { departmentName: r?.department_name ?? null, positionTitle: r?.position_title ?? null };
}

function redactForAudit(changes: Record<string, { from: unknown; to: unknown }>) {
  for (const key of PASSPORT_KEYS) {
    if (changes[key]) changes[key] = { from: '***', to: '***' };
  }
  return changes;
}

export async function employeeRoutes(app: FastifyInstance) {
  app.get('/api/employees', async (req) => {
    const user = requireUser(req);
    const f = listQuery.parse(req.query);
    const params: unknown[] = [];
    const where: string[] = [];

    const scope = employeeScope(user, 1);
    where.push(scope.sql);
    params.push(...scope.params);

    if (f.q) {
      params.push(`%${f.q.toLowerCase()}%`);
      where.push(
        `lower(concat_ws(' ', e.last_name, e.first_name, e.middle_name)) LIKE $${params.length}`
      );
    }
    if (f.departmentId) {
      params.push(f.departmentId);
      where.push(`e.department_id = $${params.length}`);
    }
    if (f.positionId) {
      params.push(f.positionId);
      where.push(`e.position_id = $${params.length}`);
    }
    if (f.birthYear) {
      params.push(f.birthYear);
      where.push(`extract(year FROM e.birth_date) = $${params.length}`);
    }
    if (!f.status) where.push(`e.status <> 'dismissed'`);
    else if (f.status !== 'all') {
      params.push(f.status);
      where.push(`e.status = $${params.length}`);
    }

    const whereSql = where.join(' AND ');
    const [{ total }] = await query<{ total: number }>(
      `SELECT count(*) AS total FROM employees e WHERE ${whereSql}`,
      params
    );
    params.push(f.limit, f.offset);
    const rows = await query<Row>(
      `${SELECT} WHERE ${whereSql}
       ORDER BY lower(e.last_name), lower(e.first_name), e.id
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return { total, items: rows.map((r) => present(r, user)) };
  });

  app.get<{ Params: { id: string } }>('/api/employees/:id', async (req) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { user, row } = await loadVisible(req, id);
    if (row.passport_number && canSeePersonal(user, id) && user.employeeId !== id) {
      await audit(req, 'view_confidential', 'employee', id, { fields: ['passport'] });
    }
    return present(row, user);
  });

  app.post('/api/employees', async (req, reply) => {
    const user = requireRole(req, 'hr_admin');
    const body = createBody.parse(req.body);
    if (body.account) assertTemporaryPassword(body.account.password);

    const id = await transaction(async (db) => {
      await validateRefs(body, null, db);
      if (body.devicePersonId) {
        const taken = await queryOne('SELECT 1 FROM employees WHERE device_person_id = $1', [body.devicePersonId], db);
        if (taken) throw new HttpError(409, 'Bu Face ID raqami boshqa xodimga biriktirilgan.');
      }
      const keys = Object.keys(COLUMNS).filter((k) => k in body);
      const values = keys.map((k) => (body as Record<string, unknown>)[k]);
      const [{ id }] = await query<{ id: number }>(
        `INSERT INTO employees (${keys.map((k) => COLUMNS[k]).join(', ')})
         VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
        values,
        db
      );
      await audit(req, 'create', 'employee', id, { fullName: `${body.lastName} ${body.firstName}` }, db);
      await linkDeviceEvents(id, body.devicePersonId, db);
      const pos = await recordPosition(id, body.hireDate, user.id, db);
      await notifyUsers(without(await usersWithRole(['hr_admin', 'director', 'founder'], db), user.id), {
        kind: 'new_employee',
        title: `Yangi xodim qabul qilindi: ${body.lastName} ${body.firstName}`,
        body: [pos.positionTitle, pos.departmentName].filter(Boolean).join(', ') || null,
        link: 'employees',
        dedupeKey: `new-emp:${id}`,
      }, db);

      if (body.account) {
        const taken = await queryOne('SELECT 1 FROM users WHERE username = $1', [body.account.username], db);
        if (taken) throw new HttpError(409, 'Bu login band. Boshqa login tanlang.');
        const [{ id: userId }] = await query<{ id: number }>(
          `INSERT INTO users (username, password_hash, role, employee_id) VALUES ($1, $2, $3, $4) RETURNING id`,
          [body.account.username, await hashPassword(body.account.password), body.account.role, id],
          db
        );
        await audit(req, 'create', 'user', userId, { username: body.account.username, role: body.account.role }, db);
      }
      return id;
    });

    const row = await queryOne<Row>(`${SELECT} WHERE e.id = $1`, [id]);
    reply.code(201);
    return present(row!, user);
  });

  app.patch<{ Params: { id: string } }>('/api/employees/:id', async (req) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { user, row } = await loadVisible(req, id);

    const isHr = hasHrRights(user);
    // A department head edits the staff they look after (loadVisible checked the scope).
    const isHead = !isHr && user.role === 'dept_head' && user.employeeId !== id;
    if (!isHr && !isHead && user.employeeId !== id) throw new HttpError(403, "Bu amal uchun ruxsat yo'q.");
    if (row.status === 'dismissed' && !isHr) throw new HttpError(403, 'Arxivdagi profilni tahrirlab bo\'lmaydi.');
    if (isHead && ['hr_admin', 'director', 'founder'].includes(row.user_role)) {
      throw new HttpError(403, "Rahbariyat va HR profilini faqat HR tahrirlaydi.");
    }

    const raw = (req.body ?? {}) as Record<string, unknown>;
    const body: Record<string, unknown> = isHr ? updateBody.parse(raw) : isHead ? headUpdateBody.parse(raw) : selfUpdateBody.parse(raw);
    if (isHead && body.positionId != null && 'positionId' in raw) {
      const pos = await queryOne<{ title: string; level: string }>('SELECT title, level::text AS level FROM positions WHERE id = $1', [body.positionId]);
      if (pos && ['hr_admin', 'director', 'founder'].includes(roleForPosition(pos.title, pos.level))) {
        throw new HttpError(403, "Bu lavozimni faqat HR tayinlaydi.");
      }
    }
    const fullName = (l: unknown, f: unknown, m: unknown) => [l, f, m].filter(Boolean).join(' ');
    const oldName = fullName(row.last_name, row.first_name, row.middle_name);
    const newName = fullName(
      'lastName' in raw ? body.lastName : row.last_name,
      'firstName' in raw ? body.firstName : row.first_name,
      'middleName' in raw ? body.middleName : row.middle_name
    );
    const selfRenamed = !isHr && !isHead && newName !== oldName;
    // Only touch fields the client actually sent (ignores schema defaults/transforms of absent keys).
    const keys = Object.keys(body).filter((k) => k in raw && k in COLUMNS);
    if (keys.length === 0) return present(row, user);

    await transaction(async (db) => {
      await validateRefs(body, id, db);
      if ('devicePersonId' in raw) {
        await linkDeviceEvents(id, body.devicePersonId, db);
        // Individual hours belong to the terminal id; the next Face ID sync sets the new ones.
        await query('UPDATE employees SET work_start = NULL, work_end = NULL WHERE id = $1 AND device_person_id IS DISTINCT FROM $2', [id, body.devicePersonId ?? null], db);
      }
      const sets = keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}`);
      await query(
        `UPDATE employees SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`,
        [id, ...keys.map((k) => body[k])],
        db
      );
      // The login role follows the position (HR → HR administrator, director, head), but only
      // when the position really changes: saving the card must not undo a role set by hand.
      if (keys.includes('positionId') && (body.positionId ?? null) !== (row.position_id ?? null)) {
        const role = await syncRoleWithPosition(id, db);
        if (role) await audit(req, 'role_from_position', 'employee', id, { role }, db);
      }
      // Fields HR has now filled in on an imported profile are no longer flagged.
      const filled = [
        ...(keys.includes('birthDate') ? ['birth_date'] : []),
        ...(keys.includes('gender') ? ['gender'] : []),
        // The guessed hire date and name order count as checked once HR changes them.
        ...(keys.includes('hireDate') && body.hireDate !== row.hire_date ? ['hire_date'] : []),
        ...((keys.includes('lastName') && body.lastName !== row.last_name) || (keys.includes('firstName') && body.firstName !== row.first_name)
          ? ['name']
          : []),
      ];
      if (filled.length)
        await query(
          `UPDATE employees SET incomplete_fields = ARRAY(SELECT f FROM unnest(incomplete_fields) f WHERE f <> ALL($2::text[]))
            WHERE id = $1 AND incomplete_fields && $2::text[]`,
          [id, filled],
          db
        );
      const before = present(row, { ...user, role: 'hr_admin' }) as Record<string, any>;
      const flatBefore: Record<string, unknown> = {
        ...before,
        passportSeries: before.passport?.series,
        passportNumber: before.passport?.number,
        passportIssuedBy: before.passport?.issuedBy,
        passportIssuedDate: before.passport?.issuedDate,
      };
      const changes = redactForAudit(diff(flatBefore, body));
      if (Object.keys(changes).length) await audit(req, 'update', 'employee', id, changes, db);

      // Position/department change: history entry + notify the employee and HR.
      if ((changes.departmentId || changes.positionId) && row.status !== 'dismissed') {
        const pos = await recordPosition(id, null, user.id, db);
        const text = [pos.positionTitle ?? 'Lavozim belgilanmagan', pos.departmentName ?? "bo'lim belgilanmagan"].join(', ');
        const stamp = Date.now();
        await notifyUsers(await userOfEmployee(id, db), {
          kind: 'position_change',
          title: "Lavozimingiz yoki bo'limingiz o'zgardi",
          body: `Yangi: ${text}`,
          link: 'position_dept',
          dedupeKey: `pos:${id}:${stamp}`,
        }, db);
        await notifyUsers(without(await usersWithRole(['hr_admin', 'director', 'founder'], db), user.id), {
          kind: 'position_change',
          title: `Lavozim o'zgarishi: ${row.last_name} ${row.first_name}`,
          body: `Yangi: ${text}`,
          link: 'employees',
          dedupeKey: `pos:${id}:${stamp}`,
        }, db);
      }

      // An employee corrected their own name: HR sees it (and can put it back).
      if (selfRenamed) {
        await notifyUsers(await usersWithRole(['hr_admin'], db), {
          kind: 'submission',
          title: `Xodim ism-familiyasini o'zgartirdi: ${newName}`,
          body: `Avval: ${oldName}`,
          link: 'employees',
          dedupeKey: `rename:${id}:${Date.now()}`,
        }, db);
      }
    });

    const updated = await queryOne<Row>(`${SELECT} WHERE e.id = $1`, [id]);
    return present(updated!, user);
  });

  /** Position and department history (spec §5Б), newest first. */
  app.get<{ Params: { id: string } }>('/api/employees/:id/history', async (req) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    await loadVisible(req, id);
    return query(
      `SELECT h.id, h.department_name AS "departmentName", h.position_title AS "positionTitle",
              h.start_date AS "startDate", h.end_date AS "endDate", u.username AS "changedBy"
         FROM position_history h LEFT JOIN users u ON u.id = h.changed_by
        WHERE h.employee_id = $1 ORDER BY h.start_date DESC, h.id DESC`,
      [id]
    );
  });

  /** Archive (dismiss): marks the employee dismissed and blocks their account. */
  app.post<{ Params: { id: string } }>('/api/employees/:id/archive', async (req) => {
    const user = requireRole(req, 'hr_admin');
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { dismissalDate, reason } = archiveBody.parse(req.body);
    await transaction(async (db) => {
      const emp = await queryOne<{ status: string }>('SELECT status FROM employees WHERE id = $1 FOR UPDATE', [id], db);
      if (!emp) throw notFound('Xodim');
      if (emp.status === 'dismissed') throw new HttpError(409, 'Xodim allaqachon arxivda.');
      const order = await queryOne<{ id: number }>(
        `SELECT id FROM hr_documents
          WHERE employee_id = $1 AND category = 'dismissal_order' AND status <> 'rejected' AND file_id IS NOT NULL
          LIMIT 1`,
        [id],
        db
      );
      if (!order) throw new HttpError(400, "Avval ishdan bo'shatish buyrug'ini yuklang.");
      await query(
        `UPDATE employees SET status = 'dismissed', dismissal_date = $2, dismissal_reason = $3, updated_at = now()
          WHERE id = $1`,
        [id, dismissalDate, reason],
        db
      );
      const acc = await queryOne<{ id: number }>(
        'UPDATE users SET is_blocked = true, updated_at = now() WHERE employee_id = $1 RETURNING id',
        [id],
        db
      );
      if (acc) await destroyAllSessionsForUser(acc.id, db);
      await query('UPDATE departments SET head_employee_id = NULL WHERE head_employee_id = $1', [id], db);
      await query('UPDATE employees SET manager_id = NULL WHERE manager_id = $1', [id], db);
      await query(
        `UPDATE position_history SET end_date = GREATEST($2::date, start_date) WHERE employee_id = $1 AND end_date IS NULL`,
        [id, dismissalDate],
        db
      );
      await audit(req, 'archive', 'employee', id, { dismissalDate, reason, accountBlocked: Boolean(acc) }, db);
    });
    const row = await queryOne<Row>(`${SELECT} WHERE e.id = $1`, [id]);
    return present(row!, user);
  });

  /** Restore from archive. The login account stays blocked until HR unblocks it. */
  app.post<{ Params: { id: string } }>('/api/employees/:id/restore', async (req) => {
    const user = requireRole(req, 'hr_admin');
    const id = z.coerce.number().int().positive().parse(req.params.id);
    await transaction(async (db) => {
      const res = await query(
        `UPDATE employees SET status = 'active', dismissal_date = NULL, dismissal_reason = NULL, updated_at = now()
          WHERE id = $1 AND status = 'dismissed' RETURNING id`,
        [id],
        db
      );
      if (res.length === 0) throw new HttpError(409, 'Xodim arxivda emas.');
      await recordPosition(id, null, user.id, db);
      await audit(req, 'restore', 'employee', id, undefined, db);
    });
    const row = await queryOne<Row>(`${SELECT} WHERE e.id = $1`, [id]);
    return present(row!, user);
  });
}
