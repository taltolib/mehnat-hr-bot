-- Day notes and hand-entered check-ins can come from the Face ID system's Telegram bot
-- ("Davomatni boshqarish"); who did it there is kept by name (they have no portal login).
ALTER TABLE attendance_notes ADD COLUMN actor_name text CHECK (length(actor_name) <= 120);
ALTER TABLE attendance_events ADD COLUMN actor_name text CHECK (length(actor_name) <= 120);
