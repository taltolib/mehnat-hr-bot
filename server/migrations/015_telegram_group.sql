-- Posts to the company Telegram group. Written in the same transaction as the event they
-- report, sent by a background loop; dedupe_key keeps every post to one copy.

CREATE TABLE telegram_outbox (
  id         bigserial PRIMARY KEY,
  dedupe_key text NOT NULL UNIQUE,
  topic      text NOT NULL CHECK (topic IN ('davomat', 'reyting', 'nomzodlar')),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 4096),
  attempts   integer NOT NULL DEFAULT 0,
  last_error text,
  sent_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX telegram_outbox_pending_idx ON telegram_outbox(id) WHERE sent_at IS NULL;

CREATE TABLE telegram_state (
  key   text PRIMARY KEY,
  value text NOT NULL
);
