-- 004_positions_seed: company positions supplied by the customer (2026-11-04).
-- Positions are job titles only; access is governed by users.role.

INSERT INTO positions (title, level, department_id)
SELECT v.title, v.level::position_level, NULL
  FROM (VALUES
    ('Direktor',       'director'),
    ('HR',             'chief_specialist'),
    ('Bosh buxgalter', 'head'),
    ('Buxgalter',      'specialist'),
    ('Menejer',        'chief_specialist'),
    ('Operator',       'specialist'),
    ('Stajyor',        'intern')
  ) AS v(title, level)
 WHERE NOT EXISTS (SELECT 1 FROM positions p WHERE p.title = v.title AND p.department_id IS NULL);
