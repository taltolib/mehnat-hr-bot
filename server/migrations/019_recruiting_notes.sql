-- HR's notes on a candidate (the bot's own data stays untouched).
CREATE TABLE recruiting_notes (
  id           bigserial PRIMARY KEY,
  candidate_id integer NOT NULL,
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  status       text,                      -- the status set together with the note, if any
  created_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recruiting_notes_candidate_idx ON recruiting_notes(candidate_id, created_at DESC);
