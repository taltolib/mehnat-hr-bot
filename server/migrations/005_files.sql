-- 005_files: uploaded scans (PDF/JPG/PNG) for documents and certificates

CREATE TABLE files (
  id            serial PRIMARY KEY,
  storage_key   text NOT NULL UNIQUE,                 -- random name on disk, never user-controlled
  original_name text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 255),
  mime_type     text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes    integer NOT NULL CHECK (size_bytes > 0),
  sha256        text NOT NULL,
  uploaded_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE hr_documents ADD COLUMN file_id integer UNIQUE REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE certificates ADD COLUMN file_id integer UNIQUE REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE leave_requests ADD COLUMN file_id integer UNIQUE REFERENCES files(id) ON DELETE SET NULL;

-- Profile photo (JPG/PNG), shown wherever the employee record is visible.
ALTER TABLE employees ADD COLUMN photo_file_id integer UNIQUE REFERENCES files(id) ON DELETE SET NULL;
