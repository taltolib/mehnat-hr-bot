-- Employment contracts: HR enters the details of each contract (a new one, or a renewal),
-- the employee sees their own. The signed scan is a document of category 'contract'; the
-- hiring application is a new document category.
ALTER TYPE doc_category ADD VALUE IF NOT EXISTS 'application';

CREATE TABLE employment_contracts (
  id               serial PRIMARY KEY,
  employee_id      integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  contract_number  text NOT NULL CHECK (length(contract_number) BETWEEN 1 AND 40),
  contract_date    date NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('indefinite', 'fixed')),
  start_date       date NOT NULL,
  end_date         date,
  probation_months smallint NOT NULL DEFAULT 0 CHECK (probation_months BETWEEN 0 AND 6),
  salary           numeric(14, 2) CHECK (salary >= 0),
  rate             numeric(3, 2) NOT NULL DEFAULT 1 CHECK (rate > 0 AND rate <= 1.5),
  note             text CHECK (length(note) <= 500),
  created_by       integer REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'indefinite' AND end_date IS NULL) OR (kind = 'fixed' AND end_date IS NOT NULL AND end_date >= start_date))
);
CREATE INDEX employment_contracts_employee ON employment_contracts(employee_id, start_date DESC);
