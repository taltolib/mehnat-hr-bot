-- Automatic points for coming to work on time (from attendance), one per day.

ALTER TABLE rating_entries DROP CONSTRAINT rating_entries_criterion_check;
ALTER TABLE rating_entries ADD CONSTRAINT rating_entries_criterion_check CHECK (criterion IN (
  'revenue', 'new_service', 'new_value', 'development', 'crm_idea', 'rules',
  'book', 'client_recognition', 'courtesy', 'team_event', 'execution', 'penalty', 'knowledge_test',
  'punctuality'));

-- The working day an automatic entry is for.
ALTER TABLE rating_entries ADD COLUMN ref_date date;
ALTER TABLE rating_entries ADD CONSTRAINT rating_entries_ref_date_chk CHECK ((criterion = 'punctuality') = (ref_date IS NOT NULL));
CREATE UNIQUE INDEX rating_entries_daily_uq ON rating_entries(employee_id, ref_date)
  WHERE criterion = 'punctuality' AND status IN ('pending', 'approved');
