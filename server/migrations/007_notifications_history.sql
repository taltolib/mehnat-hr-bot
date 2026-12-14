-- 007: in-app notifications (spec §8) and position/department change history (spec §5Б)

CREATE TABLE notifications (
  id          bigserial PRIMARY KEY,
  user_id     integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL,          -- birthday | doc_expiry | cert_expiry | new_employee | position_change | announcement | review | submission
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body        text CHECK (length(body) <= 1000),
  -- UI section to open: e.g. 'documents', 'certificates', 'employees', 'notifications'
  link        text CHECK (length(link) <= 40),
  -- Prevents the same reminder being created twice (e.g. 'doc:12:2027-01-10:7')
  dedupe_key  text,
  emailed_at  timestamptz,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;

CREATE TABLE position_history (
  id              serial PRIMARY KEY,
  employee_id     integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  department_id   integer REFERENCES departments(id) ON DELETE SET NULL,
  department_name text,               -- snapshot, survives renames/deletes
  position_id     integer REFERENCES positions(id) ON DELETE SET NULL,
  position_title  text,
  start_date      date NOT NULL,
  end_date        date,               -- NULL = current
  changed_by      integer REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX position_history_emp_idx ON position_history(employee_id, start_date DESC);
CREATE UNIQUE INDEX position_history_one_current ON position_history(employee_id) WHERE end_date IS NULL;

-- Backfill: the current position of every existing employee since hire date.
INSERT INTO position_history (employee_id, department_id, department_name, position_id, position_title, start_date, end_date)
SELECT e.id, e.department_id, d.name, e.position_id, p.title, e.hire_date,
       CASE WHEN e.status = 'dismissed' THEN GREATEST(e.dismissal_date, e.hire_date) END
  FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN positions p ON p.id = e.position_id;
