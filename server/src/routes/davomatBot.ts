/**
 * For the Face ID system's Telegram bot ("🗂 Davomatni boshqarish"): HR's attendance actions
 * (a hand-entered arrival time, "Sababli kelmadi", leave) done from Telegram. The bot runs
 * on the same server and calls these through a port published on the server's loopback
 * only; a shared token (DAVOMAT_BOT_TOKEN) is required, and requests that came through the
 * public proxy are refused. Who may do what (branches, roles) the bot checks itself.
 * People are named by their Face ID number (employees.device_person_id).
 */
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { addManualCheckin, deleteManualCheckins, deleteNote, pushNotesLater, saveNotes, type Actor } from '../attendanceActions.ts';
import { config } from '../config.ts';
import { addAlias, faceBranches, homeBranch, listAliases, removeAlias } from '../davomatAliases.ts';
import { pushNote } from '../davomatNotes.ts';
import { deviceNo } from './faceAliases.ts';
import { query, queryOne } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { localNow } from './attendance.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Vaqt HH:MM formatida');
const actorName = z.string().trim().min(1).max(100);

function checkBot(req: FastifyRequest) {
  const want = config.davomatBotToken;
  if (!want) throw new HttpError(404, 'Topilmadi.');
  if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) throw new HttpError(404, 'Topilmadi.');
  const got = String(req.headers['x-bot-token'] ?? '');
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(401, "Bot kaliti noto'g'ri.");
}

const actor = (name: string): Actor => ({ userId: null, name: `Davomat bot: ${name}` });

async function employeeOf(empNo: string) {
  const e = await queryOne<{ id: number; name: string; status: string }>(
    `SELECT id, concat_ws(' ', last_name, first_name) AS name, status::text FROM employees WHERE device_person_id = $1`,
    [empNo]
  );
  if (!e) throw new HttpError(404, "Bu Face ID raqami HR portalidagi xodimga bog'lanmagan.");
  if (e.status === 'dismissed') throw new HttpError(400, "Ishdan bo'shagan xodim.");
  return e;
}

async function dayView(employeeId: number, date: string) {
  const ev = await queryOne<{ first_scan: string | null; last_scan: string | null }>(
    `SELECT to_char(min(event_at), 'HH24:MI') AS first_scan, to_char(max(event_at), 'HH24:MI') AS last_scan
       FROM attendance_events WHERE employee_id = $1 AND source <> 'manual' AND event_at >= $2::date AND event_at < $2::date + 1`,
    [employeeId, date]
  );
  const manual = await query<{ id: number; time: string; note: string | null; by: string | null }>(
    `SELECT ev.id, to_char(ev.event_at, 'HH24:MI') AS time, ev.note, COALESCE(u.username, ev.actor_name) AS by
       FROM attendance_events ev LEFT JOIN users u ON u.id = ev.created_by
      WHERE ev.employee_id = $1 AND ev.source = 'manual' AND ev.event_at >= $2::date AND ev.event_at < $2::date + 1
      ORDER BY ev.event_at`,
    [employeeId, date]
  );
  const note = await queryOne<{ kind: string; note: string; by: string | null; leaveRequest: boolean }>(
    `SELECT n.kind, n.note, COALESCE(u.username, n.actor_name) AS by, n.leave_request_id IS NOT NULL AS "leaveRequest"
       FROM attendance_notes n LEFT JOIN users u ON u.id = n.created_by WHERE n.employee_id = $1 AND n.day = $2`,
    [employeeId, date]
  );
  return { date, firstScan: ev?.first_scan ?? null, lastScan: ev?.last_scan ?? null, manual, note };
}

export async function davomatBotRoutes(app: FastifyInstance) {
  /** What the portal knows about this person's day. */
  app.get('/api/davomat-bot/day', async (req) => {
    checkBot(req);
    const q = z.object({ empNo: z.string().min(1).max(40), date: isoDate.default(localNow().today) }).parse(req.query);
    const e = await employeeOf(q.empNo);
    return { employee: { id: e.id, name: e.name }, ...(await dayView(e.id, q.date)) };
  });

  /** The arrival time HR enters by hand (the person could not scan). */
  app.post('/api/davomat-bot/manual', async (req, reply) => {
    checkBot(req);
    const b = z
      .object({ empNo: z.string().min(1).max(40), date: isoDate, time: hhmm, note: z.string().trim().min(3, 'Sababini yozing').max(300), actor: actorName })
      .parse(req.body);
    const e = await employeeOf(b.empNo);
    const id = await addManualCheckin({ employeeId: e.id, date: b.date, time: b.time, note: b.note }, actor(b.actor));
    await audit(b.actor, 'manual_checkin', e.id, { at: `${b.date} ${b.time}`, note: b.note });
    reply.code(201);
    return { id, ...(await dayView(e.id, b.date)) };
  });

  /** Removes the hand-entered times of that day. */
  app.delete('/api/davomat-bot/manual', async (req) => {
    checkBot(req);
    const b = z.object({ empNo: z.string().min(1).max(40), date: isoDate, actor: actorName }).parse(req.body);
    const e = await employeeOf(b.empNo);
    const rows = await deleteManualCheckins({ employeeId: e.id, date: b.date });
    if (!rows.length) throw notFound("Qo'lda kiritilgan vaqt");
    await audit(b.actor, 'delete_manual_checkin', e.id, { date: b.date });
    return dayView(e.id, b.date);
  });

  /** "Sababli kelmadi" (that day) or leave (every working day up to dateTo). */
  app.put('/api/davomat-bot/note', async (req) => {
    checkBot(req);
    const b = z
      .object({
        empNo: z.string().min(1).max(40),
        date: isoDate,
        dateTo: isoDate.nullish(),
        kind: z.enum(['excused', 'leave']),
        note: z.string().trim().max(300).default(''),
        actor: actorName,
      })
      .refine((x) => !x.dateTo || x.dateTo >= x.date, { message: "«Gacha» sanasi boshlanish sanasidan oldin bo'lmasin", path: ['dateTo'] })
      .refine((x) => !x.dateTo || (Date.parse(x.dateTo) - Date.parse(x.date)) / 86_400_000 <= 92, {
        message: "Bir yo'la ko'pi bilan 3 oy kiritiladi",
        path: ['dateTo'],
      })
      .parse(req.body);
    const e = await employeeOf(b.empNo);
    const ids = await saveNotes({ employeeId: e.id, date: b.date, dateTo: b.dateTo, kind: b.kind, note: b.note }, actor(b.actor));
    await audit(b.actor, 'attendance_note', e.id, { date: b.date, dateTo: b.dateTo ?? null, kind: b.kind, note: b.note, days: ids.length });
    await pushNote(ids[0]);
    pushNotesLater(ids.slice(1));
    return { days: ids.length, ...(await dayView(e.id, b.date)) };
  });

  /** Takes the day's mark off. */
  app.delete('/api/davomat-bot/note', async (req) => {
    checkBot(req);
    const b = z.object({ empNo: z.string().min(1).max(40), date: isoDate, actor: actorName }).parse(req.body);
    const e = await employeeOf(b.empNo);
    const row = await deleteNote({ employeeId: e.id, date: b.date });
    if (!row) throw notFound('Belgi');
    await audit(b.actor, 'delete_attendance_note', e.id, { date: b.date, kind: row.kind });
    return dayView(e.id, b.date);
  });

  // «🔀 Boshqa filialga biriktirish»: extra Face ID numbers (davomatAliases.ts). People are the
  // Face ID system's own numbers here; they need not be linked to a portal employee.
  const empNo = z.string().min(1).max(40);
  const portalId = async (n: string) =>
    (await queryOne<{ id: number }>('SELECT id FROM employees WHERE device_person_id = $1', [n]))?.id ?? null;

  app.get('/api/davomat-bot/aliases', async (req) => {
    checkBot(req);
    const q = z.object({ empNo }).parse(req.query);
    const branches = await faceBranches();
    return { homeBranch: homeBranch(branches, q.empNo), branches: branches.map((b) => b.name), aliases: await listAliases(q.empNo) };
  });

  app.post('/api/davomat-bot/alias', async (req, reply) => {
    checkBot(req);
    const b = z.object({ empNo, branch: z.string().min(1).max(100), deviceNo, merge: z.boolean().default(false), actor: actorName }).parse(req.body);
    const row = await addAlias({ empNo: b.empNo, branch: b.branch, deviceNo: b.deviceNo, merge: b.merge, actor: `Davomat bot: ${b.actor}` });
    await aliasAudit(b.actor, 'add_face_alias', b.empNo, await portalId(b.empNo), { alias: row.alias, branch: row.branch, merged: b.merge });
    return reply.code(201).send(row);
  });

  app.delete('/api/davomat-bot/alias', async (req) => {
    checkBot(req);
    const b = z.object({ empNo, alias: z.string().min(1).max(64), actor: actorName }).parse(req.body);
    await removeAlias(b.empNo, b.alias);
    await aliasAudit(b.actor, 'remove_face_alias', b.empNo, await portalId(b.empNo), { alias: b.alias });
    return { ok: true };
  });
}

async function aliasAudit(who: string, action: string, empNo: string, employeeId: number | null, details: Record<string, unknown>) {
  await query(
    `INSERT INTO audit_log (user_id, username, action, entity, entity_id, details, ip) VALUES (NULL, $1, $2, 'employee', $3, $4, NULL)`,
    [`Davomat bot: ${who}`.slice(0, 120), action, employeeId === null ? null : String(employeeId), JSON.stringify({ ...details, empNo, via: 'davomat_bot' })]
  );
}

async function audit(who: string, action: string, employeeId: number, details: Record<string, unknown>) {
  await query(
    `INSERT INTO audit_log (user_id, username, action, entity, entity_id, details, ip) VALUES (NULL, $1, $2, 'attendance', $3, $4, NULL)`,
    [`Davomat bot: ${who}`.slice(0, 120), action, String(employeeId), JSON.stringify({ ...details, via: 'davomat_bot' })]
  );
}
