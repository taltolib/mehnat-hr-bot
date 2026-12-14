/**
 * Live sync from the Face ID attendance system (~/ser: Hikvision terminals → Telegram bot →
 * its own PostgreSQL). That system keeps running unchanged; we only read from it with a
 * read-only login and copy:
 *   - its roster (person id on the terminal, name, individual work hours) → davomat_people
 *   - raw check-ins/outs → attendance_events (source 'davomat'), matched to employees
 *     through employees.device_person_id = emp_no.
 * Re-reading is safe: a person's check-in at a given second is stored once.
 */
import pg from 'pg';
import { config } from './config.ts';
import { nameKey } from './attendance-import.ts';
import { query, queryOne, transaction, type Db } from './db.ts';
import { buildMatcher } from './routes/attendance.ts';
import { createEmployeesFromDavomat } from './davomatEmployees.ts';
import { localNow } from './routes/attendance.ts';
import { pushPendingNotes } from './davomatNotes.ts';
import { relinkAliases } from './davomatAliases.ts';

const BATCH = 2000;
const MAX_BATCHES = 25;

let source: pg.Pool | null = null;

function sourcePool(): pg.Pool | null {
  if (!config.davomatDatabaseUrl) return null;
  if (!source) {
    source = new pg.Pool({
      connectionString: config.davomatDatabaseUrl,
      max: 2,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      application_name: 'mehnat-hr-sync',
      // Belt and braces next to the read-only login: never write to their database.
      options: '-c default_transaction_read_only=on',
    });
    source.on('error', () => {}); // a dropped idle connection must not crash the app
  }
  return source;
}

export async function closeDavomat() {
  const p = source;
  source = null;
  await p?.end();
}

export interface SyncResult {
  configured: boolean;
  people: number;
  imported: number;
  matched: number;
  /** Portal employees created for new people on the terminals. */
  created: number;
}

/**
 * Matches by terminal id first, then by name. A name match is refused when that employee
 * already carries a different terminal id: same name, different person.
 */
async function davomatMatcher(db: Db) {
  const base = await buildMatcher(db);
  const rows = await query<{ id: number; device_person_id: string }>(
    'SELECT id, device_person_id FROM employees WHERE device_person_id IS NOT NULL',
    [],
    db
  );
  const deviceOf = new Map(rows.map((r) => [r.id, r.device_person_id]));
  return (empNo: string | null, name: string): number | null => {
    const id = base(empNo, name);
    if (id === null) return null;
    const own = deviceOf.get(id);
    return own && empNo && own !== empNo ? null : id;
  };
}

/** Copies individual hours of linked people; skips hours that make no sense. */
export async function applySchedules(db?: Db) {
  await query(
    `UPDATE employees e SET work_start = p.work_start, work_end = p.work_end
       FROM davomat_people p
      WHERE e.device_person_id = p.emp_no
        AND p.work_start IS NOT NULL AND p.work_end IS NOT NULL AND p.work_end > p.work_start
        AND (e.work_start IS DISTINCT FROM p.work_start OR e.work_end IS DISTINCT FROM p.work_end)`,
    [],
    db
  );
}

let running: Promise<SyncResult> | null = null;

/** One sync at a time; a second caller waits for the run in progress. */
export function syncDavomat(): Promise<SyncResult> {
  running ??= run().finally(() => {
    running = null;
  });
  return running;
}

async function run(): Promise<SyncResult> {
  const src = sourcePool();
  if (!src) return { configured: false, people: 0, imported: 0, matched: 0, created: 0 };
  await query('UPDATE davomat_sync_state SET last_run_at = now()');
  try {
    const people = (
      await src.query<{ emp_no: string; name: string; work_start: string | null; work_end: string | null; active: boolean }>(
        `SELECT emp_no, COALESCE(NULLIF(btrim(name), ''), emp_no) AS name, work_start::text, work_end::text, active
           FROM employees WHERE emp_no IS NOT NULL AND btrim(emp_no) <> ''`
      )
    ).rows;
    const maxId = Number((await src.query<{ m: string }>('SELECT COALESCE(max(id), 0)::text AS m FROM attendance')).rows[0].m);

    await transaction(async (db) => {
      await query(
        `INSERT INTO davomat_people (emp_no, name, work_start, work_end, active, synced_at)
         SELECT * , now() FROM unnest($1::text[], $2::text[], $3::time[], $4::time[], $5::boolean[])
         ON CONFLICT (emp_no) DO UPDATE SET name = EXCLUDED.name, work_start = EXCLUDED.work_start,
                work_end = EXCLUDED.work_end, active = EXCLUDED.active, synced_at = now()`,
        [
          people.map((p) => p.emp_no),
          people.map((p) => p.name.slice(0, 200)),
          people.map((p) => p.work_start),
          people.map((p) => p.work_end),
          people.map((p) => p.active),
        ],
        db
      );
      await query('DELETE FROM davomat_people WHERE NOT (emp_no = ANY($1::text[]))', [people.map((p) => p.emp_no)], db);
    });

    const state = await queryOne<{ last_event_id: number }>('SELECT last_event_id FROM davomat_sync_state');
    // Their table was recreated or restored from a backup: read it again from the start.
    let cursor = maxId < state!.last_event_id ? 0 : state!.last_event_id;
    let imported = 0;
    let matched = 0;
    for (let b = 0; b < MAX_BATCHES; b++) {
      const rows = (
        await src.query<{ id: string; emp_no: string | null; name: string; at: string }>(
          `SELECT a.id::text, NULLIF(btrim(a.emp_no), '') AS emp_no,
                  COALESCE(NULLIF(btrim(a.employee_name), ''), e.name, a.emp_no, '?') AS name,
                  a.event_time::text AS at
             FROM attendance a LEFT JOIN employees e ON e.emp_no = a.emp_no
            WHERE a.id > $1 AND a.event_time IS NOT NULL
            ORDER BY a.id LIMIT $2`,
          [cursor, BATCH]
        )
      ).rows;
      if (!rows.length) break;
      const last = Number(rows[rows.length - 1].id);
      const r = await transaction(async (db) => {
        const match = await davomatMatcher(db);
        let n = 0;
        let m = 0;
        for (const row of rows) {
          const employeeId = match(row.emp_no, row.name);
          const ins = await query(
            `INSERT INTO attendance_events (employee_id, device_person_id, person_name, name_key, event_at, source, source_id)
             VALUES ($1, $2, $3, $4, $5, 'davomat', $6) ON CONFLICT DO NOTHING RETURNING id`,
            [employeeId, row.emp_no?.slice(0, 64) ?? null, row.name.slice(0, 200), nameKey(row.name), row.at, row.id],
            db
          );
          if (ins.length) {
            n++;
            if (employeeId) m++;
          }
        }
        await query('UPDATE davomat_sync_state SET last_event_id = $1, events_imported = events_imported + $2', [last, n], db);
        return { n, m };
      });
      cursor = last;
      imported += r.n;
      matched += r.m;
      if (rows.length < BATCH) break;
    }

    // Employees given a terminal id since (on their card or the panel) get their old check-ins.
    await query(
      `UPDATE attendance_events ev SET employee_id = e.id
         FROM employees e
        WHERE ev.employee_id IS NULL AND ev.device_person_id IS NOT NULL AND ev.device_person_id = e.device_person_id`
    );
    // Scans imported under an extra Face ID number (before it was set) belong to the person.
    await relinkAliases(src);
    // New active people on the terminals become portal employees as well. Namesakes of
    // existing employees are left for HR to link on the panel instead.
    const created = await transaction(async (db) => {
      const fresh = await query<{ emp_no: string; name: string; work_start: string | null; work_end: string | null; first_seen: string | null }>(
        `SELECT p.emp_no, p.name, left(p.work_start::text, 5) AS work_start, left(p.work_end::text, 5) AS work_end,
                (SELECT min(event_at)::date::text FROM attendance_events ev WHERE ev.device_person_id = p.emp_no) AS first_seen
           FROM davomat_people p
          WHERE p.active AND NOT EXISTS (SELECT 1 FROM employees e WHERE e.device_person_id = p.emp_no)
          ORDER BY p.emp_no`,
        [],
        db
      );
      if (!fresh.length) return 0;
      const r = await createEmployeesFromDavomat(
        fresh.map((p) => ({ empNo: p.emp_no, name: p.name, workStart: p.work_start, workEnd: p.work_end, firstSeen: p.first_seen })),
        { userId: null, username: 'Face ID' },
        localNow().today,
        db
      );
      return r.created.length;
    });

    await applySchedules();
    // HR's day notes that could not be sent yet (no permission, terminal id linked later...).
    await pushPendingNotes().catch(() => {});
    await query('UPDATE davomat_sync_state SET last_success_at = now(), last_error = NULL');
    return { configured: true, people: people.length, imported, matched, created };
  } catch (err) {
    // Driver messages never contain the password; keep them short anyway.
    const msg = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    await query('UPDATE davomat_sync_state SET last_error = $1', [msg]).catch(() => {});
    throw err;
  }
}
