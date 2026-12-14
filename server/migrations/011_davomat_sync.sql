-- Live check-ins from the Face ID attendance system (separate database, read only),
-- per-employee work hours taken from it, and check-ins HR enters by hand.

ALTER TABLE attendance_events
  ADD COLUMN source     text NOT NULL DEFAULT 'import' CHECK (source IN ('import', 'davomat', 'manual')),
  ADD COLUMN source_id  bigint,
  ADD COLUMN note       text CHECK (length(note) <= 300),
  ADD COLUMN created_by integer REFERENCES users(id) ON DELETE SET NULL;

-- source_id is their row id, kept for tracing. Not unique: after they restore a backup
-- the same id can name another event, so duplicates are caught by (name_key, event_at).
CREATE INDEX attendance_events_device_idx ON attendance_events(device_person_id);

-- Individual hours (NULL: the company schedule in attendance_settings applies).
ALTER TABLE employees
  ADD COLUMN work_start time,
  ADD COLUMN work_end   time,
  ADD CONSTRAINT employees_work_hours_chk
    CHECK ((work_start IS NULL) = (work_end IS NULL) AND (work_end IS NULL OR work_end > work_start));

-- The attendance system's roster, refreshed on every sync. emp_no is the person id on
-- the terminal; an employee is linked to it through employees.device_person_id.
CREATE TABLE davomat_people (
  emp_no     text PRIMARY KEY,
  name       text NOT NULL,
  work_start time,
  work_end   time,
  active     boolean NOT NULL,
  synced_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE davomat_sync_state (
  id              boolean PRIMARY KEY DEFAULT true CHECK (id),
  last_event_id   bigint NOT NULL DEFAULT 0,
  last_run_at     timestamptz,
  last_success_at timestamptz,
  last_error      text,
  events_imported bigint NOT NULL DEFAULT 0
);
INSERT INTO davomat_sync_state DEFAULT VALUES;
