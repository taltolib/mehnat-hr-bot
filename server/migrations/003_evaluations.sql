-- 003_evaluations: 100-point employee evaluation with history (spec §7)
-- Criterion maximums add up to 100.

CREATE TABLE evaluations (
  id             serial PRIMARY KEY,
  employee_id    integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  evaluator_id   integer REFERENCES users(id) ON DELETE SET NULL,
  evaluator_name text NOT NULL CHECK (length(evaluator_name) BETWEEN 1 AND 120),
  period         text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),   -- YYYY-MM
  work_quality   integer NOT NULL CHECK (work_quality BETWEEN 0 AND 25),    -- Ish sifati
  discipline     integer NOT NULL CHECK (discipline BETWEEN 0 AND 15),      -- Intizom
  timeliness     integer NOT NULL CHECK (timeliness BETWEEN 0 AND 20),      -- Topshiriqlarni o'z vaqtida bajarish
  competence     integer NOT NULL CHECK (competence BETWEEN 0 AND 15),      -- Malaka va bilim darajasi
  development    integer NOT NULL CHECK (development BETWEEN 0 AND 10),     -- Sertifikatlar va malaka oshirish
  manager_score  integer NOT NULL CHECK (manager_score BETWEEN 0 AND 15),   -- Bevosita rahbar bahosi
  total          integer GENERATED ALWAYS AS
                   (work_quality + discipline + timeliness + competence + development + manager_score) STORED,
  comment        text CHECK (length(comment) <= 1000),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evaluations_employee_idx ON evaluations(employee_id, created_at DESC);
