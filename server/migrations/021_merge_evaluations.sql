-- 021_merge_evaluations: the 100-point evaluation page is merged into the points system.
-- Its criteria map to points criteria without repeats: discipline -> rules, timeliness ->
-- execution, development -> development, competence -> knowledge_test. Work quality and the
-- direct manager's assessment are new monthly criteria. The evaluations table is kept as history.

ALTER TABLE rating_entries DROP CONSTRAINT rating_entries_criterion_check;
ALTER TABLE rating_entries ADD CONSTRAINT rating_entries_criterion_check CHECK (criterion IN (
  'revenue', 'new_service', 'new_value', 'development', 'crm_idea', 'rules',
  'book', 'client_recognition', 'courtesy', 'team_event', 'execution', 'penalty', 'knowledge_test',
  'punctuality', 'work_quality', 'manager_score'));

DROP INDEX rating_entries_monthly_uq;
CREATE UNIQUE INDEX rating_entries_monthly_uq ON rating_entries(employee_id, period, criterion)
  WHERE criterion IN ('revenue', 'rules', 'knowledge_test', 'work_quality', 'manager_score')
    AND status IN ('pending', 'approved');
