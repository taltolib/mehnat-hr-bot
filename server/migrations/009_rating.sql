-- 009_rating: monthly points, ranks and nominations. Separate from the 100-point
-- evaluations (003): those stay as they are.

-- Starting points by position and office, set by HR. Employees without a row start at 0.
CREATE TABLE rating_profiles (
  employee_id    integer PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  base_points    integer NOT NULL DEFAULT 0 CHECK (base_points BETWEEN 0 AND 5000),
  office         text CHECK (office IN ('Samarqand', 'Urgut', 'Pastdarg''om')),
  -- Highest rank already announced, so a rank is celebrated only once.
  announced_rank integer NOT NULL DEFAULT 1 CHECK (announced_rank BETWEEN 1 AND 5),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rating_entries (
  id                serial PRIMARY KEY,
  employee_id       integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  period            text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),   -- YYYY-MM
  criterion         text NOT NULL CHECK (criterion IN (
                      'revenue', 'new_service', 'new_value', 'development', 'crm_idea', 'rules',
                      'book', 'client_recognition', 'courtesy', 'team_event', 'execution', 'penalty')),
  points            integer NOT NULL CHECK (points <> 0 AND points BETWEEN -50 AND 10),
  comment           text CHECK (length(comment) <= 1000),
  -- pending: waits for HR. Only approved entries count. revoked: HR cancelled it after approval.
  status            text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'revoked')),
  submitted_by      integer REFERENCES users(id) ON DELETE SET NULL,
  submitted_by_name text NOT NULL CHECK (length(submitted_by_name) BETWEEN 1 AND 120),
  reviewed_by       integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at       timestamptz,
  review_note       text CHECK (length(review_note) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rating_entries_employee_idx ON rating_entries(employee_id, created_at DESC);
CREATE INDEX rating_entries_period_idx ON rating_entries(period) WHERE status = 'approved';
CREATE INDEX rating_entries_pending_idx ON rating_entries(created_at) WHERE status = 'pending';

-- Revenue and following the rules are judged once a month.
CREATE UNIQUE INDEX rating_entries_monthly_uq ON rating_entries(employee_id, period, criterion)
  WHERE criterion IN ('revenue', 'rules') AND status IN ('pending', 'approved');
