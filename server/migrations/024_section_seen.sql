-- When each user last opened an inbox section (Arizalar, Hujjatlar). Anything employees
-- sent after that shows as a red count on the menu item until the section is opened.
CREATE TABLE IF NOT EXISTS section_seen (
  user_id  integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  section  text NOT NULL CHECK (section IN ('management', 'documents')),
  seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, section)
);
-- Start everyone from now so old items do not light up all at once.
INSERT INTO section_seen (user_id, section)
SELECT u.id, s.section FROM users u CROSS JOIN (VALUES ('management'), ('documents')) AS s(section)
ON CONFLICT DO NOTHING;
