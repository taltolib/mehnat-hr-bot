-- Branches (filiallar): an employee works in a branch and, inside it, a department.
-- A department head can be given several branches and departments to look after.

CREATE TABLE IF NOT EXISTS branches (
  id          serial PRIMARY KEY,
  name        text NOT NULL UNIQUE CHECK (length(name) BETWEEN 2 AND 80),
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO branches (name, sort_order) VALUES
  ('Samarqand shahar', 1), ('Urgut', 2), ('Pastdarg''om', 3), ('Ko''chmas mulk', 4)
ON CONFLICT (name) DO NOTHING;

ALTER TABLE employees ADD COLUMN IF NOT EXISTS branch_id integer REFERENCES branches(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS employees_branch_idx ON employees(branch_id);

-- Old "departments" that are really places become hidden (their test questions stay).
ALTER TABLE departments ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;

DO $$
DECLARE
  samarqand integer := (SELECT id FROM branches WHERE name = 'Samarqand shahar');
BEGIN
  -- People of the place-departments move to that branch and lose the department.
  UPDATE employees e SET branch_id = b.id, department_id = NULL
    FROM departments d, branches b
   WHERE e.department_id = d.id AND (
         (d.name ILIKE 'samarqand%' AND b.name = 'Samarqand shahar')
      OR (d.name ILIKE 'pastdarg%' AND b.name = 'Pastdarg''om')
      OR (d.name ILIKE 'ko%chmas%' AND b.name = 'Ko''chmas mulk'));
  UPDATE departments SET archived = true, head_employee_id = NULL
   WHERE name ILIKE 'samarqand%' OR name ILIKE 'pastdarg%' OR name ILIKE 'ko%chmas%';
  -- Offices set in the points table become branches.
  UPDATE employees e SET branch_id = b.id
    FROM rating_profiles p, branches b
   WHERE p.employee_id = e.id AND e.branch_id IS NULL AND (
         (p.office = 'Urgut' AND b.name = 'Urgut')
      OR (p.office = 'Pastdarg''om' AND b.name = 'Pastdarg''om')
      OR (p.office = 'Samarqand' AND b.name = 'Samarqand shahar'));
  -- Everyone else starts in Samarqand; HR moves them later.
  UPDATE employees SET branch_id = samarqand WHERE branch_id IS NULL;
END $$;

-- What a department head looks after: a branch, a department, or a department in a branch.
CREATE TABLE IF NOT EXISTS user_scopes (
  id             serial PRIMARY KEY,
  user_id        integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id      integer REFERENCES branches(id) ON DELETE CASCADE,
  department_id  integer REFERENCES departments(id) ON DELETE CASCADE,
  CHECK (branch_id IS NOT NULL OR department_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS user_scopes_uq
  ON user_scopes (user_id, COALESCE(branch_id, 0), COALESCE(department_id, 0));
