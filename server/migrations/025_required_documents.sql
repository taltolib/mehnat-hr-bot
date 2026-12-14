-- Documents every employee hands in on hiring. Missing ones are reminded to the
-- employee and HR until uploaded; HR can mark one as not needed for a person.
ALTER TYPE doc_category ADD VALUE IF NOT EXISTS 'passport';
ALTER TYPE doc_category ADD VALUE IF NOT EXISTS 'psychiatric';
ALTER TYPE doc_category ADD VALUE IF NOT EXISTS 'residence';
ALTER TYPE doc_category ADD VALUE IF NOT EXISTS 'mymehnat';
ALTER TYPE doc_category ADD VALUE IF NOT EXISTS 'medical';
ALTER TYPE doc_category ADD VALUE IF NOT EXISTS 'military';

CREATE TABLE IF NOT EXISTS required_doc_exempt (
  employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  category    text NOT NULL,
  created_by  integer REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, category)
);
