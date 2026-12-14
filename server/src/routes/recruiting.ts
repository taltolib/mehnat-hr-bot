/**
 * Recruiting: everything HR does in the Telegram bot's admin panel, from the portal.
 * Data lives in the bot's database (see hrbot.ts); messages go to candidates through
 * the same bot, with the same texts. HR edits, the director only looks.
 */
import { createReadStream } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../audit.ts';
import { requireRole, type SessionUser } from '../auth.ts';
import { query, queryOne, transaction } from '../db.ts';
import { splitName } from '../davomatEmployees.ts';
import { HttpError, notFound } from '../errors.ts';
import {
  botFile,
  botNow,
  hrbotConfigured,
  inviteWrap,
  locationInvite,
  messageWrap,
  readBot,
  sendLocation,
  sendText,
  templates,
  writeBot,
  escapeHtml,
  type Row,
} from '../hrbot.ts';
import { renderPdf, renderXlsx, type Report } from '../report-render.ts';
import { localNow } from './attendance.ts';
import { config } from '../config.ts';

const STATUSES = ['new', 'invited', 'reserved', 'accepted', 'rejected', 'deleted'] as const;
type Status = (typeof STATUSES)[number];
const ACTIVE = ['new', 'invited', 'reserved', 'accepted', 'rejected'];
const STATUS_LABEL: Record<Status, string> = {
  new: 'Yangi',
  invited: 'Suhbatga taklif qilindi',
  reserved: 'Zaxiraga olindi',
  accepted: 'Ishga olindi',
  rejected: 'Rad etildi',
  deleted: "O'chirilgan",
};
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Vaqt SS:DD formatida');
const id = (v: unknown) => z.coerce.number().int().positive().parse(v);
const optText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

const viewer = (req: Parameters<typeof requireRole>[0]) => requireRole(req, 'hr_admin', 'director');
const editor = (req: Parameters<typeof requireRole>[0]) => requireRole(req, 'hr_admin');

const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function summary(c: Row) {
  return {
    id: Number(c.id),
    fullName: str(c.full_name) ?? '—',
    phone: str(c.phone),
    desiredPosition: str(c.desired_position),
    aiScore: num(c.ai_score),
    aiRecommendation: str(c.ai_recommendation),
    status: str(c.status) as Status,
    createdAt: str(c.created_at),
    interviews: num(c.interviews) ?? 0,
    hasPortfolio: Boolean(c.portfolio_text || c.portfolio_path),
  };
}

function interview(i: Row) {
  return {
    id: Number(i.id),
    candidateId: Number(i.candidate_id),
    candidateName: str(i.full_name),
    candidatePhone: str(i.phone),
    candidateStatus: str(i.candidate_status),
    directionId: num(i.direction_id),
    directionName: str(i.direction_name),
    headName: str(i.head_name),
    headPhone: str(i.head_phone),
    date: str(i.interview_date)!,
    time: str(i.interview_time),
    createdByName: str(i.created_by_name),
    createdAt: str(i.created_at),
  };
}

function getCandidate(cid: number): Row {
  const c = readBot((db) => db.prepare('SELECT * FROM candidates WHERE id = ?').get(cid) as Row | undefined);
  if (!c) throw notFound('Nomzod');
  return c;
}

/** The bot's status change; rejecting or deleting also ends a live chat (as the bot does). */
function setStatus(cid: number, status: Status) {
  writeBot((db) => {
    db.prepare('UPDATE candidates SET status = ? WHERE id = ?').run(status, cid);
    if (status === 'rejected' || status === 'deleted') db.prepare('UPDATE chat_sessions SET active = 0 WHERE candidate_id = ?').run(cid);
  });
}

async function logMessage(
  user: SessionUser,
  cid: number,
  kind: 'message' | 'invite' | 'accepted' | 'rejected',
  body: string,
  r: { sent: boolean; reason: string | null }
) {
  await query(
    'INSERT INTO recruiting_messages (candidate_id, kind, body, sent, error, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
    [cid, kind, body, r.sent, r.reason, user.id]
  );
}

function direction(did: number): Row {
  const d = readBot((db) => db.prepare('SELECT * FROM directions WHERE id = ? AND active = 1').get(did) as Row | undefined);
  if (!d) throw notFound("Yo'nalish");
  return d;
}

/** "15.03.1998", "1998-03-15", "15/03/1998" → "1998-03-15"; anything else → null. */
export function parseBirthDate(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  let y: number, m: number, d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(t))) [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  const iso = dt.toISOString().slice(0, 10);
  const age = new Date().getFullYear() - y;
  return age >= 14 && age <= 90 ? iso : null;
}

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export async function recruitingRoutes(app: FastifyInstance) {
  app.get('/api/recruiting/status', async (req) => {
    viewer(req);
    return { configured: hrbotConfigured(), canMessage: Boolean(config.hrbot.token) };
  });

  // ---- Candidates ----------------------------------------------------------------------

  app.get('/api/recruiting/candidates', async (req) => {
    viewer(req);
    const p = z
      .object({
        filter: z.enum(['all', 'top', ...STATUSES]).default('all'),
        q: z.string().trim().max(100).default(''),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(5).max(100).default(25),
      })
      .parse(req.query);
    const conds: string[] = [];
    const params: (string | number)[] = [];
    if (p.filter === 'all') conds.push("status != 'deleted'");
    else if (p.filter === 'top') conds.push(`status IN (${ACTIVE.map(() => '?').join(',')}) AND ai_score >= 80`), params.push(...ACTIVE);
    else conds.push('status = ?'), params.push(p.filter);
    if (p.q) {
      // As the bot's search: name, or 4+ digits of the phone number.
      const digits = p.q.replace(/\D/g, '');
      const or = ['lower(full_name) LIKE ?'];
      params.push(`%${p.q.toLowerCase()}%`);
      if (digits.length >= 4) {
        or.push("replace(replace(replace(phone,' ',''),'-',''),'+','') LIKE ?");
        params.push(`%${digits}%`);
      }
      conds.push(`(${or.join(' OR ')})`);
    }
    const where = `WHERE ${conds.join(' AND ')}`;
    const order = p.filter === 'top' ? 'ai_score DESC, created_at DESC' : 'created_at DESC';
    const r = readBot((db) => {
      const total = Number((db.prepare(`SELECT count(*) AS n FROM candidates ${where}`).get(...params) as Row).n);
      const items = db
        .prepare(
          `SELECT c.*, (SELECT count(*) FROM interviews i WHERE i.candidate_id = c.id) AS interviews
             FROM candidates c ${where} ORDER BY ${order} LIMIT ? OFFSET ?`
        )
        .all(...params, p.pageSize, (p.page - 1) * p.pageSize) as Row[];
      const count = (sql: string, ...a: string[]) => Number((db.prepare(sql).get(...a) as Row).n);
      const counts = {
        all: count("SELECT count(*) AS n FROM candidates WHERE status != 'deleted'"),
        top: count(`SELECT count(*) AS n FROM candidates WHERE status IN (${ACTIVE.map(() => '?').join(',')}) AND ai_score >= 80`, ...ACTIVE),
        ...Object.fromEntries(STATUSES.map((s) => [s, count('SELECT count(*) AS n FROM candidates WHERE status = ?', s)])),
      };
      return { total, page: p.page, pageSize: p.pageSize, counts, items: items.map(summary) };
    });
    {
      const ids = r.items.map((c) => c.id);
      const notes = ids.length
        ? await query<{ candidate_id: number; body: string }>(
            `SELECT DISTINCT ON (candidate_id) candidate_id, body FROM recruiting_notes
              WHERE candidate_id = ANY($1::int[]) ORDER BY candidate_id, created_at DESC`,
            [ids]
          )
        : [];
      const last = new Map(notes.map((n) => [n.candidate_id, n.body]));
      return { ...r, items: r.items.map((c) => ({ ...c, lastNote: last.get(c.id) ?? null })) };
    }
  });

  app.get<{ Params: { id: string } }>('/api/recruiting/candidates/:id', async (req) => {
    viewer(req);
    const cid = id(req.params.id);
    const { c, interviews, chat } = readBot((db) => ({
      c: db.prepare('SELECT * FROM candidates WHERE id = ?').get(cid) as Row | undefined,
      interviews: db
        .prepare("SELECT * FROM interviews WHERE candidate_id = ? ORDER BY interview_date DESC, COALESCE(interview_time,'') DESC, id DESC")
        .all(cid) as Row[],
      chat: db.prepare('SELECT active FROM chat_sessions WHERE candidate_id = ? AND active = 1').get(cid) as Row | undefined,
    }));
    if (!c) throw notFound('Nomzod');
    let criteria: unknown = null;
    try {
      criteria = c.ai_criteria ? JSON.parse(String(c.ai_criteria)) : null;
    } catch {
      criteria = null;
    }
    const messages = await query(
      `SELECT m.id, m.kind, m.body, m.sent, m.error, u.username AS "createdBy", m.created_at AS "createdAt"
         FROM recruiting_messages m LEFT JOIN users u ON u.id = m.created_by
        WHERE m.candidate_id = $1 ORDER BY m.created_at, m.id`,
      [cid]
    );
    const hire = await queryOne<{ employee_id: number }>('SELECT employee_id FROM recruiting_hires WHERE candidate_id = $1', [cid]);
    const notes = await query(
      `SELECT n.id, n.body, n.status, u.username AS "createdBy", n.created_at AS "createdAt"
         FROM recruiting_notes n LEFT JOIN users u ON u.id = n.created_by
        WHERE n.candidate_id = $1 ORDER BY n.created_at DESC, n.id DESC`,
      [cid]
    );
    return {
      ...summary({ ...c, interviews: interviews.length }),
      username: str(c.username),
      birthDate: str(c.birth_date),
      address: str(c.address),
      languages: str(c.languages),
      experience: str(c.experience),
      interests: str(c.interests),
      education: str(c.education),
      longTerm: str(c.long_term),
      additionalSkills: str(c.additional_skills),
      portfolioText: str(c.portfolio_text),
      aiSummary: str(c.ai_summary),
      aiCriteria: criteria,
      hasPhoto: Boolean(botFile(c.photo_path)),
      hasResume: Boolean(botFile(c.pdf_path)),
      hasPortfolioFile: Boolean(botFile(c.portfolio_path)),
      chatActive: Boolean(chat),
      interviewList: interviews.map((i) => interview({ ...i, full_name: c.full_name, phone: c.phone, candidate_status: c.status })),
      messages,
      notes,
      employeeId: hire?.employee_id ?? null,
    };
  });

  app.get<{ Params: { id: string; kind: string } }>('/api/recruiting/candidates/:id/files/:kind', async (req, reply) => {
    viewer(req);
    const cid = id(req.params.id);
    const col = ({ photo: 'photo_path', resume: 'pdf_path', portfolio: 'portfolio_path' } as const)[req.params.kind as 'photo'];
    if (!col) throw notFound('Fayl');
    const file = botFile(getCandidate(cid)[col]);
    if (!file) throw notFound('Fayl');
    const ext = path.extname(file).toLowerCase();
    const type = CONTENT_TYPES[ext] ?? 'application/octet-stream';
    const inline = type.startsWith('image/') || type === 'application/pdf';
    const name = `${req.params.kind}_${cid}${ext}`;
    return reply
      .header('Content-Type', type)
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name}"`)
      .header('Cache-Control', 'private, no-store')
      .header('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox")
      .send(createReadStream(file));
  });

  app.post<{ Params: { id: string } }>('/api/recruiting/candidates/:id/status', async (req) => {
    const user = editor(req);
    const cid = id(req.params.id);
    const { status, note } = z
      .object({ status: z.enum(['accepted', 'rejected', 'reserved', 'deleted', 'new']), note: z.string().trim().max(2000).optional() })
      .parse(req.body);
    const c = getCandidate(cid);
    if (status === 'new' && c.status !== 'deleted' && c.status !== 'reserved')
      throw new HttpError(400, "Faqat o'chirilgan yoki zaxiradagi nomzodni qaytarish mumkin.");
    setStatus(cid, status);
    let result = { sent: false, reason: null as string | null };
    // Hire and reject notify the candidate, as in the bot; the rest are internal marks.
    if (status === 'accepted' || status === 'rejected') {
      const text = templates(str(c.full_name) ?? '')[status];
      result = await sendText(Number(c.telegram_id), text);
      await logMessage(user, cid, status, text, result);
    }
    if (note) {
      await query('INSERT INTO recruiting_notes (candidate_id, body, status, created_by) VALUES ($1, $2, $3, $4)', [cid, note, status, user.id]);
    }
    await audit(req, `candidate_${status}`, 'candidate', cid, { from: c.status, sent: result.sent, note: note ?? null });
    return { status, notified: status === 'accepted' || status === 'rejected' ? result.sent : null, reason: result.reason };
  });

  app.post<{ Params: { id: string } }>('/api/recruiting/candidates/:id/invite', async (req) => {
    const user = editor(req);
    const cid = id(req.params.id);
    const b = z
      .discriminatedUnion('mode', [
        z.object({ mode: z.literal('template') }),
        z.object({ mode: z.literal('location'), locationId: z.number().int().positive() }),
        z.object({ mode: z.literal('custom'), text: z.string().trim().min(5).max(3500) }),
      ])
      .parse(req.body);
    const c = getCandidate(cid);
    if (c.status === 'deleted') throw new HttpError(400, "O'chirilgan nomzodni taklif qilib bo'lmaydi.");
    const name = str(c.full_name) ?? '';
    let loc: Row | undefined;
    let text: string;
    if (b.mode === 'template') text = templates(name).invite;
    else if (b.mode === 'custom') text = escapeHtml(b.text);
    else {
      loc = readBot((db) => db.prepare('SELECT * FROM locations WHERE id = ?').get(b.locationId) as Row | undefined);
      if (!loc) throw notFound('Lokatsiya');
      text = locationInvite(name, loc);
    }
    const body = inviteWrap(text);
    const r = await sendText(Number(c.telegram_id), body);
    if (r.sent && loc && loc.latitude !== null && loc.longitude !== null) {
      await sendLocation(Number(c.telegram_id), Number(loc.latitude), Number(loc.longitude));
    }
    // As the bot: the status changes only when the invitation reached the candidate.
    if (r.sent) setStatus(cid, 'invited');
    await logMessage(user, cid, 'invite', body, r);
    await audit(req, 'candidate_invite', 'candidate', cid, { mode: b.mode, sent: r.sent });
    return r;
  });

  app.post<{ Params: { id: string } }>('/api/recruiting/candidates/:id/messages', async (req) => {
    const user = editor(req);
    const cid = id(req.params.id);
    const { text } = z.object({ text: z.string().trim().min(1).max(3500) }).parse(req.body);
    const c = getCandidate(cid);
    if (c.status === 'rejected' || c.status === 'deleted')
      throw new HttpError(400, "Bu nomzod rad etilgan yoki o'chirilgan: xabar yuborilmaydi.");
    const body = messageWrap(text);
    const r = await sendText(Number(c.telegram_id), body);
    await logMessage(user, cid, 'message', text, r);
    await audit(req, 'candidate_message', 'candidate', cid, { sent: r.sent });
    return r;
  });

  /** HR's notes on a candidate: why rejected, what was said at the interview, and so on. */
  app.post<{ Params: { id: string } }>('/api/recruiting/candidates/:id/notes', async (req, reply) => {
    const user = editor(req);
    const cid = id(req.params.id);
    const { text } = z.object({ text: z.string().trim().min(1, 'Izoh bo\'sh').max(2000) }).parse(req.body);
    getCandidate(cid);
    const row = await queryOne<{ id: number }>(
      'INSERT INTO recruiting_notes (candidate_id, body, created_by) VALUES ($1, $2, $3) RETURNING id',
      [cid, text, user.id]
    );
    await audit(req, 'candidate_note', 'candidate', cid, { noteId: row!.id });
    reply.code(201);
    return { id: row!.id };
  });

  app.delete<{ Params: { id: string; noteId: string } }>('/api/recruiting/candidates/:id/notes/:noteId', async (req) => {
    editor(req);
    const cid = id(req.params.id);
    const nid = id(req.params.noteId);
    const r = await query('DELETE FROM recruiting_notes WHERE id = $1 AND candidate_id = $2 RETURNING id', [nid, cid]);
    if (!r.length) throw notFound('Izoh');
    await audit(req, 'delete_candidate_note', 'candidate', cid, { noteId: nid });
    return { ok: true };
  });

  /** An accepted candidate becomes a portal employee once. */
  app.post<{ Params: { id: string } }>('/api/recruiting/candidates/:id/hire', async (req, reply) => {
    const user = editor(req);
    const cid = id(req.params.id);
    const c = getCandidate(cid);
    if (c.status !== 'accepted') throw new HttpError(400, 'Avval nomzodni «Ishga olindi» qiling.');
    const { today } = localNow();
    const r = await transaction(async (db) => {
      const done = await queryOne<{ employee_id: number }>('SELECT employee_id FROM recruiting_hires WHERE candidate_id = $1 FOR UPDATE', [cid], db);
      if (done) throw new HttpError(409, 'Bu nomzod allaqachon xodim sifatida qo\'shilgan.');
      const n = splitName(str(c.full_name) ?? '');
      const birth = parseBirthDate(c.birth_date);
      const incomplete = [...(birth ? [] : ['birth_date']), 'gender', 'hire_date', ...(n.sure ? [] : ['name'])];
      const phone = str(c.phone)?.slice(0, 32) ?? null;
      const row = await queryOne<{ id: number }>(
        `INSERT INTO employees (last_name, first_name, birth_date, gender, hire_date, phone, address, incomplete_fields)
         VALUES ($1, $2, $3, NULL, $4, $5, $6, $7) RETURNING id`,
        [n.lastName, n.firstName, birth, today, phone, str(c.address)?.slice(0, 300) ?? null, incomplete],
        db
      );
      await query('INSERT INTO recruiting_hires (candidate_id, employee_id, created_by) VALUES ($1, $2, $3)', [cid, row!.id, user.id], db);
      await audit(req, 'hire_candidate', 'employee', row!.id, { candidateId: cid }, db);
      return row!.id;
    });
    reply.code(201);
    return { employeeId: r };
  });

  // ---- Interviews ----------------------------------------------------------------------

  const interviewBody = z.object({ directionId: z.number().int().positive(), date: isoDate, time: hhmm.nullish() });

  app.post<{ Params: { id: string } }>('/api/recruiting/candidates/:id/interviews', async (req, reply) => {
    const user = editor(req);
    const cid = id(req.params.id);
    const b = interviewBody.parse(req.body);
    getCandidate(cid);
    const d = direction(b.directionId);
    const iid = writeBot((db) => {
      const r = db
        .prepare(
          `INSERT INTO interviews (candidate_id, direction_id, direction_name, head_name, head_phone,
                                   interview_date, interview_time, created_by, created_by_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
        )
        .run(cid, d.id, d.name, d.head_name, d.head_phone, b.date, b.time ?? null, `${user.username} (portal)`, botNow());
      // As the bot: a new candidate called in becomes "invited"; decided ones stay.
      db.prepare("UPDATE candidates SET status = 'invited' WHERE id = ? AND status = 'new'").run(cid);
      return Number(r.lastInsertRowid);
    });
    await audit(req, 'create', 'interview', iid, { candidateId: cid, date: b.date, time: b.time });
    reply.code(201);
    return { id: iid };
  });

  app.put<{ Params: { id: string } }>('/api/recruiting/interviews/:id', async (req) => {
    editor(req);
    const iid = id(req.params.id);
    const b = interviewBody.parse(req.body);
    const d = direction(b.directionId);
    const changed = writeBot((db) =>
      db
        .prepare(
          `UPDATE interviews SET direction_id = ?, direction_name = ?, head_name = ?, head_phone = ?,
                  interview_date = ?, interview_time = ? WHERE id = ?`
        )
        .run(d.id, d.name, d.head_name, d.head_phone, b.date, b.time ?? null, iid).changes
    );
    if (!changed) throw notFound('Suhbat qaydi');
    await audit(req, 'update', 'interview', iid, b);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/recruiting/interviews/:id', async (req) => {
    editor(req);
    const iid = id(req.params.id);
    const changed = writeBot((db) => db.prepare('DELETE FROM interviews WHERE id = ?').run(iid).changes);
    if (!changed) throw notFound('Suhbat qaydi');
    await audit(req, 'delete', 'interview', iid);
    return { ok: true };
  });

  const interviewFilter = z.object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    directionId: z.coerce.number().int().positive().optional(),
  });

  function listInterviews(f: z.infer<typeof interviewFilter>, limit?: { page: number; pageSize: number }) {
    const conds: string[] = [];
    const params: (string | number)[] = [];
    if (f.directionId) conds.push('i.direction_id = ?'), params.push(f.directionId);
    if (f.from) conds.push('i.interview_date >= ?'), params.push(f.from);
    if (f.to) conds.push('i.interview_date <= ?'), params.push(f.to);
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    return readBot((db) => {
      const total = Number((db.prepare(`SELECT count(*) AS n FROM interviews i ${where}`).get(...params) as Row).n);
      const page = limit ? ' LIMIT ? OFFSET ?' : '';
      const rows = db
        .prepare(
          `SELECT i.*, c.full_name, c.phone, c.status AS candidate_status
             FROM interviews i LEFT JOIN candidates c ON c.id = i.candidate_id ${where}
            ORDER BY i.interview_date DESC, COALESCE(i.interview_time,'') DESC, i.id DESC${page}`
        )
        .all(...params, ...(limit ? [limit.pageSize, (limit.page - 1) * limit.pageSize] : [])) as Row[];
      return { total, items: rows.map(interview) };
    });
  }

  app.get('/api/recruiting/interviews', async (req) => {
    viewer(req);
    const f = interviewFilter
      .extend({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(5).max(200).default(50) })
      .parse(req.query);
    return { ...listInterviews(f, f), page: f.page, pageSize: f.pageSize };
  });

  // ---- Directions and locations ----------------------------------------------------------

  app.get('/api/recruiting/directions', async (req) => {
    viewer(req);
    return readBot((db) =>
      (
        db
          .prepare(
            `SELECT d.*, (SELECT count(*) FROM interviews i WHERE i.direction_id = d.id) AS interview_count
               FROM directions d WHERE d.active = 1 ORDER BY d.name COLLATE NOCASE`
          )
          .all() as Row[]
      ).map((d) => ({
        id: Number(d.id),
        name: str(d.name)!,
        headName: str(d.head_name),
        headPhone: str(d.head_phone),
        interviews: Number(d.interview_count),
      }))
    );
  });

  const directionBody = z.object({ name: z.string().trim().min(2).max(100), headName: optText(100), headPhone: optText(32) });
  const nameTaken = (name: string, except = 0) =>
    readBot((db) => db.prepare('SELECT 1 FROM directions WHERE active = 1 AND lower(name) = lower(?) AND id != ?').get(name, except)) !==
    undefined;

  app.post('/api/recruiting/directions', async (req, reply) => {
    editor(req);
    const b = directionBody.parse(req.body);
    if (nameTaken(b.name)) throw new HttpError(409, "Bunday yo'nalish bor.");
    const did = writeBot((db) =>
      Number(
        db
          .prepare('INSERT INTO directions (name, head_name, head_phone, active, created_at) VALUES (?, ?, ?, 1, ?)')
          .run(b.name, b.headName, b.headPhone, botNow()).lastInsertRowid
      )
    );
    await audit(req, 'create', 'direction', did, b);
    reply.code(201);
    return { id: did };
  });

  app.put<{ Params: { id: string } }>('/api/recruiting/directions/:id', async (req) => {
    editor(req);
    const did = id(req.params.id);
    const b = directionBody.parse(req.body);
    direction(did);
    if (nameTaken(b.name, did)) throw new HttpError(409, "Bunday yo'nalish bor.");
    writeBot((db) => db.prepare('UPDATE directions SET name = ?, head_name = ?, head_phone = ? WHERE id = ?').run(b.name, b.headName, b.headPhone, did));
    await audit(req, 'update', 'direction', did, b);
    return { ok: true };
  });

  /** Soft delete, as the bot: old interview records and reports keep the name. */
  app.delete<{ Params: { id: string } }>('/api/recruiting/directions/:id', async (req) => {
    editor(req);
    const did = id(req.params.id);
    direction(did);
    writeBot((db) => db.prepare('UPDATE directions SET active = 0 WHERE id = ?').run(did));
    await audit(req, 'delete', 'direction', did);
    return { ok: true };
  });

  app.get('/api/recruiting/locations', async (req) => {
    viewer(req);
    return readBot((db) =>
      (db.prepare('SELECT * FROM locations ORDER BY id').all() as Row[]).map((l) => ({
        id: Number(l.id),
        title: str(l.title),
        address: str(l.address),
        phone: str(l.phone),
        interviewer: str(l.interviewer),
        latitude: num(l.latitude),
        longitude: num(l.longitude),
      }))
    );
  });

  app.post('/api/recruiting/locations', async (req, reply) => {
    editor(req);
    const b = z
      .object({
        title: z.string().trim().min(2).max(100),
        address: optText(300),
        phone: optText(32),
        interviewer: optText(100),
        latitude: z.number().min(-90).max(90).nullish(),
        longitude: z.number().min(-180).max(180).nullish(),
      })
      .refine((v) => (v.latitude == null) === (v.longitude == null), 'Kenglik va uzunlik birga kiritiladi')
      .parse(req.body);
    const lid = writeBot((db) =>
      Number(
        db
          .prepare('INSERT INTO locations (title, address, phone, interviewer, latitude, longitude, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(b.title, b.address, b.phone, b.interviewer, b.latitude ?? null, b.longitude ?? null, botNow()).lastInsertRowid
      )
    );
    await audit(req, 'create', 'location', lid, b);
    reply.code(201);
    return { id: lid };
  });

  app.delete<{ Params: { id: string } }>('/api/recruiting/locations/:id', async (req) => {
    editor(req);
    const lid = id(req.params.id);
    const changed = writeBot((db) => db.prepare('DELETE FROM locations WHERE id = ?').run(lid).changes);
    if (!changed) throw notFound('Lokatsiya');
    await audit(req, 'delete', 'location', lid);
    return { ok: true };
  });

  // ---- Reports ---------------------------------------------------------------------------

  app.get('/api/recruiting/export', async (req, reply) => {
    viewer(req);
    const p = interviewFilter
      .extend({ type: z.enum(['candidates', 'interviews']).default('candidates'), format: z.enum(['xlsx', 'pdf']).default('xlsx') })
      .parse(req.query);
    const period = p.from || p.to ? `${p.from ?? '…'} — ${p.to ?? '…'}` : 'butun davr';
    let report: Report;
    if (p.type === 'interviews') {
      const { items } = listInterviews(p);
      report = {
        title: 'Suhbatga chaqirilganlar',
        subtitle: period,
        columns: [
          { key: 'date', header: 'Sana', width: 12 },
          { key: 'time', header: 'Vaqt', width: 8 },
          { key: 'name', header: 'Nomzod', width: 28 },
          { key: 'phone', header: 'Telefon', width: 16 },
          { key: 'direction', header: "Yo'nalish", width: 20 },
          { key: 'head', header: "Bo'lim boshlig'i", width: 22 },
          { key: 'status', header: 'Holati', width: 18 },
          { key: 'by', header: 'Qayd etgan', width: 16 },
        ],
        rows: items.map((i) => ({
          date: i.date,
          time: i.time,
          name: i.candidateName,
          phone: i.candidatePhone,
          direction: i.directionName,
          head: [i.headName, i.headPhone].filter(Boolean).join(', ') || null,
          status: STATUS_LABEL[i.candidateStatus as Status] ?? i.candidateStatus,
          by: i.createdByName,
        })),
      };
    } else {
      const conds = ["status != 'deleted'"];
      const params: string[] = [];
      if (p.from) conds.push('substr(created_at, 1, 10) >= ?'), params.push(p.from);
      if (p.to) conds.push('substr(created_at, 1, 10) <= ?'), params.push(p.to);
      const rows = readBot(
        (db) => db.prepare(`SELECT * FROM candidates WHERE ${conds.join(' AND ')} ORDER BY created_at DESC`).all(...params) as Row[]
      );
      report = {
        title: 'Nomzodlar',
        subtitle: `${period} · ${rows.length} ta`,
        columns: [
          { key: 'created', header: 'Ariza sanasi', width: 12 },
          { key: 'name', header: 'F.I.Sh.', width: 28 },
          { key: 'phone', header: 'Telefon', width: 16 },
          { key: 'position', header: "Qiziqqan yo'nalish", width: 22 },
          { key: 'score', header: 'AI ball', width: 8, align: 'right' },
          { key: 'rec', header: 'AI tavsiyasi', width: 18 },
          { key: 'status', header: 'Holati', width: 18 },
        ],
        rows: rows.map((c) => ({
          created: str(c.created_at)?.slice(0, 10) ?? null,
          name: str(c.full_name),
          phone: str(c.phone),
          position: str(c.desired_position),
          score: num(c.ai_score),
          rec: str(c.ai_recommendation),
          status: STATUS_LABEL[c.status as Status] ?? str(c.status),
        })),
      };
    }
    const buf = p.format === 'pdf' ? await renderPdf(report) : await renderXlsx(report);
    await audit(req, 'export', 'recruiting', p.type, { format: p.format, rows: report.rows.length });
    return reply
      .header('Content-Type', p.format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${p.type}_${localNow().today}.${p.format}"`)
      .send(buf);
  });
}
