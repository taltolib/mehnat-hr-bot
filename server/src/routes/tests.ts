import { randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { audit } from '../audit.ts';
import { requireUser, type SessionUser, isHr } from '../auth.ts';
import { query, queryOne, transaction } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { MAX_UPLOAD_BYTES } from '../files.ts';
import { AiError, aiConfigured } from '../gemini.ts';
import { notifyUsers, userOfEmployee } from '../notify.ts';
import { generateQuestions, isNearDuplicate, MAX_DOCUMENT_CHARS, QUESTION_BANK, questionKey, questionWords } from '../testAi.ts';
import { extractDocumentText } from '../testDocuments.ts';
import { finalizeSession, gradeSession, submitSession, type SnapshotQuestion } from '../testGrading.ts';

const DEFAULTS = { durationMinutes: 30, closedCount: 25, openCount: 5, passingScore: 60 };
const MAX_WARNINGS = 3;
/** Blur and tab-hide fire together for one action: count them once. */
const EVENT_DEBOUNCE_SECONDS = 2;

const idParam = z.object({ id: z.coerce.number().int().positive() });
const configBody = z
  .object({
    durationMinutes: z.number().int().min(5).max(180),
    closedCount: z.number().int().min(0).max(100),
    openCount: z.number().int().min(0).max(20),
    passingScore: z.number().int().min(1).max(100),
  })
  .refine((c) => c.closedCount + c.openCount > 0, { message: "Kamida bitta savol bo'lishi kerak" });
const answerBody = z.object({
  selectedOption: z.number().int().positive().nullish(),
  answerText: z.string().max(5000).nullish(),
});

/** Fisher–Yates: every order equally likely, so the right option has no favourite place. */
function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function requireHr(req: FastifyRequest): SessionUser {
  const user = requireUser(req);
  if (!isHr(user)) throw new HttpError(403, 'Faqat HR administrator.');
  return user;
}

async function configFor(departmentId: number) {
  const row = await queryOne<typeof DEFAULTS>(
    `SELECT duration_minutes AS "durationMinutes", closed_count AS "closedCount",
            open_count AS "openCount", passing_score AS "passingScore"
       FROM test_configs WHERE department_id = $1`,
    [departmentId]
  );
  return row ?? DEFAULTS;
}

interface SessionRow {
  id: number;
  period: string;
  employee_id: number;
  status: string;
  questions: SnapshotQuestion[];
  passing_score: number;
  expires_at: Date;
  started_at: Date;
  submitted_at: Date | null;
  completed_at: Date | null;
  timed_out: boolean;
  warnings: number;
  total_score: number | null;
  max_score: number | null;
  percentage: number | null;
  passed: boolean | null;
  points_awarded: number | null;
  voided_at: Date | null;
  employee_name: string;
  department_name: string | null;
}

const SESSION_SELECT = `SELECT s.*, concat_ws(' ', e.last_name, e.first_name) AS employee_name, d.name AS department_name
  FROM test_sessions s JOIN employees e ON e.id = s.employee_id LEFT JOIN departments d ON d.id = s.department_id`;

function summary(s: SessionRow) {
  return {
    id: s.id,
    employeeId: s.employee_id,
    employeeName: s.employee_name,
    departmentName: s.department_name,
    status: s.status,
    startedAt: s.started_at,
    completedAt: s.completed_at,
    timedOut: s.timed_out,
    warnings: s.warnings,
    totalScore: s.total_score,
    maxScore: s.max_score,
    percentage: s.percentage,
    passingScore: s.passing_score,
    passed: s.passed,
    pointsAwarded: s.points_awarded,
    voided: s.voided_at !== null,
  };
}

async function ownSession(user: SessionUser, id: number) {
  const s = await queryOne<SessionRow>(`${SESSION_SELECT} WHERE s.id = $1 AND s.employee_id = $2`, [id, user.employeeId ?? -1]);
  if (!s) throw notFound('Test');
  return s;
}

/** What the employee sees during a test: never the answer key or grading material. */
async function runningView(s: SessionRow) {
  const saved = await query<{ question_id: number; selected_option: number | null; answer_text: string | null }>(
    'SELECT question_id, selected_option, answer_text FROM test_answers WHERE session_id = $1',
    [s.id]
  );
  const byId = new Map(saved.map((a) => [a.question_id, a]));
  return {
    ...summary(s),
    remainingSeconds: Math.max(0, Math.floor((new Date(s.expires_at).getTime() - Date.now()) / 1000)),
    maxWarnings: MAX_WARNINGS,
    questions: s.questions.map((q) => ({
      id: q.id,
      type: q.type,
      text: q.text,
      options: q.options.map((o) => ({ id: o.id, text: o.text })),
      selectedOption: byId.get(q.id)?.selected_option ?? null,
      answerText: byId.get(q.id)?.answer_text ?? '',
    })),
  };
}

/**
 * Results. The same questions go to colleagues, so the answer key is shown only
 * to those who look after the test bank, never to the person being tested.
 */
async function resultView(s: SessionRow, withKey: boolean) {
  const answers = await query<{
    question_id: number; selected_option: number | null; answer_text: string | null; is_correct: boolean | null;
    score: number | null; evaluation: { explanation?: string; strengths?: string[]; weaknesses?: string[] } | null; graded_by_hr: boolean;
  }>('SELECT * FROM test_answers WHERE session_id = $1', [s.id]);
  const byId = new Map(answers.map((a) => [a.question_id, a]));
  const events = withKey
    ? await query('SELECT event_type AS "eventType", created_at AS "createdAt" FROM test_cheat_events WHERE session_id = $1 ORDER BY id', [s.id])
    : [];
  const showDetails = s.status === 'completed' || withKey;
  return {
    ...summary(s),
    events,
    questions: showDetails
      ? s.questions.map((q) => {
          const a = byId.get(q.id);
          return {
            id: q.id,
            type: q.type,
            text: q.text,
            selectedText: q.options.find((o) => o.id === a?.selected_option)?.text ?? null,
            answerText: a?.answer_text ?? null,
            isCorrect: a?.is_correct ?? null,
            score: a?.score ?? null,
            maxScore: q.type === 'open' ? 5 : 1,
            gradedByHr: a?.graded_by_hr ?? false,
            evaluation: a?.evaluation ?? null,
            ...(withKey
              ? {
                  correctText: q.options.find((o) => o.correct)?.text ?? null,
                  sampleAnswer: q.sampleAnswer,
                  criteria: q.criteria,
                }
              : {}),
          };
        })
      : [],
  };
}

/** Questions asked of the AI at a time; smaller batches come back more reliably. */
const BATCH = { closed: 25, open: 5 };
const MAX_BATCHES = 20;

async function runGeneration(documentId: number, departmentName: string) {
  try {
    const doc = await queryOne<{ content: string; department_id: number }>(
      'SELECT content, department_id FROM test_documents WHERE id = $1',
      [documentId]
    );
    if (!doc) return;
    // The bank is filled up to QUESTION_BANK in batches. Each batch looks at another part of
    // the document and is told what exists already; repeats are dropped here as well.
    const text = doc.content.slice(0, MAX_DOCUMENT_CHARS);
    // Every press of "generate" is one batch, listed on its own on the bank page.
    const batchAt = new Date();
    const parts = Math.max(1, Math.min(12, Math.ceil(text.length / 4000)));
    const partLen = Math.ceil(text.length / parts);
    let added = 0;
    let idle = 0;
    for (let batch = 0; batch < MAX_BATCHES && idle < 2; batch++) {
      // Everything the department already has is shown to the AI so nothing repeats, but the
      // count is per document: a new regulation gets its full share of questions.
      const existing = await query<{ type: string; text: string; document_id: number | null }>(
        `SELECT type, text, document_id FROM test_questions WHERE department_id = $1 AND status <> 'rejected' ORDER BY id`,
        [doc.department_id]
      );
      const fromThis = existing.filter((q) => q.document_id === documentId);
      const needClosed = QUESTION_BANK.closed - fromThis.filter((q) => q.type === 'closed').length;
      const needOpen = QUESTION_BANK.open - fromThis.filter((q) => q.type === 'open').length;
      if (needClosed <= 0 && needOpen <= 0) break;
      const focus = parts > 1 ? text.slice((batch % parts) * partLen, (batch % parts + 1) * partLen) : undefined;
      let questions;
      try {
        questions = await generateQuestions(text, departmentName, Math.max(0, Math.min(BATCH.closed, needClosed)), Math.max(0, Math.min(BATCH.open, needOpen)), {
          focus,
          avoid: existing.map((q) => q.text),
        });
      } catch (err) {
        // One failed batch does not lose what the earlier ones made.
        if (added === 0) throw err;
        idle++;
        continue;
      }
      const seen = new Set(existing.map((q) => questionKey(q.text)));
      const words = existing.map((q) => questionWords(q.text));
      const fresh = questions.filter((q) => {
        const k = questionKey(q.text);
        // Same text, or the same question in other words: drop it.
        if (seen.has(k) || isNearDuplicate(q.text, words)) return false;
        seen.add(k);
        words.push(questionWords(q.text));
        return true;
      });
      const room = { closed: Math.max(0, needClosed), open: Math.max(0, needOpen) };
      const keep = fresh.filter((q) => room[q.type]-- > 0);
      await transaction(async (db) => {
        for (const q of keep) {
          await query(
            `INSERT INTO test_questions (department_id, document_id, type, text, options, explanation, criteria, sample_answer, source_excerpt, origin, batch_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'document', $10)`,
            [doc.department_id, documentId, q.type, q.text, JSON.stringify(q.options), q.explanation, q.criteria, q.sampleAnswer, q.sourceExcerpt, batchAt],
            db
          );
        }
      });
      added += keep.length;
      idle = keep.length ? 0 : idle + 1;
    }
    if (!added) throw new AiError("AI yangi yaroqli savol tuzmadi (bank to'lgan yoki hujjatdan boshqa savol chiqmayapti).");
    await query(`UPDATE test_documents SET generation_status = 'done', generation_error = NULL WHERE id = $1`, [documentId]);
  } catch (err) {
    const message = err instanceof AiError ? err.message : 'Savol tuzishda xatolik yuz berdi.';
    if (!(err instanceof AiError)) console.error('Question generation failed', documentId, err);
    await query(`UPDATE test_documents SET generation_status = 'failed', generation_error = $2 WHERE id = $1`, [documentId, message.slice(0, 300)]);
  }
}

export async function testRoutes(app: FastifyInstance) {
  // ---- Employee ------------------------------------------------------------------------

  app.get('/api/tests/me', async (req) => {
    const user = requireUser(req);
    if (user.employeeId === null) throw new HttpError(400, 'Akkaunt xodimga bog\'lanmagan.');
    const history = await query<SessionRow>(
      `${SESSION_SELECT} WHERE s.employee_id = $1 ORDER BY s.started_at DESC LIMIT 24`,
      [user.employeeId]
    );
    const period = (await queryOne<{ p: string }>(`SELECT to_char(current_date, 'YYYY-MM') AS p`))!.p;
    const running = history.find((s) => s.status === 'in_progress');
    let blocked: string | null = null;
    let cfg = DEFAULTS;
    if (user.departmentId === null) blocked = "Siz bo'limga biriktirilmagansiz.";
    else {
      cfg = await configFor(user.departmentId);
      const counts = await queryOne<{ closed: number; open: number }>(
        `SELECT COUNT(*) FILTER (WHERE type = 'closed') AS closed, COUNT(*) FILTER (WHERE type = 'open') AS open
           FROM test_questions WHERE department_id = $1 AND status = 'approved'`,
        [user.departmentId]
      );
      if (history.some((s) => s.voided_at === null && s.period === period) && !running) {
        blocked = 'Bu oy testni topshirgansiz. Keyingi urinish kelasi oy.';
      } else if (counts!.closed < cfg.closedCount || counts!.open < cfg.openCount) {
        blocked = "Bo'limingiz uchun test hali tayyor emas.";
      }
    }
    return { config: cfg, blocked, runningId: running?.id ?? null, history: history.map(summary) };
  });

  app.post('/api/tests/start', async (req, reply) => {
    const user = requireUser(req);
    if (user.employeeId === null || user.departmentId === null) throw new HttpError(400, "Siz bo'limga biriktirilmagansiz.");
    const departmentId = user.departmentId;
    const employeeId = user.employeeId;
    const cfg = await configFor(departmentId);

    const active = await queryOne<{ id: number; expired: boolean }>(
      `SELECT id, expires_at < now() AS expired FROM test_sessions WHERE employee_id = $1 AND status = 'in_progress'`,
      [employeeId]
    );
    if (active && !active.expired) return runningView(await ownSession(user, active.id));
    if (active) await submitSession(active.id, true);

    const pick = (type: string, n: number) =>
      query<{ id: number; type: 'closed' | 'open'; text: string; options: SnapshotQuestion['options']; explanation: string | null; criteria: string | null; sampleAnswer: string | null; sourceExcerpt: string | null }>(
        `SELECT id, type, text, options, explanation, criteria, sample_answer AS "sampleAnswer", source_excerpt AS "sourceExcerpt"
           FROM test_questions q WHERE department_id = $1 AND type = $2 AND status = 'approved'
          -- questions this employee has not had yet come first, then at random
          ORDER BY EXISTS (
                     SELECT 1 FROM test_sessions s, jsonb_array_elements(s.questions) x
                      WHERE s.employee_id = $4 AND (x->>'id')::int = q.id
                   ), random()
          LIMIT $3`,
        [departmentId, type, n, employeeId]
      );
    const closed = await pick('closed', cfg.closedCount);
    const open = await pick('open', cfg.openCount);
    if (closed.length < cfg.closedCount || open.length < cfg.openCount) {
      throw new HttpError(400, "Bo'limingiz uchun test hali tayyor emas.");
    }
    const questions = [...closed, ...open].map((q) => ({
      ...q,
      options: shuffle(q.options),
    }));

    let id: number;
    try {
      id = (await queryOne<{ id: number }>(
        `INSERT INTO test_sessions (employee_id, department_id, period, questions, passing_score, expires_at)
         VALUES ($1, $2, to_char(current_date, 'YYYY-MM'), $3, $4, now() + make_interval(mins => $5::int)) RETURNING id`,
        [employeeId, departmentId, JSON.stringify(questions), cfg.passingScore, cfg.durationMinutes]
      ))!.id;
    } catch (err) {
      if ((err as { code?: string }).code !== '23505') throw err;
      throw new HttpError(409, 'Bu oy testni topshirgansiz. Keyingi urinish kelasi oy.');
    }
    await audit(req, 'start', 'test_session', id);
    return reply.code(201).send(await runningView(await ownSession(user, id)));
  });

  app.get('/api/tests/sessions/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const s = await ownSession(user, id);
    return s.status === 'in_progress' ? runningView(s) : resultView(s, false);
  });

  app.put('/api/tests/sessions/:id/answers/:questionId', async (req) => {
    const user = requireUser(req);
    const { id, questionId } = z
      .object({ id: z.coerce.number().int().positive(), questionId: z.coerce.number().int().positive() })
      .parse(req.params);
    const body = answerBody.parse(req.body);
    const s = await ownSession(user, id);
    if (s.status !== 'in_progress') throw new HttpError(409, 'Test yakunlangan.');
    if (new Date(s.expires_at).getTime() < Date.now()) {
      await submitSession(id, true);
      throw new HttpError(409, 'Test vaqti tugadi.');
    }
    const q = s.questions.find((x) => x.id === questionId);
    if (!q) throw notFound('Savol');
    if (q.type === 'closed' && body.selectedOption != null && !q.options.some((o) => o.id === body.selectedOption)) {
      throw new HttpError(400, "Noto'g'ri variant.");
    }
    await query(
      `INSERT INTO test_answers (session_id, question_id, selected_option, answer_text) VALUES ($1, $2, $3, $4)
       ON CONFLICT (session_id, question_id) DO UPDATE SET selected_option = $3, answer_text = $4`,
      [id, questionId, q.type === 'closed' ? body.selectedOption ?? null : null, q.type === 'open' ? body.answerText ?? null : null]
    );
    return { ok: true };
  });

  app.post('/api/tests/sessions/:id/events', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { eventType } = z
      .object({ eventType: z.enum(['tab_hidden', 'window_blur', 'copy', 'paste', 'context_menu']) })
      .parse(req.body);
    await ownSession(user, id);
    return transaction(async (db) => {
      const s = await queryOne<{ status: string; warnings: number; recent: boolean }>(
        `SELECT status, warnings, EXISTS (
           SELECT 1 FROM test_cheat_events ev WHERE ev.session_id = test_sessions.id
              AND ev.created_at > now() - make_interval(secs => $2)
         ) AS recent FROM test_sessions WHERE id = $1 FOR UPDATE`,
        [id, EVENT_DEBOUNCE_SECONDS],
        db
      );
      if (s?.status !== 'in_progress') return { warnings: s?.warnings ?? 0, maxWarnings: MAX_WARNINGS, terminated: false };
      await query('INSERT INTO test_cheat_events (session_id, event_type) VALUES ($1, $2)', [id, eventType], db);
      if (s.recent) return { warnings: s.warnings, maxWarnings: MAX_WARNINGS, terminated: false };
      const warnings = s.warnings + 1;
      const terminated = warnings >= MAX_WARNINGS;
      await query(
        terminated
          ? `UPDATE test_sessions SET warnings = $2, status = 'cancelled_cheat', completed_at = now(), passed = false, percentage = 0 WHERE id = $1`
          : 'UPDATE test_sessions SET warnings = $2 WHERE id = $1',
        [id, warnings],
        db
      );
      return { warnings, maxWarnings: MAX_WARNINGS, terminated };
    });
  });

  app.post('/api/tests/sessions/:id/submit', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    await ownSession(user, id);
    await submitSession(id, false);
    return resultView(await ownSession(user, id), false);
  });

  // ---- HR: documents, questions, settings ----------------------------------------------

  app.get('/api/tests/admin', async (req) => {
    requireHr(req);
    const departments = await query(
      `SELECT d.id, d.name,
              COALESCE(c.duration_minutes, ${DEFAULTS.durationMinutes}) AS "durationMinutes",
              COALESCE(c.closed_count, ${DEFAULTS.closedCount}) AS "closedCount",
              COALESCE(c.open_count, ${DEFAULTS.openCount}) AS "openCount",
              COALESCE(c.passing_score, ${DEFAULTS.passingScore}) AS "passingScore",
              COUNT(q.id) FILTER (WHERE q.status = 'approved' AND q.type = 'closed') AS "approvedClosed",
              COUNT(q.id) FILTER (WHERE q.status = 'approved' AND q.type = 'open') AS "approvedOpen",
              COUNT(q.id) FILTER (WHERE q.status = 'draft') AS drafts
         FROM departments d
         LEFT JOIN test_configs c ON c.department_id = d.id
         LEFT JOIN test_questions q ON q.department_id = d.id
        GROUP BY d.id, c.department_id ORDER BY d.sort_order, d.name`
    );
    const documents = await query(
      `SELECT id, department_id AS "departmentId", filename, length(content) AS "chars",
              length(content) > ${MAX_DOCUMENT_CHARS} AS truncated,
              generation_status AS "generationStatus", generation_error AS "generationError", created_at AS "createdAt"
         FROM test_documents ORDER BY created_at DESC LIMIT 200`
    );
    return { aiConfigured: aiConfigured(), departments, documents, bank: QUESTION_BANK };
  });

  app.put('/api/tests/config/:id', async (req) => {
    requireHr(req);
    const { id } = idParam.parse(req.params);
    const c = configBody.parse(req.body);
    if (!(await queryOne('SELECT id FROM departments WHERE id = $1', [id]))) throw notFound("Bo'lim");
    await query(
      `INSERT INTO test_configs (department_id, duration_minutes, closed_count, open_count, passing_score)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (department_id) DO UPDATE SET duration_minutes = $2, closed_count = $3, open_count = $4, passing_score = $5`,
      [id, c.durationMinutes, c.closedCount, c.openCount, c.passingScore]
    );
    await audit(req, 'update', 'test_config', id, c);
    return { departmentId: id, ...c };
  });

  app.post('/api/tests/documents', async (req, reply) => {
    const user = requireHr(req);
    const { departmentId } = z.object({ departmentId: z.coerce.number().int().positive() }).parse(req.query);
    if (!(await queryOne('SELECT id FROM departments WHERE id = $1', [departmentId]))) throw notFound("Bo'lim");
    const part = await req.file();
    if (!part) throw new HttpError(400, 'Fayl tanlanmagan.');
    const buf = await part.toBuffer().catch((err: { code?: string }) => {
      if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw new HttpError(413, `Fayl hajmi ${MAX_UPLOAD_BYTES / 1024 / 1024} MB dan oshmasligi kerak.`);
      throw err;
    });
    const content = await extractDocumentText(buf);
    const filename = (part.filename || 'hujjat').replace(/[\u0000-\u001f\u007f"\\/]/g, '_').slice(0, 200);
    const row = await queryOne<{ id: number }>(
      `INSERT INTO test_documents (department_id, filename, content, uploaded_by) VALUES ($1, $2, $3, $4) RETURNING id`,
      [departmentId, filename, content, user.id]
    );
    await audit(req, 'create', 'test_document', row!.id, { filename, departmentId });
    return reply.code(201).send({ id: row!.id, chars: content.length, truncated: content.length > MAX_DOCUMENT_CHARS });
  });

  /** ?withQuestions=true also retires the questions made from it (rejected, so tests taken keep them). */
  app.delete('/api/tests/documents/:id', async (req) => {
    requireHr(req);
    const { id } = idParam.parse(req.params);
    const { withQuestions } = z.object({ withQuestions: z.enum(['true', 'false']).default('false') }).parse(req.query);
    return transaction(async (db) => {
      let retired = 0;
      if (withQuestions === 'true') {
        retired = (await query(`UPDATE test_questions SET status = 'rejected' WHERE document_id = $1 AND status <> 'rejected' RETURNING id`, [id], db)).length;
      }
      const row = await queryOne('DELETE FROM test_documents WHERE id = $1 RETURNING id', [id], db);
      if (!row) throw notFound('Hujjat');
      await audit(req, 'delete', 'test_document', id, { retiredQuestions: retired }, db);
      return { ok: true, retired };
    });
  });

  /** May take minutes, longer than a proxy waits, so it runs in the background and the page polls. */
  app.post('/api/tests/documents/:id/generate', async (req, reply) => {
    requireHr(req);
    const { id } = idParam.parse(req.params);
    if (!aiConfigured()) throw new HttpError(503, 'AI kaliti sozlanmagan. Administrator GEMINI_API_KEY ni kiritishi kerak.');
    const doc = await queryOne<{ name: string }>(
      `UPDATE test_documents t SET generation_status = 'running', generation_error = NULL
         FROM departments d WHERE t.id = $1 AND d.id = t.department_id AND t.generation_status <> 'running'
       RETURNING d.name`,
      [id]
    );
    if (!doc) throw new HttpError(409, 'Hujjat topilmadi yoki savollar allaqachon tuzilmoqda.');
    await audit(req, 'generate', 'test_document', id);
    void runGeneration(id, doc.name);
    return reply.code(202).send({ status: 'running' });
  });

  app.get('/api/tests/questions', async (req) => {
    requireHr(req);
    const f = z
      .object({ departmentId: z.coerce.number().int().positive(), status: z.enum(['draft', 'approved', 'rejected']) })
      .parse(req.query);
    return query(
      `SELECT q.id, q.type, q.text, q.options, q.explanation, q.criteria, q.sample_answer AS "sampleAnswer", q.status,
              q.origin, q.batch_at AS "batchAt", q.document_id AS "documentId", d.filename AS "documentName"
         FROM test_questions q LEFT JOIN test_documents d ON d.id = q.document_id
        WHERE q.department_id = $1 AND q.status = $2 ORDER BY q.batch_at DESC, q.type, q.id LIMIT 2000`,
      [f.departmentId, f.status]
    );
  });

  app.patch('/api/tests/questions/:id', async (req) => {
    requireHr(req);
    const { id } = idParam.parse(req.params);
    const { status } = z.object({ status: z.enum(['approved', 'rejected']) }).parse(req.body);
    const row = await queryOne('UPDATE test_questions SET status = $2 WHERE id = $1 RETURNING id', [id, status]);
    if (!row) throw notFound('Savol');
    await audit(req, status, 'test_question', id);
    return { id, status };
  });

  app.post('/api/tests/questions/approve-drafts', async (req) => {
    requireHr(req);
    const { departmentId } = z.object({ departmentId: z.number().int().positive() }).parse(req.body);
    const rows = await query(
      `UPDATE test_questions SET status = 'approved' WHERE department_id = $1 AND status = 'draft' RETURNING id`,
      [departmentId]
    );
    await audit(req, 'approved', 'test_question', null, { departmentId, count: rows.length });
    return { approved: rows.length };
  });

  // ---- Results -----------------------------------------------------------------------

  app.get('/api/tests/results', async (req) => {
    const user = requireUser(req);
    const scope = employeeScope(user, 1);
    const rows = await query<SessionRow>(
      `${SESSION_SELECT} WHERE ${scope.sql} AND s.status <> 'in_progress' ORDER BY s.started_at DESC LIMIT 500`,
      scope.params
    );
    return rows.map(summary);
  });

  app.get('/api/tests/results/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const scope = employeeScope(user, 2);
    const s = await queryOne<SessionRow>(
      `${SESSION_SELECT} WHERE s.id = $1 AND ${scope.sql} AND s.status <> 'in_progress'`,
      [id, ...scope.params]
    );
    if (!s) throw notFound('Natija');
    const withKey = isHr(user) && s.employee_id !== user.employeeId;
    return resultView(s, withKey);
  });

  /** HR scores what the AI could not. The last score finishes the test and awards any points. */
  app.post('/api/tests/results/:id/grade', async (req) => {
    const user = requireHr(req);
    const { id } = idParam.parse(req.params);
    const { scores } = z
      .object({ scores: z.array(z.object({ questionId: z.number().int().positive(), score: z.number().int().min(0).max(5) })).min(1).max(50) })
      .parse(req.body);
    return transaction(async (db) => {
      const s = await queryOne<{ employee_id: number; status: string; questions: SnapshotQuestion[] }>(
        'SELECT employee_id, status, questions FROM test_sessions WHERE id = $1 FOR UPDATE',
        [id],
        db
      );
      if (!s) throw notFound('Natija');
      if (s.status !== 'needs_review') throw new HttpError(409, 'Bu test tekshiruvni kutmayapti.');
      if (s.employee_id === user.employeeId) throw new HttpError(403, "O'z testingizni baholay olmaysiz.");
      for (const { questionId, score } of scores) {
        if (s.questions.find((q) => q.id === questionId)?.type !== 'open') throw new HttpError(400, "Faqat ochiq savol baholanadi.");
        await query(
          'UPDATE test_answers SET score = $3, graded_by_hr = true WHERE session_id = $1 AND question_id = $2 AND score IS NULL',
          [id, questionId, score],
          db
        );
      }
      await audit(req, 'grade', 'test_session', id, { scores }, db);
      await finalizeSession(id, db);
      const after = await queryOne<{ status: string }>('SELECT status FROM test_sessions WHERE id = $1', [id], db);
      return { id, status: after!.status };
    });
  });

  app.post('/api/tests/results/:id/retry-ai', async (req) => {
    requireHr(req);
    const { id } = idParam.parse(req.params);
    if (!aiConfigured()) throw new HttpError(503, 'AI kaliti sozlanmagan.');
    const row = await queryOne(`UPDATE test_sessions SET status = 'grading' WHERE id = $1 AND status = 'needs_review' RETURNING id`, [id]);
    if (!row) throw new HttpError(409, 'Bu test tekshiruvni kutmayapti.');
    void gradeSession(id);
    return { id, status: 'grading' };
  });

  /** Allows a retake. A passed attempt stays: its points are already earned. */
  app.post('/api/tests/results/:id/void', async (req) => {
    const user = requireHr(req);
    const { id } = idParam.parse(req.params);
    const row = await queryOne<{ employee_id: number }>(
      `UPDATE test_sessions SET voided_at = now(), voided_by = $2
        WHERE id = $1 AND voided_at IS NULL AND status IN ('completed', 'cancelled_cheat') AND passed IS NOT TRUE
        RETURNING employee_id`,
      [id, user.id]
    );
    if (!row) throw new HttpError(409, "Faqat o'tilmagan va yakunlangan testga qayta ruxsat beriladi.");
    await audit(req, 'void', 'test_session', id);
    await notifyUsers(await userOfEmployee(row.employee_id), {
      kind: 'test',
      title: 'Bilim testini qayta topshirishga ruxsat berildi',
      link: 'tests',
      dedupeKey: `test-void:${id}`,
    });
    return { id, voided: true };
  });
}
