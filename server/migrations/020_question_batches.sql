-- Where a question came from and which "generate" run made it, so each run is listed on
-- its own on the bank page instead of mixing with earlier ones.
ALTER TABLE test_questions
  ADD COLUMN origin   text NOT NULL DEFAULT 'document' CHECK (origin IN ('document', 'general', 'math')),
  ADD COLUMN batch_at timestamptz;

UPDATE test_questions SET origin = CASE
    WHEN document_id IS NOT NULL THEN 'document'
    WHEN explanation LIKE 'Hisob:%' THEN 'math'
    ELSE 'general' END;

-- Existing questions: one run per source and hour.
UPDATE test_questions q SET batch_at = b.first
  FROM (SELECT origin, document_id, department_id, date_trunc('hour', created_at) AS h, min(created_at) AS first
          FROM test_questions GROUP BY 1, 2, 3, 4) b
 WHERE q.origin = b.origin AND q.department_id = b.department_id
   AND q.document_id IS NOT DISTINCT FROM b.document_id AND date_trunc('hour', q.created_at) = b.h;
UPDATE test_questions SET batch_at = created_at WHERE batch_at IS NULL;
ALTER TABLE test_questions ALTER COLUMN batch_at SET NOT NULL, ALTER COLUMN batch_at SET DEFAULT now();
