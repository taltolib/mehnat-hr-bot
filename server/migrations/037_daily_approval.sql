-- HR or the employee's department head checks and approves each day's sheet.
ALTER TABLE daily_reports
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN approved_by integer REFERENCES users(id) ON DELETE SET NULL;
