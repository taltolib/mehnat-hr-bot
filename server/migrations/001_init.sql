-- 001_init: org structure, employees, users/roles, sessions, login history, audit log

CREATE TYPE user_role AS ENUM ('director', 'hr_admin', 'dept_head', 'employee');
CREATE TYPE employee_status AS ENUM ('active', 'on_leave', 'probation', 'dismissed');
CREATE TYPE gender AS ENUM ('male', 'female');
CREATE TYPE position_level AS ENUM ('director', 'head', 'chief_specialist', 'specialist', 'intern');

CREATE TABLE departments (
  id               serial PRIMARY KEY,
  name             text NOT NULL UNIQUE CHECK (length(name) BETWEEN 2 AND 120),
  parent_id        integer REFERENCES departments(id) ON DELETE SET NULL,
  head_employee_id integer,
  sort_order       integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE positions (
  id            serial PRIMARY KEY,
  title         text NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  level         position_level NOT NULL,
  department_id integer REFERENCES departments(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (title, department_id)
);

CREATE TABLE employees (
  id                   serial PRIMARY KEY,
  last_name            text NOT NULL CHECK (length(last_name) BETWEEN 1 AND 60),
  first_name           text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 60),
  middle_name          text CHECK (length(middle_name) <= 60),
  birth_date           date NOT NULL,
  gender               gender NOT NULL,
  phone                text CHECK (length(phone) <= 32),
  email                text CHECK (length(email) <= 120),
  address              text CHECK (length(address) <= 300),
  -- Restricted: visible to HR admin and the employee only
  passport_series      text CHECK (length(passport_series) <= 4),
  passport_number      text CHECK (length(passport_number) <= 16),
  passport_issued_by   text CHECK (length(passport_issued_by) <= 200),
  passport_issued_date date,
  department_id        integer REFERENCES departments(id) ON DELETE SET NULL,
  position_id          integer REFERENCES positions(id) ON DELETE SET NULL,
  manager_id           integer REFERENCES employees(id) ON DELETE SET NULL,
  hire_date            date NOT NULL,
  dismissal_date       date,
  dismissal_reason     text CHECK (length(dismissal_reason) <= 300),
  status               employee_status NOT NULL DEFAULT 'active',
  family_status        text CHECK (length(family_status) <= 60),
  previous_experience  text CHECK (length(previous_experience) <= 1000),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (manager_id IS NULL OR manager_id <> id),
  CHECK (status <> 'dismissed' OR dismissal_date IS NOT NULL)
);

CREATE INDEX employees_department_idx ON employees(department_id);
CREATE INDEX employees_status_idx ON employees(status);
CREATE INDEX employees_name_idx ON employees(lower(last_name), lower(first_name));

ALTER TABLE departments
  ADD CONSTRAINT departments_head_fk FOREIGN KEY (head_employee_id) REFERENCES employees(id) ON DELETE SET NULL;

CREATE TABLE users (
  id                   serial PRIMARY KEY,
  username             text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._-]{3,32}$'),
  password_hash        text NOT NULL,
  role                 user_role NOT NULL,
  employee_id          integer UNIQUE REFERENCES employees(id) ON DELETE SET NULL,
  is_blocked           boolean NOT NULL DEFAULT false,
  must_change_password boolean NOT NULL DEFAULT true,
  last_login_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  -- Department heads and employees must be linked to an employee record
  CHECK (role IN ('director', 'hr_admin') OR employee_id IS NOT NULL)
);

CREATE TABLE sessions (
  id           text PRIMARY KEY,               -- sha256 of the cookie token
  user_id      integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  ip           text,
  user_agent   text
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE login_history (
  id         bigserial PRIMARY KEY,
  user_id    integer REFERENCES users(id) ON DELETE SET NULL,
  username   text NOT NULL,
  success    boolean NOT NULL,
  reason     text,
  ip         text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_history_user_idx ON login_history(user_id, created_at DESC);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  user_id    integer REFERENCES users(id) ON DELETE SET NULL,
  username   text,
  action     text NOT NULL,       -- create | update | archive | delete | view_confidential | ...
  entity     text NOT NULL,       -- employee | user | department | position | ...
  entity_id  text,
  details    jsonb,
  ip         text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity_idx ON audit_log(entity, entity_id);
CREATE INDEX audit_log_created_idx ON audit_log(created_at DESC);
