-- 002_records: documents, certificates, leave requests, courses, announcements

CREATE TYPE approval_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE doc_category AS ENUM ('diploma', 'criminal_record', 'narcology', 'contract', 'other');
CREATE TYPE leave_type AS ENUM ('annual', 'unpaid', 'sick', 'business_trip');
CREATE TYPE course_status AS ENUM ('planned', 'active', 'completed');
CREATE TYPE announcement_category AS ENUM ('news', 'hr', 'event', 'recognition');

ALTER TABLE employees
  ADD COLUMN vacation_days_left integer NOT NULL DEFAULT 21 CHECK (vacation_days_left BETWEEN 0 AND 365);

CREATE TABLE hr_documents (
  id             serial PRIMARY KEY,
  employee_id    integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  category       doc_category NOT NULL,
  title          text NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  issuer         text CHECK (length(issuer) <= 160),
  issued_date    date,
  expiry_date    date,              -- NULL = no expiry
  status         approval_status NOT NULL DEFAULT 'pending',
  review_comment text CHECK (length(review_comment) <= 500),
  reviewed_by    integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at    timestamptz,
  created_by     integer REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (expiry_date IS NULL OR issued_date IS NULL OR expiry_date >= issued_date)
);
CREATE INDEX hr_documents_employee_idx ON hr_documents(employee_id);
CREATE INDEX hr_documents_expiry_idx ON hr_documents(expiry_date) WHERE expiry_date IS NOT NULL;

CREATE TABLE certificates (
  id             serial PRIMARY KEY,
  employee_id    integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  title          text NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  provider       text NOT NULL CHECK (length(provider) BETWEEN 2 AND 160),
  issued_date    date NOT NULL,
  expiry_date    date,
  score_points   integer NOT NULL DEFAULT 0 CHECK (score_points BETWEEN 0 AND 100),
  status         approval_status NOT NULL DEFAULT 'pending',
  review_comment text CHECK (length(review_comment) <= 500),
  reviewed_by    integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at    timestamptz,
  created_by     integer REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (expiry_date IS NULL OR expiry_date >= issued_date)
);
CREATE INDEX certificates_employee_idx ON certificates(employee_id);

CREATE TABLE leave_requests (
  id           serial PRIMARY KEY,
  employee_id  integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  leave_type   leave_type NOT NULL,
  start_date   date NOT NULL,
  end_date     date NOT NULL,
  days_count   integer NOT NULL CHECK (days_count BETWEEN 1 AND 365),
  reason       text NOT NULL CHECK (length(reason) BETWEEN 2 AND 500),
  status       approval_status NOT NULL DEFAULT 'pending',
  reviewed_by  integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX leave_requests_employee_idx ON leave_requests(employee_id);

CREATE TABLE courses (
  id             serial PRIMARY KEY,
  title          text NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  category       text NOT NULL CHECK (length(category) BETWEEN 2 AND 60),
  instructor     text NOT NULL CHECK (length(instructor) BETWEEN 2 AND 100),
  duration_hours integer NOT NULL CHECK (duration_hours BETWEEN 1 AND 1000),
  deadline_date  date,
  status         course_status NOT NULL DEFAULT 'active',
  created_by     integer REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Per-employee progress (the demo stored one shared progress value per course).
CREATE TABLE course_enrollments (
  course_id        integer NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  employee_id      integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  progress_percent integer NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  completed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, employee_id)
);

CREATE TABLE announcements (
  id           serial PRIMARY KEY,
  title        text NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  summary      text NOT NULL CHECK (length(summary) BETWEEN 4 AND 2000),
  category     announcement_category NOT NULL,
  publish_date date NOT NULL DEFAULT current_date,
  author_name  text NOT NULL CHECK (length(author_name) BETWEEN 2 AND 100),
  created_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
