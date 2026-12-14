-- 022: "Ta'til arizalari" -> "Arizalar": leave_requests also holds other employee
-- requests (resignation, material aid, transfer, reference letter, other). Those
-- have no dates/days, an optional subject and a longer text. Courses can be
-- assigned to employees by HR (enrollment rows created up front).

ALTER TYPE leave_type ADD VALUE IF NOT EXISTS 'resignation';
ALTER TYPE leave_type ADD VALUE IF NOT EXISTS 'material_aid';
ALTER TYPE leave_type ADD VALUE IF NOT EXISTS 'transfer';
ALTER TYPE leave_type ADD VALUE IF NOT EXISTS 'reference';
ALTER TYPE leave_type ADD VALUE IF NOT EXISTS 'other';

ALTER TABLE leave_requests ALTER COLUMN start_date DROP NOT NULL;
ALTER TABLE leave_requests ALTER COLUMN end_date DROP NOT NULL;
ALTER TABLE leave_requests ALTER COLUMN days_count DROP NOT NULL;
ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS subject text CHECK (subject IS NULL OR length(subject) BETWEEN 2 AND 160);
ALTER TABLE leave_requests DROP CONSTRAINT IF EXISTS leave_requests_reason_check;
ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_reason_check CHECK (length(reason) BETWEEN 2 AND 3000);
-- Dates and days go together: all set (leave) or all empty (other requests).
ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_dates_together
  CHECK ((start_date IS NULL) = (end_date IS NULL) AND (start_date IS NULL) = (days_count IS NULL));

ALTER TABLE course_enrollments ADD COLUMN IF NOT EXISTS assigned_by integer REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE course_enrollments ADD COLUMN IF NOT EXISTS assigned_at timestamptz;
