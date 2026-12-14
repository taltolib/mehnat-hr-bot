#!/usr/bin/env bash
# One-time link from Mehnat HR to the Face ID attendance system. Run as root:
#   sudo bash deploy/davomat-connect.sh
# What it changes in the attendance system (nothing else there is touched):
#   - adds the login mehnat_reader: read only, SELECT on the columns we use, max 5 connections
#   - attaches container davomat-db to the internal network mehnat-davomat
# Then it writes DAVOMAT_DATABASE_URL to .env.production and recreates the app.
# Undo: see docs/DEPLOY.md, section 11.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${DAVOMAT_CONTAINER:-davomat-db}
ENVF=.env.production

[ -f "$ENVF" ] || { echo "$ENVF topilmadi"; exit 1; }
docker inspect "$DB" >/dev/null || { echo "$DB konteyneri topilmadi"; exit 1; }

if grep -q '^DAVOMAT_DATABASE_URL=' "$ENVF"; then
  echo "DAVOMAT_DATABASE_URL allaqachon bor: login qayta yaratilmaydi."
else
  PW=$(openssl rand -hex 24)
  docker exec -i -e PW="$PW" "$DB" sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "${POSTGRES_DB:-face_id_terminal}" -v pw="$PW"' <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mehnat_reader') THEN
    CREATE ROLE mehnat_reader LOGIN;
  END IF;
END $$;
ALTER ROLE mehnat_reader LOGIN PASSWORD :'pw' CONNECTION LIMIT 5;
ALTER ROLE mehnat_reader SET default_transaction_read_only = on;
SELECT format('GRANT CONNECT ON DATABASE %I TO mehnat_reader', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO mehnat_reader;
GRANT SELECT (emp_no, name, work_start, work_end, active) ON employees TO mehnat_reader;
GRANT SELECT (id, emp_no, employee_name, event_type, event_time) ON attendance TO mehnat_reader;
SQL
  DBNAME=$(docker exec "$DB" sh -c 'echo "${POSTGRES_DB:-face_id_terminal}"')
  printf '\n# Face ID attendance system (read-only login, docs/DEPLOY.md section 11)\nDAVOMAT_DATABASE_URL=postgresql://mehnat_reader:%s@davomat-db:5432/%s\n' "$PW" "$DBNAME" >> "$ENVF"
  unset PW
  echo "Faqat o'qish huquqli login yaratildi."
fi

docker network inspect mehnat-davomat >/dev/null 2>&1 || docker network create --internal mehnat-davomat >/dev/null
if ! docker inspect "$DB" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | grep -qw mehnat-davomat; then
  docker network connect --alias davomat-db mehnat-davomat "$DB"
fi
echo "Ichki tarmoq ulandi."

bash deploy/up.sh
echo "Ilova qayta ishga tushirildi. Portalda: Davomat → Face ID tizimi (jonli)."
