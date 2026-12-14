-- 006_attendance: Face ID (Hikvision) check-ins imported from the terminal software

-- Person/employee number registered on the Face ID terminal (optional, preferred for matching).
ALTER TABLE employees ADD COLUMN device_person_id text UNIQUE CHECK (length(device_person_id) BETWEEN 1 AND 64);

-- Single-row settings for the work schedule.
CREATE TABLE attendance_settings (
  id                 boolean PRIMARY KEY DEFAULT true CHECK (id),
  work_start         time NOT NULL DEFAULT '08:00',
  work_end           time NOT NULL DEFAULT '18:00',
  -- ISO weekdays: 1 = Monday ... 7 = Sunday
  work_days          smallint[] NOT NULL DEFAULT '{1,2,3,4,5}',
  late_grace_minutes integer NOT NULL DEFAULT 10 CHECK (late_grace_minutes BETWEEN 0 AND 180),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (work_end > work_start)
);
INSERT INTO attendance_settings DEFAULT VALUES;

CREATE TABLE attendance_imports (
  id             serial PRIMARY KEY,
  file_name      text NOT NULL,
  uploaded_by    integer REFERENCES users(id) ON DELETE SET NULL,
  rows_total     integer NOT NULL,
  rows_matched   integer NOT NULL,
  rows_unmatched integer NOT NULL,
  rows_duplicate integer NOT NULL,
  period_from    timestamp,
  period_to      timestamp,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Names that could not be matched automatically, linked to an employee by HR once.
CREATE TABLE attendance_name_aliases (
  name_key    text PRIMARY KEY,                    -- normalised name from the terminal
  employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_by  integer REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE attendance_events (
  id               bigserial PRIMARY KEY,
  employee_id      integer REFERENCES employees(id) ON DELETE CASCADE,   -- NULL until matched
  device_person_id text,
  person_name      text NOT NULL,
  name_key         text NOT NULL,
  event_at         timestamp NOT NULL,              -- terminal wall-clock time (local)
  import_id        integer REFERENCES attendance_imports(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name_key, event_at)
);
CREATE INDEX attendance_events_emp_idx ON attendance_events(employee_id, event_at);
CREATE INDEX attendance_events_unmatched_idx ON attendance_events(name_key) WHERE employee_id IS NULL;
