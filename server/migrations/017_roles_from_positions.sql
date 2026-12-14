-- From now on the login role follows the position (positionRoles.ts). Bring existing
-- accounts in line once: HR position → HR administrator, director level → director,
-- head level → department head.
UPDATE users u
   SET role = CASE WHEN lower(btrim(p.title)) = 'hr' THEN 'hr_admin'::user_role
                   WHEN p.level = 'director' THEN 'director'::user_role
                   ELSE 'dept_head'::user_role END,
       updated_at = now()
  FROM employees e JOIN positions p ON p.id = e.position_id
 WHERE u.employee_id = e.id
   AND (lower(btrim(p.title)) = 'hr' OR p.level IN ('director', 'head'));
