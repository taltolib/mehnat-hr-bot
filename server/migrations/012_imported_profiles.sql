-- Employees imported from the Face ID attendance system arrive with name, terminal id and
-- hours only. Birth date and gender may stay empty for them (and only for them) until HR
-- fills them in; incomplete_fields says what is still missing or guessed.

ALTER TABLE employees
  ADD COLUMN incomplete_fields text[] NOT NULL DEFAULT '{}'
    CHECK (incomplete_fields <@ ARRAY['birth_date', 'gender', 'hire_date', 'name']::text[]),
  ALTER COLUMN birth_date DROP NOT NULL,
  ALTER COLUMN gender DROP NOT NULL,
  ADD CONSTRAINT employees_birth_date_known CHECK (birth_date IS NOT NULL OR 'birth_date' = ANY(incomplete_fields)),
  ADD CONSTRAINT employees_gender_known CHECK (gender IS NOT NULL OR 'gender' = ANY(incomplete_fields));
