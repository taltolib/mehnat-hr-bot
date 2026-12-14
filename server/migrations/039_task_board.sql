-- The kanban column the person doing a task puts it in, until done: not started or under way.
ALTER TABLE work_tasks ADD COLUMN stage text NOT NULL DEFAULT 'todo' CHECK (stage IN ('todo', 'doing'));
UPDATE work_tasks w SET stage = 'doing'
 WHERE EXISTS (SELECT 1 FROM work_task_steps s WHERE s.task_id = w.id AND s.done_at IS NOT NULL);
