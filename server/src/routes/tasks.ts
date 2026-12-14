/**
 * Tasks beyond the daily sheet (vazifalar).
 *
 * Who gives a task to whom follows the hierarchy: the director and the founder to anyone,
 * a department head to the staff they look after, and anyone to themselves — at once. A task
 * for anyone else (an employee for a colleague, a head for someone in another department)
 * goes first as a request to that person's department head; it reaches the person only once
 * the head approves it. A task has a start and an end; from its start it shows in the person's
 * daily sheet until done. The person doing it writes its stages, nested as deep as they
 * like, and ticks them; a tick is final and keeps its time. Each stage and the task itself
 * may carry a note and evidence files (photos, videos, documents).
 *
 * A task is seen by the person doing it, by whoever gave it, and by those above in the
 * hierarchy: the department head (their staff) and the director and founder (everyone).
 * HR sees every task too, as the founder does.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { audit } from '../audit.ts';
import { requireUser, type SessionUser } from '../auth.ts';
import { query, queryOne, transaction, type Db } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { deleteFileRow, EVIDENCE_MAX_BYTES, EVIDENCE_TYPES, removeFromDisk, sendStoredFile, sendThumbnail, thumbnailFor, withUpload } from '../files.ts';
import { notifyUsers, userOfEmployee } from '../notify.ts';

const MAX_STEPS = 100;
const MAX_DEPTH = 6;

const idParam = z.object({ id: z.coerce.number().int().positive() });
const noteBody = z.object({ note: z.string().trim().max(1000).optional().nullable() });
const stepText = z.string().trim().min(1, 'Bosqich matnini yozing.').max(300);
const when = z.string().datetime({ offset: true, message: "Sana va vaqt noto'g'ri." });

const isTop = (user: SessionUser) => user.role === 'director' || user.role === 'founder';
/** HR sees every task as the director and the founder do, but gives none to others directly. */
const seesAll = (user: SessionUser) => isTop(user) || user.role === 'hr_admin';

// ---------- who may see / give ----------

/** People the user oversees in the hierarchy (besides themselves). */
async function oversees(user: SessionUser, employeeId: number, db?: Db): Promise<boolean> {
  if (isTop(user)) return true;
  if (user.role !== 'dept_head') return false;
  const scope = employeeScope(user, 2);
  return Boolean(await queryOne(`SELECT 1 FROM employees e WHERE e.id = $1 AND ${scope.sql}`, [employeeId, ...scope.params], db));
}

/** Without a request: to oneself, and to the people one oversees. */
async function assignsDirectly(user: SessionUser, employeeId: number, db?: Db): Promise<boolean> {
  if (user.employeeId === employeeId) return true;
  return oversees(user, employeeId, db);
}

async function isActive(employeeId: number, db?: Db): Promise<boolean> {
  const e = await queryOne<{ status: string }>('SELECT status::text AS status FROM employees WHERE id = $1', [employeeId], db);
  return Boolean(e && e.status !== 'dismissed');
}

/**
 * Who decides a request for this person: the department heads who look after them (a head
 * for their own person: themselves). With no such head, the director and the founder.
 */
async function approversOf(employeeId: number, db?: Db): Promise<number[]> {
  const heads = await query<{ id: number; employee_id: number | null; department_id: number | null }>(
    `SELECT u.id, u.employee_id, e.department_id FROM users u LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.role = 'dept_head' AND NOT u.is_blocked`,
    [],
    db
  );
  const out: number[] = [];
  for (const h of heads) {
    const head: SessionUser = { id: h.id, username: '', role: 'dept_head', employeeId: h.employee_id, departmentId: h.department_id, mustChangePassword: false };
    if (h.employee_id === employeeId || (await oversees(head, employeeId, db))) out.push(h.id);
  }
  if (out.length) return out;
  return (await query<{ id: number }>(`SELECT id FROM users WHERE role IN ('director', 'founder') AND NOT is_blocked`, [], db)).map((r) => r.id);
}

/** May this user approve or reject a request for this person? */
async function decides(user: SessionUser, employeeId: number, db?: Db): Promise<boolean> {
  if (isTop(user)) return true;
  if (user.role !== 'dept_head') return false;
  return (await approversOf(employeeId, db)).includes(user.id);
}

interface TaskRow {
  id: number;
  title: string;
  description: string | null;
  assignee_id: number;
  created_by: number | null;
  starts_at: string;
  due_at: string;
  done_at: string | null;
  note: string | null;
  approval: 'pending' | 'approved' | 'rejected';
  stage: 'todo' | 'doing';
}

async function loadTask(user: SessionUser, id: number, db?: Db): Promise<TaskRow> {
  const t = await queryOne<TaskRow>(
    `SELECT id, title, description, assignee_id, created_by, starts_at, due_at, done_at, note, approval, stage FROM work_tasks WHERE id = $1`,
    [id],
    db
  );
  if (!t) throw notFound('Vazifa');
  // A request not yet approved is seen by whoever asked and whoever decides, not by the person.
  const doer = t.assignee_id === user.employeeId && t.approval === 'approved';
  const sees =
    doer ||
    t.created_by === user.id ||
    seesAll(user) ||
    (t.approval === 'pending' ? await decides(user, t.assignee_id, db) : t.approval === 'approved' && (await oversees(user, t.assignee_id, db)));
  if (!sees) throw notFound('Vazifa');
  return t;
}

/** Only the person doing the task changes its stages, ticks, notes and evidence. */
async function doerTask(user: SessionUser, id: number, db?: Db): Promise<TaskRow> {
  const t = await loadTask(user, id, db);
  if (t.assignee_id !== user.employeeId || t.approval !== 'approved') throw new HttpError(403, "Vazifani faqat bajaruvchi belgilaydi.");
  if (t.done_at) throw new HttpError(409, 'Vazifa bajarilgan: endi o\'zgartirib bo\'lmaydi.');
  return t;
}

// ---------- shapes ----------

export interface FileRef {
  id: number;
  name: string;
  mime: string;
  size: number;
}

export interface StepView {
  id: number;
  parentId: number | null;
  depth: number;
  text: string;
  done: boolean;
  doneAt: string | null;
  note: string | null;
  files: FileRef[];
}

/** Orders rows of a tree depth-first (by position, then id) and adds each row's depth. */
export function flattenTree<T extends { id: number; parentId: number | null; position: number }>(rows: T[]): (T & { depth: number })[] {
  const kids = new Map<number | null, T[]>();
  for (const r of rows) {
    const k = kids.get(r.parentId) ?? [];
    k.push(r);
    kids.set(r.parentId, k);
  }
  for (const k of kids.values()) k.sort((a, b) => a.position - b.position || a.id - b.id);
  const out: (T & { depth: number })[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const r of kids.get(parent) ?? []) {
      out.push({ ...r, depth });
      walk(r.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const fileUrl = (id: number) => `/api/tasks/files/${id}`;

async function taskFiles(taskIds: number[]): Promise<Map<string, FileRef[]>> {
  const byKey = new Map<string, FileRef[]>();
  if (!taskIds.length) return byKey;
  const rows = await query<{ task_id: number; step_id: number | null; id: number; name: string; mime: string; size: number }>(
    `SELECT wf.task_id, wf.step_id, f.id, f.original_name AS name, f.mime_type AS mime, f.size_bytes AS size
       FROM work_task_files wf JOIN files f ON f.id = wf.file_id WHERE wf.task_id = ANY($1) ORDER BY f.id`,
    [taskIds]
  );
  for (const r of rows) {
    const key = `${r.task_id}:${r.step_id ?? 0}`;
    const list = byKey.get(key) ?? [];
    list.push({ id: r.id, name: r.name, mime: r.mime, size: r.size });
    byKey.set(key, list);
  }
  return byKey;
}

async function taskSteps(taskIds: number[]): Promise<Map<number, StepView[]>> {
  const out = new Map<number, StepView[]>();
  if (!taskIds.length) return out;
  const rows = await query<{ id: number; taskId: number; parentId: number | null; position: number; text: string; doneAt: string | null; note: string | null }>(
    `SELECT id, task_id AS "taskId", parent_id AS "parentId", position, text, to_char(done_at, 'DD.MM HH24:MI') AS "doneAt", note
       FROM work_task_steps WHERE task_id = ANY($1)`,
    [taskIds]
  );
  const files = await taskFiles(taskIds);
  for (const id of taskIds) {
    const flat = flattenTree(rows.filter((r) => r.taskId === id));
    out.set(
      id,
      flat.map((s) => ({
        id: s.id,
        parentId: s.parentId,
        depth: s.depth,
        text: s.text,
        done: s.doneAt !== null,
        doneAt: s.doneAt,
        note: s.note,
        files: files.get(`${id}:${s.id}`) ?? [],
      }))
    );
  }
  return out;
}

export type TaskStatus = 'scheduled' | 'not_started' | 'in_progress' | 'done' | 'overdue';

function statusOf(t: { starts_at: string; due_at: string; done_at: string | null; stage: string }, stepsDone: number, now = Date.now()): TaskStatus {
  if (t.done_at) return 'done';
  if (new Date(t.starts_at).getTime() > now) return 'scheduled';
  if (new Date(t.due_at).getTime() < now) return 'overdue';
  return t.stage === 'doing' || stepsDone > 0 ? 'in_progress' : 'not_started';
}

interface ListRow extends TaskRow {
  decider: string | null;
  decided_at: string | null;
  reject_reason: string | null;
  assignee_name: string;
  department_name: string | null;
  photo: boolean;
  updated_at: string;
  creator: string | null;
  creator_name: string | null;
}

/** Full view of tasks (with stages and evidence), as the list and the daily sheet show them. */
export async function presentTasks(rows: ListRow[]) {
  const ids = rows.map((r) => r.id);
  const steps = await taskSteps(ids);
  const files = await taskFiles(ids);
  return rows.map((r) => {
    const s = steps.get(r.id) ?? [];
    const done = s.filter((x) => x.done).length;
    const current = s.find((x) => !x.done && !s.some((c) => c.parentId === x.id && !c.done)) ?? null;
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      assignee: {
        id: r.assignee_id,
        fullName: r.assignee_name,
        departmentName: r.department_name,
        photoUrl: r.photo ? `/api/employees/${r.assignee_id}/photo?v=${encodeURIComponent(r.updated_at)}` : null,
      },
      createdBy: r.creator_name ?? r.creator,
      createdByUserId: r.created_by,
      /** pending: a request waiting for the department head; rejected: turned down. */
      approval: r.approval,
      decidedBy: r.decider,
      decidedAt: r.decided_at,
      rejectReason: r.reject_reason,
      startsAt: r.starts_at,
      dueAt: r.due_at,
      doneAt: r.done_at,
      note: r.note,
      files: files.get(`${r.id}:0`) ?? [],
      status: statusOf(r, done),
      /** The kanban column: todo, doing or done. */
      board: r.done_at ? 'done' : r.stage === 'doing' || done > 0 ? 'doing' : 'todo',
      stepsDone: done,
      stepsTotal: s.length,
      percent: r.done_at ? 100 : s.length ? Math.round((done * 100) / s.length) : 0,
      currentStep: r.done_at ? null : current?.text ?? null,
      steps: s,
    };
  });
}

const LIST_SELECT = `SELECT w.id, w.title, w.description, w.assignee_id, w.created_by, w.starts_at, w.due_at, w.done_at, w.note, w.stage,
       w.approval, w.reject_reason, to_char(w.decided_at, 'DD.MM HH24:MI') AS decided_at,
       (SELECT username FROM users du WHERE du.id = w.decided_by) AS decider,
       concat_ws(' ', e.last_name, e.first_name) AS assignee_name, d.name AS department_name,
       e.photo_file_id IS NOT NULL AS photo, e.updated_at::text AS updated_at,
       u.username AS creator, NULLIF(concat_ws(' ', ce.last_name, ce.first_name), '') AS creator_name
  FROM work_tasks w
  JOIN employees e ON e.id = w.assignee_id
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN users u ON u.id = w.created_by
  LEFT JOIN employees ce ON ce.id = u.employee_id`;

/** Tasks the person works on today: started, and not done before today. */
export async function activeTasksFor(employeeId: number, day: string) {
  const rows = await query<ListRow>(
    `${LIST_SELECT}
      WHERE w.assignee_id = $1 AND w.approval = 'approved'
        AND w.starts_at < ($2::date + 1) AND (w.done_at IS NULL OR w.done_at >= $2::date)
      ORDER BY w.due_at, w.id`,
    [employeeId, day]
  );
  return presentTasks(rows);
}

async function askerName(user: SessionUser): Promise<string> {
  if (!user.employeeId) return user.username;
  const e = await queryOne<{ name: string }>(`SELECT concat_ws(' ', last_name, first_name) AS name FROM employees WHERE id = $1`, [user.employeeId]);
  return e?.name || user.username;
}

async function tellAssignee(taskId: number, employeeId: number, title: string, description: string | null) {
  await notifyUsers(await userOfEmployee(employeeId), {
    kind: 'task',
    title: `Yangi vazifa: ${title}`.slice(0, 200),
    body: description,
    link: 'tasks',
    dedupeKey: `task:${taskId}`,
  });
}

async function readEvidence(req: FastifyRequest) {
  if (!req.isMultipart()) throw new HttpError(400, 'Fayl multipart/form-data sifatida yuborilishi kerak.');
  const part = await req.file({ limits: { fileSize: EVIDENCE_MAX_BYTES } });
  if (!part) throw new HttpError(400, 'Fayl tanlanmagan.');
  return part;
}

// ---------- routes ----------

export async function taskRoutes(app: FastifyInstance) {
  /**
   * Everyone a task can be given to (themselves first). `direct`: it reaches them at once;
   * otherwise it goes as a request to their department head.
   */
  app.get('/api/tasks/assignable', async (req) => {
    const user = requireUser(req);
    const rows = await query<{ id: number; fullName: string; departmentName: string | null }>(
      `SELECT e.id, concat_ws(' ', e.last_name, e.first_name) AS "fullName", d.name AS "departmentName"
         FROM employees e LEFT JOIN departments d ON d.id = e.department_id
        WHERE e.status <> 'dismissed' AND EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id AND NOT u.is_blocked)
        ORDER BY lower(e.last_name), lower(e.first_name)`
    );
    const out = [];
    for (const r of rows) out.push({ ...r, self: r.id === user.employeeId, direct: await assignsDirectly(user, r.id) });
    return out.sort((a, b) => Number(b.self) - Number(a.self));
  });

  /**
   * mine: given to me · given: I gave to others (with requests) · team: everyone I oversee ·
   * requests: tasks others ask to give to my people, waiting for my decision.
   */
  app.get('/api/tasks', async (req) => {
    const user = requireUser(req);
    const { view = 'mine' } = z.object({ view: z.enum(['mine', 'given', 'team', 'requests']).optional() }).parse(req.query);
    let where: string;
    let params: unknown[];
    if (view === 'requests') {
      const pending = await query<{ id: number; assignee_id: number }>("SELECT id, assignee_id FROM work_tasks WHERE approval = 'pending'");
      const ids: number[] = [];
      for (const p of pending) if (await decides(user, p.assignee_id)) ids.push(p.id);
      where = 'w.id = ANY($1)';
      params = [ids];
    } else if (view === 'mine') {
      where = "w.assignee_id = $1 AND w.approval = 'approved'";
      params = [user.employeeId ?? -1];
    } else if (view === 'given') {
      where = 'w.created_by = $1 AND w.assignee_id IS DISTINCT FROM $2';
      params = [user.id, user.employeeId ?? -1];
    } else {
      if (!seesAll(user) && user.role !== 'dept_head') throw new HttpError(403, "Jamoa vazifalarini rahbarlar ko'radi.");
      const scope = seesAll(user) ? { sql: 'TRUE', params: [] } : employeeScope(user, 2);
      where = `w.assignee_id IS DISTINCT FROM $1 AND w.approval = 'approved' AND ${scope.sql}`;
      params = [user.employeeId ?? -1, ...scope.params];
    }
    const rows = await query<ListRow>(
      `${LIST_SELECT} WHERE ${where}
        AND (w.done_at IS NULL OR w.done_at > now() - interval '30 days')
        ORDER BY (w.done_at IS NOT NULL), w.due_at, w.id LIMIT 500`,
      params
    );
    return presentTasks(rows);
  });

  app.get('/api/tasks/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    await loadTask(user, id);
    const rows = await query<ListRow>(`${LIST_SELECT} WHERE w.id = $1`, [id]);
    return (await presentTasks(rows))[0];
  });

  app.post('/api/tasks', async (req, reply) => {
    const user = requireUser(req);
    const body = z
      .object({
        title: z.string().trim().min(1, 'Vazifa nomini yozing.').max(300),
        description: z.string().trim().max(2000).optional().nullable(),
        assigneeIds: z.array(z.number().int().positive()).min(1, 'Bajaruvchini tanlang.').max(200),
        startsAt: when,
        dueAt: when,
      })
      .parse(req.body);
    if (new Date(body.dueAt) <= new Date(body.startsAt)) throw new HttpError(400, "Tugash vaqti boshlanish vaqtidan keyin bo'lishi kerak.");
    const ids = [...new Set(body.assigneeIds)];
    const created = await transaction(async (db) => {
      const out: { id: number; assigneeId: number; direct: boolean }[] = [];
      for (const a of ids) {
        if (!(await isActive(a, db))) throw new HttpError(400, "Bu xodim faol emas.");
        const direct = await assignsDirectly(user, a, db);
        const row = await queryOne<{ id: number }>(
          `INSERT INTO work_tasks (title, description, assignee_id, created_by, starts_at, due_at, approval)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [body.title, body.description || null, a, user.id, body.startsAt, body.dueAt, direct ? 'approved' : 'pending'],
          db
        );
        out.push({ id: row!.id, assigneeId: a, direct });
      }
      return out;
    });
    const asker = await askerName(user);
    for (const c of created) {
      if (c.direct) {
        if (c.assigneeId !== user.employeeId) await tellAssignee(c.id, c.assigneeId, body.title, body.description ?? null);
        continue;
      }
      const who = await queryOne<{ name: string }>(`SELECT concat_ws(' ', last_name, first_name) AS name FROM employees WHERE id = $1`, [c.assigneeId]);
      await notifyUsers(await approversOf(c.assigneeId), {
        kind: 'task',
        title: `Vazifa so'rovi: ${who?.name ?? ''} uchun`.slice(0, 200),
        body: `${asker}: ${body.title}`.slice(0, 1000),
        link: 'tasks',
        dedupeKey: `task-request:${c.id}`,
      });
    }
    await audit(req, 'create', 'work_task', created[0].id, { count: created.length, requests: created.filter((c) => !c.direct).length });
    return reply.code(201).send({ ids: created.map((c) => c.id), requested: created.filter((c) => !c.direct).length });
  });

  /** The department head (or the director, the founder) approves or turns down a request. */
  app.post('/api/tasks/:id/decision', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { approve, reason } = z.object({ approve: z.boolean(), reason: z.string().trim().max(500).optional().nullable() }).parse(req.body);
    const t = await queryOne<{ title: string; description: string | null; assignee_id: number; created_by: number | null; approval: string }>(
      'SELECT title, description, assignee_id, created_by, approval FROM work_tasks WHERE id = $1',
      [id]
    );
    if (!t || !(await decides(user, t.assignee_id))) throw notFound('Vazifa');
    if (t.approval !== 'pending') throw new HttpError(409, "Bu so'rov bo'yicha qaror allaqachon qabul qilingan.");
    if (!approve && !reason) throw new HttpError(400, 'Rad etish sababini yozing.');
    await query(
      `UPDATE work_tasks SET approval = $2, decided_by = $3, decided_at = now(), reject_reason = $4 WHERE id = $1 AND approval = 'pending'`,
      [id, approve ? 'approved' : 'rejected', user.id, approve ? null : reason]
    );
    await audit(req, approve ? 'approve' : 'reject', 'work_task', id);
    if (approve) await tellAssignee(id, t.assignee_id, t.title, t.description);
    if (t.created_by) {
      await notifyUsers([t.created_by], {
        kind: 'task',
        title: `${approve ? "Vazifa so'rovi tasdiqlandi" : "Vazifa so'rovi rad etildi"}: ${t.title}`.slice(0, 200),
        body: approve ? null : reason ?? null,
        link: 'tasks',
        dedupeKey: `task-decision:${id}`,
      });
    }
    return { id, approval: approve ? 'approved' : 'rejected' };
  });

  /** Whoever gave the task changes its name, text and times while it is not done. */
  app.patch('/api/tasks/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const t = await loadTask(user, id);
    if (t.created_by !== user.id) throw new HttpError(403, "Vazifani faqat uni bergan kishi o'zgartiradi.");
    if (t.done_at) throw new HttpError(409, 'Vazifa bajarilgan.');
    const body = z
      .object({
        title: z.string().trim().min(1).max(300).optional(),
        description: z.string().trim().max(2000).optional().nullable(),
        startsAt: when.optional(),
        dueAt: when.optional(),
      })
      .parse(req.body);
    const starts = body.startsAt ?? t.starts_at;
    const due = body.dueAt ?? t.due_at;
    if (new Date(due) <= new Date(starts)) throw new HttpError(400, "Tugash vaqti boshlanish vaqtidan keyin bo'lishi kerak.");
    await query(
      `UPDATE work_tasks SET title = $2, description = $3, starts_at = $4, due_at = $5 WHERE id = $1`,
      [id, body.title ?? t.title, body.description !== undefined ? body.description || null : t.description, starts, due]
    );
    return { id };
  });

  app.delete('/api/tasks/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const t = await loadTask(user, id);
    if (t.created_by !== user.id) throw new HttpError(403, "Vazifani faqat uni bergan kishi o'chiradi.");
    const keys = await transaction(async (db) => {
      const files = await query<{ file_id: number }>('SELECT file_id FROM work_task_files WHERE task_id = $1', [id], db);
      await query('DELETE FROM work_tasks WHERE id = $1', [id], db);
      const out: (string | null)[] = [];
      for (const f of files) out.push(await deleteFileRow(f.file_id, db));
      return out;
    });
    for (const k of keys) await removeFromDisk(k);
    await audit(req, 'delete', 'work_task', id);
    return { id, deleted: true };
  });

  // ----- stages -----

  app.post('/api/tasks/:id/steps', async (req, reply) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const body = z.object({ text: stepText, parentId: z.number().int().positive().optional().nullable() }).parse(req.body);
    const row = await transaction(async (db) => {
      await doerTask(user, id, db);
      const n = await queryOne<{ n: number }>('SELECT count(*)::int AS n FROM work_task_steps WHERE task_id = $1', [id], db);
      if ((n?.n ?? 0) >= MAX_STEPS) throw new HttpError(400, `Ko'pi bilan ${MAX_STEPS} ta bosqich.`);
      if (body.parentId) {
        const p = await queryOne<{ done_at: string | null; depth: number }>(
          `WITH RECURSIVE up AS (SELECT id, parent_id, 0 AS d FROM work_task_steps WHERE id = $1 AND task_id = $2
                                 UNION ALL SELECT s.id, s.parent_id, up.d + 1 FROM work_task_steps s JOIN up ON s.id = up.parent_id)
           SELECT (SELECT done_at FROM work_task_steps WHERE id = $1) AS done_at, max(d) AS depth FROM up`,
          [body.parentId, id],
          db
        );
        if (!p || p.depth === null) throw notFound('Bosqich');
        if (p.done_at) throw new HttpError(409, "Belgilangan bosqichga ichki bosqich qo'shib bo'lmaydi.");
        if (p.depth + 1 >= MAX_DEPTH) throw new HttpError(400, `Ko'pi bilan ${MAX_DEPTH} daraja ichma-ich.`);
      }
      const pos = await queryOne<{ next: number }>(
        'SELECT COALESCE(max(position) + 1, 0)::int AS next FROM work_task_steps WHERE task_id = $1 AND parent_id IS NOT DISTINCT FROM $2',
        [id, body.parentId ?? null],
        db
      );
      return queryOne<{ id: number }>(
        'INSERT INTO work_task_steps (task_id, parent_id, text, position) VALUES ($1, $2, $3, $4) RETURNING id',
        [id, body.parentId ?? null, body.text, pos?.next ?? 0],
        db
      );
    });
    return reply.code(201).send({ id: row!.id });
  });

  async function loadStep(user: SessionUser, stepId: number, db?: Db) {
    const s = await queryOne<{ id: number; task_id: number; done_at: string | null }>(
      'SELECT id, task_id, done_at FROM work_task_steps WHERE id = $1',
      [stepId],
      db
    );
    if (!s) throw notFound('Bosqich');
    await doerTask(user, s.task_id, db);
    return s;
  }

  app.put('/api/tasks/steps/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { text } = z.object({ text: stepText }).parse(req.body);
    const s = await loadStep(user, id);
    if (s.done_at) throw new HttpError(409, "Belgilangan bosqichni o'zgartirib bo'lmaydi.");
    await query('UPDATE work_task_steps SET text = $2 WHERE id = $1', [id, text]);
    return { id };
  });

  app.delete('/api/tasks/steps/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    await loadStep(user, id);
    const ticked = await queryOne(
      `WITH RECURSIVE down AS (SELECT id, done_at FROM work_task_steps WHERE id = $1
                               UNION ALL SELECT s.id, s.done_at FROM work_task_steps s JOIN down ON s.parent_id = down.id)
       SELECT 1 FROM down WHERE done_at IS NOT NULL LIMIT 1`,
      [id]
    );
    if (ticked) throw new HttpError(409, "Belgilangan bosqichni o'chirib bo'lmaydi.");
    await query('DELETE FROM work_task_steps WHERE id = $1', [id]);
    return { id, deleted: true };
  });

  /** Ticks a stage. Final: its time stays. Inner stages must be ticked first. */
  app.post('/api/tasks/steps/:id/done', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { note } = noteBody.parse(req.body ?? {});
    const s = await loadStep(user, id);
    if (s.done_at) throw new HttpError(409, 'Bosqich allaqachon belgilangan.');
    const open = await queryOne('SELECT 1 FROM work_task_steps WHERE parent_id = $1 AND done_at IS NULL LIMIT 1', [id]);
    if (open) throw new HttpError(409, 'Avval ichki bosqichlarni belgilang.');
    await query('UPDATE work_task_steps SET done_at = now(), note = COALESCE($2, note) WHERE id = $1 AND done_at IS NULL', [id, note || null]);
    await query(`UPDATE work_tasks SET stage = 'doing' WHERE id = $1`, [s.task_id]);
    return { id, done: true };
  });

  app.put('/api/tasks/steps/:id/note', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { note } = noteBody.parse(req.body ?? {});
    await loadStep(user, id);
    await query('UPDATE work_task_steps SET note = $2 WHERE id = $1', [id, note || null]);
    return { id };
  });

  /** The person moves the task on the board: not started ⇄ under way («Bajarildi» is /done). */
  app.put('/api/tasks/:id/stage', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { stage } = z.object({ stage: z.enum(['todo', 'doing']) }).parse(req.body);
    const t = await doerTask(user, id);
    if (new Date(t.starts_at).getTime() > Date.now()) throw new HttpError(409, 'Vazifa hali boshlanmagan.');
    if (stage === 'todo' && (await queryOne('SELECT 1 FROM work_task_steps WHERE task_id = $1 AND done_at IS NOT NULL LIMIT 1', [id]))) {
      throw new HttpError(409, "Bosqichlari belgilangan vazifani «Boshlanmagan»ga qaytarib bo'lmaydi.");
    }
    await query('UPDATE work_tasks SET stage = $2 WHERE id = $1', [id, stage]);
    return { id, stage };
  });

  /** Ticks the task itself (all stages first). Final. Tells whoever gave it. */
  app.post('/api/tasks/:id/done', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { note } = noteBody.parse(req.body ?? {});
    const t = await doerTask(user, id);
    if (new Date(t.starts_at).getTime() > Date.now()) throw new HttpError(409, 'Vazifa hali boshlanmagan.');
    const open = await queryOne('SELECT 1 FROM work_task_steps WHERE task_id = $1 AND done_at IS NULL LIMIT 1', [id]);
    if (open) throw new HttpError(409, 'Avval barcha bosqichlarni belgilang.');
    await query('UPDATE work_tasks SET done_at = now(), note = COALESCE($2, note) WHERE id = $1 AND done_at IS NULL', [id, note || null]);
    if (t.created_by && t.created_by !== user.id) {
      const who = await queryOne<{ name: string }>(`SELECT concat_ws(' ', last_name, first_name) AS name FROM employees WHERE id = $1`, [t.assignee_id]);
      await notifyUsers([t.created_by], {
        kind: 'task',
        title: `Vazifa bajarildi: ${t.title}`.slice(0, 200),
        body: who?.name ?? null,
        link: 'tasks',
        dedupeKey: `task-done:${id}`,
      });
    }
    return { id, done: true };
  });

  app.put('/api/tasks/:id/note', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { note } = noteBody.parse(req.body ?? {});
    await doerTask(user, id);
    await query('UPDATE work_tasks SET note = $2 WHERE id = $1', [id, note || null]);
    return { id };
  });

  // ----- evidence -----

  /** Adds an evidence file to the task (or to one stage: ?stepId=). */
  app.post('/api/tasks/:id/files', async (req, reply) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { stepId } = z.object({ stepId: z.coerce.number().int().positive().optional() }).parse(req.query);
    await doerTask(user, id);
    if (stepId && !(await queryOne('SELECT 1 FROM work_task_steps WHERE id = $1 AND task_id = $2', [stepId, id]))) throw notFound('Bosqich');
    const n = await queryOne<{ n: number }>('SELECT count(*)::int AS n FROM work_task_files WHERE task_id = $1', [id]);
    if ((n?.n ?? 0) >= 50) throw new HttpError(400, "Bitta vazifaga ko'pi bilan 50 ta fayl.");
    const part = await readEvidence(req);
    const fileId = await withUpload(
      part,
      user.id,
      EVIDENCE_TYPES,
      async (stored, db) => {
        await query('INSERT INTO work_task_files (file_id, task_id, step_id) VALUES ($1, $2, $3)', [stored.id, id, stepId ?? null], db);
        return { result: stored.id, obsolete: null };
      },
      EVIDENCE_MAX_BYTES
    );
    return reply.code(201).send({ id: fileId, url: fileUrl(fileId) });
  });

  app.delete('/api/tasks/files/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const f = await queryOne<{ task_id: number }>('SELECT task_id FROM work_task_files WHERE file_id = $1', [id]);
    if (!f) throw notFound('Fayl');
    await doerTask(user, f.task_id);
    const key = await transaction((db) => deleteFileRow(id, db));
    await removeFromDisk(key);
    return { id, deleted: true };
  });

  app.get('/api/tasks/files/:id', async (req, reply) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const f = await queryOne<{ task_id: number }>('SELECT task_id FROM work_task_files WHERE file_id = $1', [id]);
    if (!f) throw notFound('Fayl');
    await loadTask(user, f.task_id);
    const { download, thumb } = z.object({ download: z.string().optional(), thumb: z.string().optional() }).parse(req.query);
    if (thumb !== undefined) return sendThumbnail(reply, await thumbnailFor(id));
    return sendStoredFile(reply, id, download === undefined, req.headers.range);
  });
}
