/**
 * Daily task sheets (kunlik blankalar).
 *
 * An employee writes their own list of daily tasks; it stays the next day until they change
 * it. Each item may hold stages, and stages stages of their own. Each working day they tick
 * what they did: a tick is final and keeps its time, and may carry a note and evidence files
 * (both optional). Tasks given to them (work_tasks) show in the sheet from their start until
 * done. Until 16:00 the list can be changed; at 16:00 the day's sheet is frozen into
 * daily_reports and goes to HR and department heads (a portal notification, and a short
 * summary to the company Telegram group). HR, the director and the founder keep no sheet.
 * Sunday is the day off: no sheet. On Saturday the sheet is optional: only those who
 * ticked something that day send one.
 *
 * HR (anyone's) or the department head (their staff, not their own) checks each sent sheet
 * and approves it; until then the employee sees «Tasdiqlanmagan».
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { audit } from '../audit.ts';
import { isHr, requireUser, type SessionUser } from '../auth.ts';
import { query, queryOne, transaction, type Db } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { deleteFileRow, EVIDENCE_MAX_BYTES, EVIDENCE_TYPES, removeFromDisk, sendStoredFile, sendThumbnail, thumbnailFor, withUpload } from '../files.ts';
import { notifyUsers, usersWithRole } from '../notify.ts';
import { enqueue } from '../telegramGroup.ts';
import { localNow } from './attendance.ts';
import { activeTasksFor, flattenTree, type FileRef } from './tasks.ts';

/** Minutes after midnight (Tashkent) when the day's sheets go to HR. */
export const DAILY_DEADLINE = 16 * 60;
export const DAILY_DEADLINE_LABEL = '16:00';
const MAX_ITEMS = 100;
const MAX_DEPTH = 6;
const MAX_FILES_PER_DAY = 50;

/** Local date and minutes now. Tests replace it to stand before or after 16:00. */
let clock: () => { today: string; minutes: number } = localNow;
export function setDailyClock(fn: (() => { today: string; minutes: number }) | null) {
  clock = fn ?? localNow;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const idParam = z.object({ id: z.coerce.number().int().positive() });
const taskBody = z.object({
  text: z.string().trim().min(1, 'Vazifa matnini yozing.').max(300),
  parentId: z.number().int().positive().optional().nullable(),
});
const noteBody = z.object({ note: z.string().trim().max(1000).optional().nullable() });

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Sunday: no sheet. */
export const isDayOff = (day: string) => weekday(day) === 0;
/** Saturday: the sheet is kept by those who wish. */
export const isOptionalDay = (day: string) => weekday(day) === 6;

const fmt = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const percent = (done: number, total: number) => (total ? Math.round((done * 100) / total) : 0);

/** People who keep a sheet: active staff with a login who are not HR, director or founder. */
const KEEPS_SHEET = `e.status <> 'dismissed'
  AND EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id AND NOT u.is_blocked)
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id AND u.role IN ('hr_admin', 'director', 'founder'))`;

async function keepsSheet(user: SessionUser): Promise<boolean> {
  if (isHr(user) || !user.employeeId) return false;
  return Boolean(await queryOne(`SELECT 1 FROM employees e WHERE e.id = $1 AND ${KEEPS_SHEET}`, [user.employeeId]));
}

// ---------- the sheet's items ----------

/** One line of a sheet as stored in a report and shown to HR. */
export interface SheetLine {
  kind: 'daily' | 'task' | 'step';
  id: number;
  text: string;
  depth: number;
  done: boolean;
  /** When ticked: HH:MM for daily items, DD.MM HH:MM for tasks and stages. */
  at: string | null;
  note: string | null;
  files: FileRef[];
  /** Tasks only. */
  dueAt?: string;
  status?: string;
  createdBy?: string | null;
}

export interface DailyItem {
  id: number;
  parentId: number | null;
  depth: number;
  text: string;
  done: boolean;
  checkedAt: string | null;
  note: string | null;
  files: FileRef[];
}

/** The person's own daily items for a day, in order, with ticks, notes and evidence. */
async function dailyItems(employeeId: number, day: string): Promise<DailyItem[]> {
  const rows = await query<{ id: number; parentId: number | null; position: number; text: string; checkedAt: string | null; checked: boolean; note: string | null }>(
    `SELECT t.id, t.parent_id AS "parentId", t.position, t.text, c.task_id IS NOT NULL AS checked,
            to_char(c.checked_at, 'HH24:MI') AS "checkedAt", c.note
       FROM daily_tasks t LEFT JOIN daily_task_checks c ON c.task_id = t.id AND c.day = $2
      WHERE t.employee_id = $1`,
    [employeeId, day]
  );
  const files = await query<{ task_id: number; id: number; name: string; mime: string; size: number }>(
    `SELECT df.task_id, f.id, f.original_name AS name, f.mime_type AS mime, f.size_bytes AS size
       FROM daily_check_files df JOIN files f ON f.id = df.file_id JOIN daily_tasks t ON t.id = df.task_id
      WHERE t.employee_id = $1 AND df.day = $2 ORDER BY f.id`,
    [employeeId, day]
  );
  return flattenTree(rows).map((r) => ({
    id: r.id,
    parentId: r.parentId,
    depth: r.depth,
    text: r.text,
    done: r.checked,
    checkedAt: r.checkedAt,
    note: r.note,
    files: files.filter((f) => f.task_id === r.id).map(({ task_id: _t, ...f }) => f),
  }));
}

/** The whole sheet of a day as report lines: own items, then the tasks given, with stages. */
export async function sheetLines(employeeId: number, day: string): Promise<{ lines: SheetLine[]; done: number; total: number }> {
  const lines: SheetLine[] = (await dailyItems(employeeId, day)).map((d) => ({
    kind: 'daily',
    id: d.id,
    text: d.text,
    depth: d.depth,
    done: d.done,
    at: d.checkedAt,
    note: d.note,
    files: d.files,
  }));
  for (const t of await activeTasksFor(employeeId, day)) {
    lines.push({
      kind: 'task',
      id: t.id,
      text: t.title,
      depth: 0,
      done: t.doneAt !== null,
      at: t.doneAt ? stamp(t.doneAt) : null,
      note: t.note,
      files: t.files,
      dueAt: new Date(t.dueAt).toISOString(),
      status: t.status,
      createdBy: t.createdBy,
    });
    for (const s of t.steps) {
      lines.push({ kind: 'step', id: s.id, text: s.text, depth: s.depth + 1, done: s.done, at: s.doneAt, note: s.note, files: s.files });
    }
  }
  return { lines, done: lines.filter((l) => l.done).length, total: lines.length };
}

/** DD.MM HH:MM in Tashkent time. */
function stamp(at: string | Date): string {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------- state ----------

interface SheetState {
  day: string;
  deadline: string;
  /** The day off (Sunday): no sheet. */
  weekend: boolean;
  /** Saturday: keeping the sheet is up to the person. */
  optional: boolean;
  /** True once 16:00 has passed or the sheet was sent: own items cannot change until tomorrow. */
  locked: boolean;
  sent: boolean;
  /** Seconds until 16:00 today (0 once passed). */
  secondsLeft: number;
}

async function sheetState(employeeId: number): Promise<SheetState> {
  const { today, minutes } = clock();
  const now = new Date();
  const sent = Boolean(await queryOne('SELECT 1 FROM daily_reports WHERE employee_id = $1 AND day = $2', [employeeId, today]));
  const weekend = isDayOff(today);
  const secondsLeft = Math.max(0, (DAILY_DEADLINE - minutes) * 60 - now.getSeconds());
  return { day: today, deadline: DAILY_DEADLINE_LABEL, weekend, optional: isOptionalDay(today), locked: weekend || sent || minutes >= DAILY_DEADLINE, sent, secondsLeft };
}

async function mySheet(user: SessionUser) {
  if (!(await keepsSheet(user))) return { eligible: false as const };
  const employeeId = user.employeeId!;
  const state = await sheetState(employeeId);
  const workTasks = await activeTasksFor(employeeId, state.day);
  let tasks: DailyItem[];
  let approval = { approved: false, approvedAt: null as string | null, approvedBy: null as string | null };
  if (state.sent) {
    const r = await queryOne<{ items: SheetLine[]; approved_at: string | null; approver: string | null }>(
      `SELECT r.items, to_char(r.approved_at, 'DD.MM HH24:MI') AS approved_at, u.username AS approver
         FROM daily_reports r LEFT JOIN users u ON u.id = r.approved_by
        WHERE r.employee_id = $1 AND r.day = $2`,
      [employeeId, state.day]
    );
    // What was sent, as it was: own items only (tasks stay live below).
    const sent = (r?.items ?? []).filter((l) => (l.kind ?? 'daily') === 'daily');
    const ids: number[] = [];
    tasks = sent.map((l, i) => {
      const depth = l.depth ?? 0;
      ids[depth] = l.id ?? -(i + 1);
      return {
        id: l.id ?? -(i + 1),
        parentId: depth > 0 ? ids[depth - 1] : null,
        depth,
        text: l.text,
        done: l.done,
        checkedAt: l.at ?? null,
        note: l.note ?? null,
        files: l.files ?? [],
      };
    });
    approval = { approved: Boolean(r?.approved_at), approvedAt: r?.approved_at ?? null, approvedBy: r?.approver ?? null };
  } else {
    tasks = await dailyItems(employeeId, state.day);
  }
  const taskLines = workTasks.reduce((n, t) => n + 1 + t.steps.length, 0);
  const taskDone = workTasks.reduce((n, t) => n + (t.doneAt ? 1 : 0) + t.steps.filter((s) => s.done).length, 0);
  const done = tasks.filter((t) => t.done).length + taskDone;
  const total = tasks.length + taskLines;
  return { eligible: true as const, ...state, ...approval, tasks, workTasks, done, total, percent: percent(done, total) };
}

/** Throws unless the caller keeps a sheet and today's sheet can still change. */
async function editable(user: SessionUser): Promise<number> {
  if (!(await keepsSheet(user))) throw new HttpError(403, "Kunlik blanka faqat xodimlar uchun.");
  const state = await sheetState(user.employeeId!);
  if (state.weekend) throw new HttpError(409, 'Dam olish kuni blanka yuritilmaydi.');
  if (state.locked) throw new HttpError(409, `Soat ${DAILY_DEADLINE_LABEL} dan keyin blankani o'zgartirib bo'lmaydi.`);
  return user.employeeId!;
}

async function ownItem(employeeId: number, id: number, db?: Db) {
  const t = await queryOne<{ id: number; checked: boolean }>(
    `SELECT t.id, EXISTS (SELECT 1 FROM daily_task_checks c WHERE c.task_id = t.id AND c.day = $3) AS checked
       FROM daily_tasks t WHERE t.id = $1 AND t.employee_id = $2`,
    [id, employeeId, clock().today],
    db
  );
  if (!t) throw notFound('Vazifa');
  return t;
}

/** A ticked item (today) and anything under it is part of the day's record: it stays. */
async function tickedBelow(id: number, day: string): Promise<boolean> {
  return Boolean(
    await queryOne(
      `WITH RECURSIVE down AS (SELECT id FROM daily_tasks WHERE id = $1
                               UNION ALL SELECT t.id FROM daily_tasks t JOIN down ON t.parent_id = down.id)
       SELECT 1 FROM down JOIN daily_task_checks c ON c.task_id = down.id AND c.day = $2 LIMIT 1`,
      [id, day]
    )
  );
}

/** Ticked something on day $1: a daily item, a task's stage or a task. */
const ACTIVE_ON = `(EXISTS (SELECT 1 FROM daily_task_checks c JOIN daily_tasks t ON t.id = c.task_id WHERE t.employee_id = e.id AND c.day = $1::date)
  OR EXISTS (SELECT 1 FROM work_task_steps s JOIN work_tasks w ON w.id = s.task_id WHERE w.assignee_id = e.id AND s.done_at::date = $1::date)
  OR EXISTS (SELECT 1 FROM work_tasks w WHERE w.assignee_id = e.id AND w.done_at::date = $1::date))`;

/**
 * Freezes the day's sheet of everyone who keeps one (on Saturday: of those who ticked
 * something). Safe to run again: a sheet already
 * frozen stays as it was. Returns how many were frozen now.
 */
export async function freezeSheets(day: string): Promise<number> {
  const people = await query<{ id: number }>(
    `SELECT e.id FROM employees e WHERE ${KEEPS_SHEET} AND NOT EXISTS (SELECT 1 FROM daily_reports r WHERE r.employee_id = e.id AND r.day = $1)
       ${isOptionalDay(day) ? `AND ${ACTIVE_ON}` : ''}`,
    [day]
  );
  let frozen = 0;
  for (const p of people) {
    const s = await sheetLines(p.id, day);
    const row = await queryOne(
      `INSERT INTO daily_reports (employee_id, day, items, done_count, total) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (employee_id, day) DO NOTHING RETURNING id`,
      [p.id, day, JSON.stringify(s.lines), s.done, s.total]
    );
    if (row) frozen++;
  }
  return frozen;
}

async function daySummary(day: string) {
  const s = await queryOne<{ people: number; filled: number; avg: number | null }>(
    `SELECT count(*)::int AS people, count(*) FILTER (WHERE done_count > 0)::int AS filled,
            round(avg(CASE WHEN total > 0 THEN done_count * 100.0 / total END))::int AS avg
       FROM daily_reports WHERE day = $1`,
    [day]
  );
  return { people: s?.people ?? 0, filled: s?.filled ?? 0, avgPercent: s?.avg ?? 0 };
}

/** Called every minute: at 16:00 on working days, freeze the sheets and tell HR. */
export async function tickDaily(now = clock()): Promise<void> {
  const { today, minutes } = now;
  if (isDayOff(today) || minutes < DAILY_DEADLINE) return;
  const frozen = await freezeSheets(today);
  if (!frozen) return;
  const s = await daySummary(today);
  await notifyUsers(await usersWithRole(['hr_admin', 'dept_head']), {
    kind: 'daily',
    title: `Kunlik blankalar keldi (${fmt(today)})`,
    body: `${s.filled} / ${s.people} xodim vazifalarini belgiladi, o'rtacha bajarilish ${s.avgPercent}%.`,
    link: 'daily_reports',
    dedupeKey: `daily:${today}`,
  });
  await enqueue(
    `daily:${today}`,
    'davomat',
    `📋 <b>Kunlik blankalar — ${fmt(today)}</b>\n\n` +
      `Belgilagan xodimlar: <b>${s.filled} / ${s.people}</b>\n` +
      `O'rtacha bajarilish: <b>${s.avgPercent}%</b>\n` +
      `Blanka belgilamaganlar: <b>${s.people - s.filled}</b>`
  );
}

async function readEvidence(req: FastifyRequest) {
  if (!req.isMultipart()) throw new HttpError(400, 'Fayl multipart/form-data sifatida yuborilishi kerak.');
  const part = await req.file({ limits: { fileSize: EVIDENCE_MAX_BYTES } });
  if (!part) throw new HttpError(400, 'Fayl tanlanmagan.');
  return part;
}

export async function dailyRoutes(app: FastifyInstance) {
  app.get('/api/daily/me', async (req) => mySheet(requireUser(req)));

  /** A new item, or a stage inside one (parentId). */
  app.post('/api/daily/tasks', async (req, reply) => {
    const employeeId = await editable(requireUser(req));
    const { text, parentId } = taskBody.parse(req.body);
    const row = await transaction(async (db) => {
      const n = await queryOne<{ n: number }>('SELECT count(*)::int AS n FROM daily_tasks WHERE employee_id = $1', [employeeId], db);
      if ((n?.n ?? 0) >= MAX_ITEMS) throw new HttpError(400, `Ko'pi bilan ${MAX_ITEMS} ta vazifa va bosqich yozish mumkin.`);
      if (parentId) {
        const p = await ownItem(employeeId, parentId, db);
        if (p.checked) throw new HttpError(409, "Belgilangan vazifaga ichki bosqich qo'shib bo'lmaydi.");
        const depth = await queryOne<{ d: number }>(
          `WITH RECURSIVE up AS (SELECT id, parent_id, 0 AS d FROM daily_tasks WHERE id = $1
                                 UNION ALL SELECT t.id, t.parent_id, up.d + 1 FROM daily_tasks t JOIN up ON t.id = up.parent_id)
           SELECT max(d)::int AS d FROM up`,
          [parentId],
          db
        );
        if ((depth?.d ?? 0) + 1 >= MAX_DEPTH) throw new HttpError(400, `Ko'pi bilan ${MAX_DEPTH} daraja ichma-ich.`);
      }
      const pos = await queryOne<{ next: number }>(
        'SELECT COALESCE(max(position) + 1, 0)::int AS next FROM daily_tasks WHERE employee_id = $1 AND parent_id IS NOT DISTINCT FROM $2',
        [employeeId, parentId ?? null],
        db
      );
      return queryOne<{ id: number }>(
        'INSERT INTO daily_tasks (employee_id, parent_id, text, position) VALUES ($1, $2, $3, $4) RETURNING id',
        [employeeId, parentId ?? null, text, pos?.next ?? 0],
        db
      );
    });
    return reply.code(201).send({ id: row!.id });
  });

  app.put('/api/daily/tasks/:id', async (req) => {
    const employeeId = await editable(requireUser(req));
    const { id } = idParam.parse(req.params);
    const { text } = taskBody.pick({ text: true }).parse(req.body);
    const t = await ownItem(employeeId, id);
    if (t.checked) throw new HttpError(409, "Bugun belgilangan vazifa matnini o'zgartirib bo'lmaydi.");
    await query('UPDATE daily_tasks SET text = $2 WHERE id = $1', [id, text]);
    return { id };
  });

  app.delete('/api/daily/tasks/:id', async (req) => {
    const employeeId = await editable(requireUser(req));
    const { id } = idParam.parse(req.params);
    await ownItem(employeeId, id);
    if (await tickedBelow(id, clock().today)) throw new HttpError(409, "Bugun belgilangan vazifani o'chirib bo'lmaydi. Ertaga o'chirishingiz mumkin.");
    await query('DELETE FROM daily_tasks WHERE id = $1', [id]);
    return { id, deleted: true };
  });

  /** Ticks an item. Final: it cannot be unticked and its time stays. Stages inside go first. */
  app.put('/api/daily/tasks/:id/check', async (req) => {
    const employeeId = await editable(requireUser(req));
    const { id } = idParam.parse(req.params);
    const { done, note } = z.object({ done: z.boolean(), note: z.string().trim().max(1000).optional().nullable() }).parse(req.body);
    const t = await ownItem(employeeId, id);
    if (!done) throw new HttpError(409, "Belgini olib tashlab bo'lmaydi.");
    if (t.checked) return { id, done: true };
    const { today } = clock();
    const open = await queryOne(
      `SELECT 1 FROM daily_tasks t WHERE t.parent_id = $1
          AND NOT EXISTS (SELECT 1 FROM daily_task_checks c WHERE c.task_id = t.id AND c.day = $2) LIMIT 1`,
      [id, today]
    );
    if (open) throw new HttpError(409, 'Avval ichki bosqichlarni belgilang.');
    await query('INSERT INTO daily_task_checks (task_id, day, note) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, today, note || null]);
    return { id, done: true };
  });

  /** A note on a ticked item (optional). */
  app.put('/api/daily/tasks/:id/note', async (req) => {
    const employeeId = await editable(requireUser(req));
    const { id } = idParam.parse(req.params);
    const { note } = noteBody.parse(req.body ?? {});
    const t = await ownItem(employeeId, id);
    if (!t.checked) throw new HttpError(409, 'Avval vazifani belgilang.');
    await query('UPDATE daily_task_checks SET note = $3 WHERE task_id = $1 AND day = $2', [id, clock().today, note || null]);
    return { id };
  });

  /** An evidence file on a ticked item (optional): photo, video or document. */
  app.post('/api/daily/tasks/:id/files', async (req, reply) => {
    const user = requireUser(req);
    const employeeId = await editable(user);
    const { id } = idParam.parse(req.params);
    const t = await ownItem(employeeId, id);
    if (!t.checked) throw new HttpError(409, 'Avval vazifani belgilang.');
    const { today } = clock();
    const n = await queryOne<{ n: number }>(
      'SELECT count(*)::int AS n FROM daily_check_files df JOIN daily_tasks t ON t.id = df.task_id WHERE t.employee_id = $1 AND df.day = $2',
      [employeeId, today]
    );
    if ((n?.n ?? 0) >= MAX_FILES_PER_DAY) throw new HttpError(400, `Bir kunda ko'pi bilan ${MAX_FILES_PER_DAY} ta fayl.`);
    const part = await readEvidence(req);
    const fileId = await withUpload(
      part,
      user.id,
      EVIDENCE_TYPES,
      async (stored, db) => {
        await query('INSERT INTO daily_check_files (file_id, task_id, day) VALUES ($1, $2, $3)', [stored.id, id, today], db);
        return { result: stored.id, obsolete: null };
      },
      EVIDENCE_MAX_BYTES
    );
    return reply.code(201).send({ id: fileId });
  });

  app.delete('/api/daily/files/:id', async (req) => {
    const employeeId = await editable(requireUser(req));
    const { id } = idParam.parse(req.params);
    const f = await queryOne(
      `SELECT 1 FROM daily_check_files df JOIN daily_tasks t ON t.id = df.task_id
        WHERE df.file_id = $1 AND t.employee_id = $2 AND df.day = $3`,
      [id, employeeId, clock().today]
    );
    if (!f) throw notFound('Fayl');
    const key = await transaction((db) => deleteFileRow(id, db));
    await removeFromDisk(key);
    return { id, deleted: true };
  });

  /** The owner, HR and the department head (their staff) open evidence. */
  app.get('/api/daily/files/:id', async (req, reply) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const f = await queryOne<{ employee_id: number }>(
      'SELECT t.employee_id FROM daily_check_files df JOIN daily_tasks t ON t.id = df.task_id WHERE df.file_id = $1',
      [id]
    );
    if (!f) throw notFound('Fayl');
    if (f.employee_id !== user.employeeId) {
      if (!isHr(user) && user.role !== 'dept_head') throw notFound('Fayl');
      const scope = reviewScope(user, 2);
      if (!(await queryOne(`SELECT 1 FROM employees e WHERE e.id = $1 AND ${scope.sql}`, [f.employee_id, ...scope.params]))) throw notFound('Fayl');
    }
    const { download, thumb } = z.object({ download: z.string().optional(), thumb: z.string().optional() }).parse(req.query);
    if (thumb !== undefined) return sendThumbnail(reply, await thumbnailFor(id));
    return sendStoredFile(reply, id, download === undefined, req.headers.range);
  });

  /**
   * The sheets of one day, for HR (everyone) and department heads (their staff, not their
   * own). Before 16:00 today it shows how far people have got (not yet sent); after that,
   * the frozen reports, each approved or waiting.
   */
  app.get('/api/daily/reports', async (req) => {
    const user = reviewer(requireUser(req));
    const { today } = clock();
    const { day = today } = z.object({ day: isoDate.optional() }).parse(req.query);
    const scope = reviewScope(user, 2);
    const sent = Boolean(await queryOne('SELECT 1 FROM daily_reports WHERE day = $1 LIMIT 1', [day]));
    const live = !sent && day === today && !isDayOff(day);
    const person = `e.id AS "employeeId", concat_ws(' ', e.last_name, e.first_name) AS "fullName", d.name AS "departmentName",
                    p.title AS "positionTitle", e.photo_file_id IS NOT NULL AS photo, e.updated_at::text AS "updatedAt"`;
    const joins = 'LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN positions p ON p.id = e.position_id';
    let rows: ReportRow[] = [];
    if (sent) {
      rows = await query<ReportRow>(
        `SELECT ${person}, r.id AS "reportId", r.items, r.done_count AS done, r.total,
                to_char(r.approved_at, 'DD.MM HH24:MI') AS "approvedAt", u.username AS "approvedBy"
           FROM daily_reports r JOIN employees e ON e.id = r.employee_id ${joins}
           LEFT JOIN users u ON u.id = r.approved_by
          WHERE r.day = $1 AND ${scope.sql}`,
        [day, ...scope.params]
      );
    } else if (live) {
      const own = reviewScope(user, 1);
      const people = await query<Omit<ReportRow, 'items' | 'done' | 'total'>>(
        `SELECT ${person}, NULL::int AS "reportId", NULL::text AS "approvedAt", NULL::text AS "approvedBy"
           FROM employees e ${joins} WHERE ${KEEPS_SHEET} AND ${own.sql}`,
        own.params
      );
      for (const p of people) {
        const s = await sheetLines(p.employeeId, day);
        rows.push({ ...p, items: s.lines, done: s.done, total: s.total });
      }
    }
    const out = rows
      .map((r) => ({
        reportId: r.reportId,
        employeeId: r.employeeId,
        fullName: r.fullName,
        departmentName: r.departmentName,
        positionTitle: r.positionTitle,
        photoUrl: r.photo ? `/api/employees/${r.employeeId}/photo?v=${encodeURIComponent(r.updatedAt)}` : null,
        items: (r.items as Partial<SheetLine>[]).map((l) => ({ ...l, kind: l.kind ?? 'daily', depth: l.depth ?? 0, note: l.note ?? null, files: l.files ?? [] })),
        done: r.done,
        total: r.total,
        percent: percent(r.done, r.total),
        approvedAt: r.approvedAt,
        approvedBy: r.approvedBy,
      }))
      .sort((a, b) => b.percent - a.percent || b.done - a.done || a.fullName.localeCompare(b.fullName));
    const filled = out.filter((r) => r.done > 0);
    const withTasks = out.filter((r) => r.total > 0);
    return {
      day,
      today,
      deadline: DAILY_DEADLINE_LABEL,
      sent,
      live,
      weekend: isDayOff(day),
      optional: isOptionalDay(day),
      people: out.length,
      filled: filled.length,
      approved: out.filter((r) => r.approvedAt).length,
      avgPercent: withTasks.length ? Math.round(withTasks.reduce((s, r) => s + r.percent, 0) / withTasks.length) : 0,
      rows: out,
    };
  });

  /** HR or the department head approves one sent sheet. */
  app.post('/api/daily/reports/:id/approve', async (req) => {
    const user = reviewer(requireUser(req));
    const { id } = idParam.parse(req.params);
    const scope = reviewScope(user, 2);
    const row = await queryOne<{ id: number; approved_at: string | null }>(
      `SELECT r.id, r.approved_at FROM daily_reports r JOIN employees e ON e.id = r.employee_id WHERE r.id = $1 AND ${scope.sql}`,
      [id, ...scope.params]
    );
    if (!row) throw notFound('Blanka');
    if (!row.approved_at) {
      await query('UPDATE daily_reports SET approved_at = now(), approved_by = $2 WHERE id = $1 AND approved_at IS NULL', [id, user.id]);
      await audit(req, 'approve', 'daily_report', id);
    }
    const r = await queryOne<{ approvedAt: string; approvedBy: string | null }>(
      `SELECT to_char(r.approved_at, 'DD.MM HH24:MI') AS "approvedAt", u.username AS "approvedBy"
         FROM daily_reports r LEFT JOIN users u ON u.id = r.approved_by WHERE r.id = $1`,
      [id]
    );
    return { id, ...r };
  });
}

interface ReportRow {
  reportId: number | null;
  employeeId: number;
  fullName: string;
  departmentName: string | null;
  positionTitle: string | null;
  photo: boolean;
  updatedAt: string;
  items: SheetLine[];
  done: number;
  total: number;
  approvedAt: string | null;
  approvedBy: string | null;
}

/** Who checks sheets: HR (and the director, the founder) and department heads. */
function reviewer(user: SessionUser): SessionUser {
  if (!isHr(user) && user.role !== 'dept_head') throw new HttpError(403, "Blankalarni HR va bo'lim boshliqlari ko'radi.");
  return user;
}

/** HR sees everyone; a department head their staff, but not their own sheet (HR approves it). */
function reviewScope(user: SessionUser, startIndex: number): { sql: string; params: unknown[] } {
  if (isHr(user)) return { sql: 'TRUE', params: [] };
  const s = employeeScope(user, startIndex);
  return { sql: `(${s.sql} AND e.id <> $${startIndex + s.params.length})`, params: [...s.params, user.employeeId ?? -1] };
}
