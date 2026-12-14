-- Daily task sheets (kunlik blankalar). Each employee keeps a list of their own daily
-- tasks: it stays from day to day until they change it. Ticks belong to one day. At 16:00
-- on working days the day's sheet is frozen into daily_reports and goes to HR.

CREATE TABLE daily_tasks (
  id          serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  text        text NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX daily_tasks_employee_idx ON daily_tasks (employee_id, position, id);

CREATE TABLE daily_task_checks (
  task_id    integer NOT NULL REFERENCES daily_tasks(id) ON DELETE CASCADE,
  day        date NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, day)
);

CREATE TABLE daily_reports (
  id          serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  day         date NOT NULL,
  items       jsonb NOT NULL,            -- [{ "text": "...", "done": true }]
  done_count  integer NOT NULL,
  total       integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, day)
);
CREATE INDEX daily_reports_day_idx ON daily_reports (day);
