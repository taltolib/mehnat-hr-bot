-- HR's word on a day of attendance: "Sababli kelmadi", "Ta'tilda" or just a comment.
-- One per employee and day. davomat_* track the copy sent to the Face ID system
-- (its attendance_adjustments table), so its panel and its CRM link see the same thing.
CREATE TABLE attendance_notes (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('excused', 'leave', 'note')),
  note text NOT NULL DEFAULT '',
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- pending: not sent yet (or changed since); sent; error (davomat_error says why); off: no Face ID system.
  davomat_state text NOT NULL DEFAULT 'pending' CHECK (davomat_state IN ('pending', 'sent', 'error', 'off')),
  davomat_error text,
  davomat_sent_at timestamptz,
  UNIQUE (employee_id, day)
);
CREATE INDEX attendance_notes_day ON attendance_notes(day);
