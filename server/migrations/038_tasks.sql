-- Evidence files may now also be phone photos and videos.
ALTER TABLE files DROP CONSTRAINT IF EXISTS files_mime_type_check;
ALTER TABLE files ADD CONSTRAINT files_mime_type_check CHECK (mime_type IN (
  'application/pdf', 'image/jpeg', 'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword', 'application/vnd.ms-excel',
  'video/mp4', 'video/quicktime', 'video/webm', 'image/heic', 'image/webp'
));

-- Daily sheet: items may hold stages, and stages stages of their own. A tick is final;
-- it may carry a note and evidence files (both optional).
ALTER TABLE daily_tasks ADD COLUMN parent_id integer REFERENCES daily_tasks(id) ON DELETE CASCADE;
CREATE INDEX daily_tasks_parent_idx ON daily_tasks (parent_id);
ALTER TABLE daily_task_checks ADD COLUMN note text CHECK (length(note) <= 1000);

CREATE TABLE daily_check_files (
  file_id integer PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  task_id integer NOT NULL,
  day     date NOT NULL,
  FOREIGN KEY (task_id, day) REFERENCES daily_task_checks(task_id, day) ON DELETE CASCADE
);
CREATE INDEX daily_check_files_check_idx ON daily_check_files (task_id, day);

-- Tasks beyond the daily sheet (vazifalar). The director and the founder give them to anyone,
-- a department head to their staff, and anyone to themselves. One row per person doing it.
CREATE TABLE work_tasks (
  id          serial PRIMARY KEY,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  description text CHECK (length(description) <= 2000),
  assignee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_by  integer REFERENCES users(id) ON DELETE SET NULL,
  starts_at   timestamptz NOT NULL,
  due_at      timestamptz NOT NULL,
  done_at     timestamptz,
  note        text CHECK (length(note) <= 1000),
  -- A task for someone outside the giver's own people goes first, as a request, to that
  -- person's department head; it reaches the person only once approved.
  approval    text NOT NULL DEFAULT 'approved' CHECK (approval IN ('pending', 'approved', 'rejected')),
  decided_by  integer REFERENCES users(id) ON DELETE SET NULL,
  decided_at  timestamptz,
  reject_reason text CHECK (length(reject_reason) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (due_at > starts_at)
);
CREATE INDEX work_tasks_pending_idx ON work_tasks (approval) WHERE approval = 'pending';
CREATE INDEX work_tasks_assignee_idx ON work_tasks (assignee_id, done_at);
CREATE INDEX work_tasks_creator_idx ON work_tasks (created_by);

-- Stages the person doing the task writes, nested as deep as they like. A tick is final.
CREATE TABLE work_task_steps (
  id         serial PRIMARY KEY,
  task_id    integer NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
  parent_id  integer REFERENCES work_task_steps(id) ON DELETE CASCADE,
  text       text NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
  position   integer NOT NULL DEFAULT 0,
  done_at    timestamptz,
  note       text CHECK (length(note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX work_task_steps_task_idx ON work_task_steps (task_id, position, id);

-- Evidence: on the task itself (step_id NULL) or on one stage.
CREATE TABLE work_task_files (
  file_id integer PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  task_id integer NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
  step_id integer REFERENCES work_task_steps(id) ON DELETE CASCADE
);
CREATE INDEX work_task_files_task_idx ON work_task_files (task_id);
