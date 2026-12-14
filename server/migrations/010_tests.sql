-- 010_tests: AI knowledge tests built from internal regulations. Passing earns rating points.

ALTER TABLE rating_entries DROP CONSTRAINT rating_entries_criterion_check;
ALTER TABLE rating_entries ADD CONSTRAINT rating_entries_criterion_check CHECK (criterion IN (
  'revenue', 'new_service', 'new_value', 'development', 'crm_idea', 'rules',
  'book', 'client_recognition', 'courtesy', 'team_event', 'execution', 'penalty', 'knowledge_test'));

DROP INDEX rating_entries_monthly_uq;
CREATE UNIQUE INDEX rating_entries_monthly_uq ON rating_entries(employee_id, period, criterion)
  WHERE criterion IN ('revenue', 'rules', 'knowledge_test') AND status IN ('pending', 'approved');

CREATE TABLE test_configs (
  department_id    integer PRIMARY KEY REFERENCES departments(id) ON DELETE CASCADE,
  duration_minutes integer NOT NULL DEFAULT 30 CHECK (duration_minutes BETWEEN 5 AND 180),
  closed_count     integer NOT NULL DEFAULT 25 CHECK (closed_count BETWEEN 0 AND 100),
  open_count       integer NOT NULL DEFAULT 5 CHECK (open_count BETWEEN 0 AND 20),
  passing_score    integer NOT NULL DEFAULT 60 CHECK (passing_score BETWEEN 1 AND 100),
  CHECK (closed_count + open_count > 0)
);

-- Only the extracted text is kept: it is all the AI needs, and it is covered by database backups.
CREATE TABLE test_documents (
  id                serial PRIMARY KEY,
  department_id     integer NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  filename          text NOT NULL CHECK (length(filename) BETWEEN 1 AND 200),
  content           text NOT NULL,
  generation_status text NOT NULL DEFAULT 'idle' CHECK (generation_status IN ('idle', 'running', 'done', 'failed')),
  generation_error  text CHECK (length(generation_error) <= 300),
  uploaded_by       integer REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_documents_department_idx ON test_documents(department_id);

-- AI drafts wait for HR: only approved questions reach employees.
CREATE TABLE test_questions (
  id             serial PRIMARY KEY,
  department_id  integer NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  document_id    integer REFERENCES test_documents(id) ON DELETE SET NULL,
  type           text NOT NULL CHECK (type IN ('closed', 'open')),
  text           text NOT NULL CHECK (length(text) BETWEEN 3 AND 3000),
  options        jsonb NOT NULL DEFAULT '[]',   -- [{id, text, correct}], closed questions only
  explanation    text,
  criteria       text,
  sample_answer  text,
  source_excerpt text,                          -- the regulation passage an open answer is judged against
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected')),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_questions_pick_idx ON test_questions(department_id, type, status);

CREATE TABLE test_sessions (
  id             serial PRIMARY KEY,
  employee_id    integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  department_id  integer REFERENCES departments(id) ON DELETE SET NULL,
  period         text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- grading: the AI is checking open answers. needs_review: it could not, HR finishes the job.
  status         text NOT NULL DEFAULT 'in_progress'
                   CHECK (status IN ('in_progress', 'grading', 'needs_review', 'completed', 'cancelled_cheat')),
  questions      jsonb NOT NULL,                -- snapshot, so later edits cannot change a running test
  passing_score  integer NOT NULL,
  started_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  submitted_at   timestamptz,
  completed_at   timestamptz,
  timed_out      boolean NOT NULL DEFAULT false,
  warnings       integer NOT NULL DEFAULT 0,
  total_score    integer,
  max_score      integer,
  percentage     integer,
  passed         boolean,
  points_awarded integer,
  voided_at      timestamptz,                   -- HR allowed a retake; this attempt no longer counts
  voided_by      integer REFERENCES users(id) ON DELETE SET NULL
);
-- One counted attempt a month. HR voids a failed attempt to allow another.
CREATE UNIQUE INDEX test_sessions_monthly_uq ON test_sessions(employee_id, period) WHERE voided_at IS NULL;
CREATE INDEX test_sessions_status_idx ON test_sessions(status);

CREATE TABLE test_answers (
  session_id      integer NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
  question_id     integer NOT NULL,
  selected_option integer,
  answer_text     text CHECK (length(answer_text) <= 5000),
  is_correct      boolean,
  score           integer CHECK (score BETWEEN 0 AND 5),
  evaluation      jsonb,
  graded_by_hr    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (session_id, question_id)
);

CREATE TABLE test_cheat_events (
  id         bigserial PRIMARY KEY,
  session_id integer NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('tab_hidden', 'window_blur', 'copy', 'paste', 'context_menu')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_cheat_events_session_idx ON test_cheat_events(session_id, created_at);
