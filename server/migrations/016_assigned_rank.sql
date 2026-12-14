-- A rank HR assigns by hand (1..5). The employee holds at least this rank; points can still
-- lift them higher. NULL: the rank follows points alone.
ALTER TABLE rating_profiles ADD COLUMN assigned_rank integer CHECK (assigned_rank BETWEEN 1 AND 5);
