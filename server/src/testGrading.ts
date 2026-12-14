/**
 * Grades finished tests. An AI failure never lowers a score: the attempt goes to
 * HR instead. Points are awarded only here, when a final result exists.
 */
import { pool, query, queryOne, transaction, type Db } from './db.ts';
import { AiError, aiConfigured } from './gemini.ts';
import { notifyUsers, userOfEmployee, usersWithRole } from './notify.ts';
import { awardTestPoints, TEST_PASS_POINTS } from './routes/rating.ts';
import { evaluateOpenAnswer } from './testAi.ts';

export interface SnapshotQuestion {
  id: number;
  type: 'closed' | 'open';
  text: string;
  options: { id: number; text: string; correct: boolean }[];
  explanation: string | null;
  criteria: string | null;
  sampleAnswer: string | null;
  sourceExcerpt: string | null;
}

const OPEN_MAX = 5;

/** Grades closed answers and locks the attempt. Returns false if it was already submitted. */
export async function submitSession(sessionId: number, timedOut: boolean): Promise<boolean> {
  const moved = await transaction(async (db) => {
    const s = await queryOne<{ questions: SnapshotQuestion[] }>(
      `UPDATE test_sessions SET status = 'grading', submitted_at = now(), timed_out = $2
        WHERE id = $1 AND status = 'in_progress' RETURNING questions`,
      [sessionId, timedOut],
      db
    );
    if (!s) return false;
    const saved = await query<{ question_id: number; selected_option: number | null; answer_text: string | null }>(
      'SELECT question_id, selected_option, answer_text FROM test_answers WHERE session_id = $1',
      [sessionId],
      db
    );
    const byId = new Map(saved.map((a) => [a.question_id, a]));
    for (const q of s.questions) {
      const a = byId.get(q.id);
      if (q.type === 'closed') {
        const correct = q.options.find((o) => o.correct)?.id;
        const isCorrect = a?.selected_option != null && a.selected_option === correct;
        await query(
          `INSERT INTO test_answers (session_id, question_id, selected_option, is_correct, score)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (session_id, question_id) DO UPDATE SET is_correct = $4, score = $5`,
          [sessionId, q.id, a?.selected_option ?? null, isCorrect, isCorrect ? 1 : 0],
          db
        );
      } else {
        // An unanswered question earns nothing, and there is nothing for the AI to read.
        const empty = !a?.answer_text?.trim();
        await query(
          `INSERT INTO test_answers (session_id, question_id, answer_text, score)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (session_id, question_id) DO UPDATE SET score = $4`,
          [sessionId, q.id, a?.answer_text ?? null, empty ? 0 : null],
          db
        );
      }
    }
    return true;
  });
  if (moved) void gradeSession(sessionId);
  return moved;
}

/** Records the final result and awards the points, once. */
export async function finalizeSession(sessionId: number, db: Db): Promise<void> {
  const s = await queryOne<{ employee_id: number; period: string; status: string; passing_score: number; questions: SnapshotQuestion[] }>(
    'SELECT employee_id, period, status, passing_score, questions FROM test_sessions WHERE id = $1 FOR UPDATE',
    [sessionId],
    db
  );
  if (!s || (s.status !== 'grading' && s.status !== 'needs_review')) return;
  const answers = await query<{ question_id: number; score: number | null }>(
    'SELECT question_id, score FROM test_answers WHERE session_id = $1',
    [sessionId],
    db
  );
  if (answers.some((a) => a.score === null)) return;
  const max = s.questions.reduce((sum, q) => sum + (q.type === 'open' ? OPEN_MAX : 1), 0);
  const total = answers.reduce((sum, a) => sum + (a.score ?? 0), 0);
  const percentage = max > 0 ? Math.round((total / max) * 100) : 0;
  const passed = percentage >= s.passing_score;
  const awarded = passed ? await awardTestPoints(s.employee_id, s.period, percentage, db) : false;
  await query(
    `UPDATE test_sessions SET status = 'completed', completed_at = now(), total_score = $2, max_score = $3,
            percentage = $4, passed = $5, points_awarded = $6 WHERE id = $1`,
    [sessionId, total, max, percentage, passed, awarded ? TEST_PASS_POINTS : null],
    db
  );
  await notifyUsers(
    await userOfEmployee(s.employee_id, db),
    {
      kind: 'test',
      title: passed ? `Bilim testidan o'tdingiz: ${percentage}%` : `Bilim testi natijasi: ${percentage}%`,
      link: 'tests',
      dedupeKey: `test-result:${sessionId}`,
    },
    db
  );
}

const grading = new Set<number>();

/** Sends unscored open answers to the AI. Whatever it cannot judge goes to HR. */
export async function gradeSession(sessionId: number): Promise<void> {
  if (grading.has(sessionId)) return;
  grading.add(sessionId);
  try {
    const s = await queryOne<{ questions: SnapshotQuestion[] }>(
      `SELECT questions FROM test_sessions WHERE id = $1 AND status = 'grading'`,
      [sessionId]
    );
    if (!s) return;
    const pending = await query<{ question_id: number; answer_text: string }>(
      'SELECT question_id, answer_text FROM test_answers WHERE session_id = $1 AND score IS NULL',
      [sessionId]
    );
    let failed = false;
    if (pending.length && !aiConfigured()) failed = true;
    else {
      for (const a of pending) {
        const q = s.questions.find((x) => x.id === a.question_id);
        if (!q) continue;
        try {
          const result = await evaluateOpenAnswer({
            text: q.text,
            criteria: q.criteria,
            sampleAnswer: q.sampleAnswer,
            sourceExcerpt: q.sourceExcerpt,
            answer: a.answer_text,
          });
          await query(
            'UPDATE test_answers SET score = $3, evaluation = $4 WHERE session_id = $1 AND question_id = $2',
            [sessionId, a.question_id, result.score, JSON.stringify(result)]
          );
        } catch (err) {
          if (!(err instanceof AiError)) throw err;
          failed = true;
        }
      }
    }
    await transaction(async (db) => {
      if (failed) {
        const moved = await queryOne(
          `UPDATE test_sessions SET status = 'needs_review' WHERE id = $1 AND status = 'grading' RETURNING id`,
          [sessionId],
          db
        );
        if (moved) {
          await notifyUsers(
            await usersWithRole(['hr_admin'], db),
            { kind: 'test', title: 'Bilim testi HR tekshiruvini kutmoqda', link: 'tests', dedupeKey: `test-review:${sessionId}:${Date.now()}` },
            db
          );
        }
      } else {
        await finalizeSession(sessionId, db);
      }
    });
  } catch (err) {
    console.error('Test grading failed', sessionId, err);
  } finally {
    grading.delete(sessionId);
  }
}

/** Finishes what nobody is watching: expired attempts and grading cut short by a restart. */
export async function sweepTests(): Promise<void> {
  const expired = await query<{ id: number }>(
    `SELECT id FROM test_sessions WHERE status = 'in_progress' AND expires_at < now()`
  );
  for (const { id } of expired) await submitSession(id, true);
  const stuck = await query<{ id: number }>(`SELECT id FROM test_sessions WHERE status = 'grading'`);
  for (const { id } of stuck) void gradeSession(id);
}

/** Generation runs in memory, so after a restart a "running" document is no longer running. */
export async function resetStaleGeneration(): Promise<void> {
  await pool.query(
    `UPDATE test_documents SET generation_status = 'failed', generation_error = 'Server qayta ishga tushdi. Qayta urinib ko''ring.'
      WHERE generation_status = 'running'`
  );
}
