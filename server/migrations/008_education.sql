-- 008_education: higher education records (spec §5В) with diploma scan

CREATE TYPE education_degree AS ENUM ('bachelor', 'master', 'phd', 'specialist', 'vocational', 'other');

CREATE TABLE education (
  id              serial PRIMARY KEY,
  employee_id     integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  institution     text NOT NULL CHECK (length(institution) BETWEEN 2 AND 200),
  degree          education_degree NOT NULL,
  specialty       text NOT NULL CHECK (length(specialty) BETWEEN 2 AND 200),   -- Mutaxassislik
  field           text CHECK (length(field) <= 200),                            -- Ta'lim yo'nalishi
  diploma_number  text CHECK (length(diploma_number) <= 40),
  graduation_year integer NOT NULL CHECK (graduation_year BETWEEN 1950 AND 2100),
  status          approval_status NOT NULL DEFAULT 'pending',
  review_comment  text CHECK (length(review_comment) <= 500),
  reviewed_by     integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at     timestamptz,
  file_id         integer UNIQUE REFERENCES files(id) ON DELETE SET NULL,
  created_by      integer REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX education_employee_idx ON education(employee_id);
