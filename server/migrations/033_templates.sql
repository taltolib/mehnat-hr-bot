-- Templates (shablonlar): rules, regulations and blank forms that HR or a department head
-- uploads for everyone or for one department; employees view and download them.
-- Templates may also be Word or Excel files.
ALTER TABLE files DROP CONSTRAINT IF EXISTS files_mime_type_check;
ALTER TABLE files ADD CONSTRAINT files_mime_type_check CHECK (mime_type IN (
  'application/pdf', 'image/jpeg', 'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword', 'application/vnd.ms-excel'
));

CREATE TABLE templates (
  id            serial PRIMARY KEY,
  title         text NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  description   text CHECK (length(description) <= 500),
  -- NULL: for everyone.
  department_id integer REFERENCES departments(id) ON DELETE CASCADE,
  file_id       integer NOT NULL UNIQUE REFERENCES files(id),
  created_by    integer REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX templates_department ON templates(department_id);
