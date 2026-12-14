-- An approved certificate earns 2-5 points (chosen by whoever approves it), once per
-- certificate; rejecting it later takes them back.
ALTER TABLE rating_entries DROP CONSTRAINT rating_entries_criterion_check;
ALTER TABLE rating_entries ADD CONSTRAINT rating_entries_criterion_check CHECK (criterion IN (
  'revenue', 'new_service', 'new_value', 'development', 'crm_idea', 'rules',
  'book', 'client_recognition', 'courtesy', 'team_event', 'execution', 'penalty', 'knowledge_test',
  'punctuality', 'work_quality', 'manager_score', 'certificate'));
ALTER TABLE rating_entries ADD COLUMN IF NOT EXISTS certificate_id integer REFERENCES certificates(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rating_entries_certificate_uq ON rating_entries(certificate_id) WHERE certificate_id IS NOT NULL;
