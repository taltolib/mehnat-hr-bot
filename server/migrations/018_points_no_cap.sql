-- The points rating has no upper limit: starting points may be any non-negative amount.
ALTER TABLE rating_profiles DROP CONSTRAINT IF EXISTS rating_profiles_base_points_check;
ALTER TABLE rating_profiles ADD CONSTRAINT rating_profiles_base_points_check CHECK (base_points BETWEEN 0 AND 1000000);
