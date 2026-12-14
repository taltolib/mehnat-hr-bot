/**
 * Fills each department's question bank with general professional questions (AI) until it
 * holds TARGET questions in the test's 25:5 proportion. Added as approved so tests can run;
 * HR can reject any of them later. Re-running only tops up what is missing.
 *
 *   docker compose exec -T app node server/src/seed-topic-questions.ts [departmentName]
 */
import { pool, query, queryOne } from './db.ts';
import { isNearDuplicate, questionKey, questionWords } from './testAi.ts';
import { mathQuestions } from './mathQuestions.ts';
import { DEPARTMENT_TOPICS, generateTopicQuestions } from './topicQuestions.ts';

const TARGET = Number(process.env.TOPIC_TARGET || 200);
const TARGET_OPEN = Math.round(TARGET * 0.15); // 170 + 30 for 200
const BATCH = { closed: 20, open: 4 };
/** This run is one batch on the bank page. */
const BATCH_AT = new Date();
/** Arithmetic questions for accountants, computed by the program (on top of TARGET). */
const MATH_TARGET = Number(process.env.MATH_TARGET || 40);

/** Rephrasings of an earlier general question are taken out (regulation questions are left to HR). */
async function dropNearDuplicates(dept: { id: number; name: string }) {
  const rows = await query<{ id: number; text: string; document_id: number | null }>(
    "SELECT id, text, document_id FROM test_questions WHERE department_id = $1 AND status <> 'rejected' ORDER BY document_id NULLS LAST, id",
    [dept.id]
  );
  const kept: Set<string>[] = [];
  const drop: number[] = [];
  for (const q of rows) {
    if (q.document_id === null && isNearDuplicate(q.text, kept)) drop.push(q.id);
    else kept.push(questionWords(q.text));
  }
  if (drop.length) await query("UPDATE test_questions SET status = 'rejected' WHERE id = ANY($1::int[])", [drop]);
  console.log(`  ${dept.name}: o'xshash ${drop.length} ta savol olib tashlandi`);
}

async function addMath(dept: { id: number; name: string }) {
  const have = (await queryOne<{ n: number }>(
    "SELECT count(*)::int AS n FROM test_questions WHERE department_id = $1 AND status <> 'rejected' AND explanation LIKE 'Hisob:%'",
    [dept.id]
  ))!.n;
  if (have >= MATH_TARGET) return;
  const texts = new Set((await query<{ text: string }>('SELECT text FROM test_questions WHERE department_id = $1', [dept.id])).map((q) => q.text));
  let added = 0;
  for (const q of mathQuestions(MATH_TARGET * 2)) {
    if (have + added >= MATH_TARGET) break;
    if (texts.has(q.text)) continue;
    await query(
      `INSERT INTO test_questions (department_id, document_id, type, text, options, explanation, status, origin, batch_at)
       VALUES ($1, NULL, 'closed', $2, $3, $4, 'approved', 'math', $5)`,
      [dept.id, q.text, JSON.stringify(q.options), q.explanation, BATCH_AT]
    );
    added++;
  }
  console.log(`  ${dept.name}: +${added} ta matematik savol`);
}

async function fill(dept: { id: number; name: string }) {
  const topics = DEPARTMENT_TOPICS[dept.name];
  if (!topics) return console.log(`- ${dept.name}: mavzu belgilanmagan, o'tkazib yuborildi`);
  let idle = 0;
  for (let round = 0; round < 60 && idle < 8; round++) {
    const existing = await query<{ type: string; text: string }>(
      "SELECT type, text FROM test_questions WHERE department_id = $1 AND status <> 'rejected' AND (explanation IS NULL OR explanation NOT LIKE 'Hisob:%')",
      [dept.id]
    );
    const needOpen = Math.max(0, TARGET_OPEN - existing.filter((q) => q.type === 'open').length);
    const needClosed = Math.max(0, TARGET - TARGET_OPEN - existing.filter((q) => q.type === 'closed').length);
    if (!needOpen && !needClosed) break;
    let batch;
    try {
      batch = await generateTopicQuestions(dept.name, topics, Math.min(BATCH.closed, needClosed), Math.min(BATCH.open, needOpen), existing.map((q) => q.text));
    } catch (err) {
      idle++;
      console.log(`  ${dept.name}: AI xatosi (${err instanceof Error ? err.message : err}), 30 soniyadan keyin qayta urinish`);
      await new Promise((r) => setTimeout(r, 30_000)); // Gemini is often busy for a moment
      continue;
    }
    const seen = new Set(existing.map((q) => questionKey(q.text)));
    const words = existing.map((q) => questionWords(q.text));
    const room = { closed: needClosed, open: needOpen };
    let added = 0;
    for (const q of batch) {
      const k = questionKey(q.text);
      if (seen.has(k) || isNearDuplicate(q.text, words) || room[q.type] <= 0) continue;
      seen.add(k);
      words.push(questionWords(q.text));
      room[q.type]--;
      await query(
        `INSERT INTO test_questions (department_id, document_id, type, text, options, explanation, criteria, sample_answer, source_excerpt, status, origin, batch_at)
         VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, NULL, 'approved', 'general', $8)`,
        [dept.id, q.type, q.text, JSON.stringify(q.options), q.explanation, q.criteria, q.sampleAnswer, BATCH_AT]
      );
      added++;
    }
    idle = added ? 0 : idle + 1;
    const total = (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM test_questions WHERE department_id = $1 AND status <> 'rejected'", [dept.id]))!.n;
    console.log(`  ${dept.name}: +${added} (jami ${total}/${TARGET})`);
  }
}

const only = process.argv[2];
const depts = await query<{ id: number; name: string }>('SELECT id, name FROM departments ORDER BY id');
for (const d of depts) {
  if (only && d.name !== only) continue;
  await dropNearDuplicates(d);
  if (d.name === 'Buxgalteriya') await addMath(d);
  await fill(d);
}
const summary = await query<{ name: string; closed: number; open: number }>(
  `SELECT d.name, count(*) FILTER (WHERE q.type = 'closed')::int AS closed, count(*) FILTER (WHERE q.type = 'open')::int AS open
     FROM departments d LEFT JOIN test_questions q ON q.department_id = d.id AND q.status = 'approved' GROUP BY d.id ORDER BY d.id`
);
console.log(JSON.stringify(summary));
await pool.end();
