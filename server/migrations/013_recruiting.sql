-- Recruiting through the Telegram HR bot. Candidates, interviews, directions and locations
-- stay in the bot's own database (it keeps running); the portal keeps only what the bot
-- does not: the messages HR sent from the portal and which candidate became which employee.

CREATE TABLE recruiting_messages (
  id           bigserial PRIMARY KEY,
  candidate_id integer NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('message', 'invite', 'accepted', 'rejected')),
  body         text NOT NULL,
  sent         boolean NOT NULL,
  error        text,
  created_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recruiting_messages_candidate_idx ON recruiting_messages(candidate_id, created_at);

CREATE TABLE recruiting_hires (
  candidate_id integer PRIMARY KEY,
  employee_id  integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
