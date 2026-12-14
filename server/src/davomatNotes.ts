/**
 * HR's attendance notes ("Sababli kelmadi", "Ta'tilda", a comment) copied to the Face ID
 * system, into the table its own web panel uses for corrections (attendance_adjustments).
 * Its panel then shows the day the same way, and its CRM link sends the reason on as an
 * excuse, exactly as when someone corrects the day in that panel.
 *
 *   - One row per person and day carries both the note (status) and a check-in HR entered
 *     by hand (new_first_in, when it is earlier than any scan), see pushDay.
 *   - HR's note wins: a day already corrected in the Face ID panel gets HR's status and
 *     reason, but keeps the time and fine entered there. When the portal has nothing left for
 *     the day, only rows this portal created (created_by IS NULL) are deleted.
 *   - config_version is bumped so its scheduler recounts the days within a minute.
 *   - The login is read-only by default; only these transactions ask to write (BEGIN READ WRITE).
 *   - Needs a login allowed to write those two tables; without it notes stay in the portal
 *     with davomat_state 'error' and are retried on every sync.
 */
import pg from 'pg';
import { config } from './config.ts';
import { query, queryOne } from './db.ts';

let writer: pg.Pool | null = null;

/** The one connection that writes to the Face ID database (notes, extra Face IDs). */
export function writerPool(): pg.Pool | null {
  if (!config.davomatDatabaseUrl) return null;
  if (!writer) {
    writer = new pg.Pool({
      connectionString: config.davomatDatabaseUrl,
      max: 1,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
      application_name: 'mehnat-hr-notes',
    });
    writer.on('error', () => {});
  }
  return writer;
}

export async function closeDavomatNotes() {
  const p = writer;
  writer = null;
  await p?.end();
}

export type NoteKind = 'excused' | 'leave' | 'note';
export const NOTE_LABEL: Record<NoteKind, string> = { excused: 'Sababli kelmadi', leave: "Ta'tilda", note: 'Izoh' };

/** The Face ID panel's own status for "Sababli (Leave)" covers both; a plain comment changes nothing. */
const OVERRIDE: Record<NoteKind, string | null> = { excused: 'leave', leave: 'leave', note: null };

function reasonOf(kind: NoteKind, note: string): string {
  const text = note.trim();
  return kind === 'note' ? text : text ? `${NOTE_LABEL[kind]}: ${text}` : NOTE_LABEL[kind];
}

function explain(err: unknown): string {
  const e = err as { code?: string; message?: string };
  if (e.code === '42501') return "Davomat tizimiga yozish ruxsati berilmagan.";
  if (e.code === '42P01') return "Davomat tizimida tuzatishlar jadvali topilmadi.";
  if (e.code === '23503') return 'Davomat tizimida bu Face ID raqamli xodim topilmadi.';
  return `Davomat tizimiga ulanib bo'lmadi: ${(e.message ?? String(err)).slice(0, 200)}`;
}

async function setState(id: number, state: 'sent' | 'error' | 'off', error: string | null) {
  await query(
    `UPDATE attendance_notes SET davomat_state = $2, davomat_error = $3,
            davomat_sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE davomat_sent_at END
      WHERE id = $1`,
    [id, state, error]
  );
}

/**
 * Writes the portal's view of one person's day to the Face ID system: the note's status and
 * reason, and a hand-entered check-in as the day's first arrival when it is earlier than any
 * scan. With nothing left, the portal's own row is deleted. Returns an error text, or null.
 * The note's davomat_state is updated too. Never throws.
 */
export async function pushDay(employeeId: number, day: string): Promise<string | null> {
  const d = await queryOne<{
    emp_no: string | null; note_id: number | null; kind: NoteKind | null; note: string | null;
    manual: string | null; manual_note: string | null; scan: string | null;
  }>(
    `SELECT e.device_person_id AS emp_no, n.id AS note_id, n.kind, n.note,
            m.at AS manual, m.note AS manual_note,
            (SELECT to_char(min(ev.event_at), 'HH24:MI') FROM attendance_events ev
              WHERE ev.employee_id = e.id AND ev.source <> 'manual' AND ev.event_at >= $2::date AND ev.event_at < $2::date + 1) AS scan
       FROM employees e
       LEFT JOIN attendance_notes n ON n.employee_id = e.id AND n.day = $2
       LEFT JOIN LATERAL (SELECT to_char(ev.event_at, 'HH24:MI') AS at, ev.note FROM attendance_events ev
                           WHERE ev.employee_id = e.id AND ev.source = 'manual'
                             AND ev.event_at >= $2::date AND ev.event_at < $2::date + 1
                           ORDER BY ev.event_at LIMIT 1) m ON true
      WHERE e.id = $1`,
    [employeeId, day]
  );
  if (!d) return null;
  const done = async (state: 'sent' | 'error' | 'off', error: string | null) => {
    if (d.note_id) await setState(d.note_id, state, error);
    return state === 'error' ? error : null;
  };
  const pool = writerPool();
  if (!pool) return done('off', null);
  if (!d.emp_no) return done('error', "Xodim Face ID tizimidagi odamga bog'lanmagan.");
  // A hand-entered time counts only when it is the day's first arrival.
  const firstIn = d.manual && (!d.scan || d.manual < d.scan) ? d.manual : null;
  const reasons = [
    d.kind ? reasonOf(d.kind, d.note ?? '') : '',
    firstIn ? `Qo'lda kiritildi ${firstIn}${d.manual_note ? `: ${d.manual_note}` : ''}` : '',
  ].filter(Boolean);
  let client: pg.PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    return done('error', explain(err));
  }
  try {
    await client.query('BEGIN READ WRITE');
    if (!d.kind && !firstIn) {
      const r = await client.query('DELETE FROM attendance_adjustments WHERE emp_no = $1 AND day = $2 AND created_by IS NULL', [d.emp_no, day]);
      if (r.rowCount) await client.query('UPDATE config_version SET version = version + 1 WHERE id = 1');
    } else {
      // A row from the Face ID panel keeps its own time when the portal has none, and its
      // status when the portal has no note.
      const r = await client.query(
        `INSERT INTO attendance_adjustments (emp_no, day, status_override, new_first_in, reason, fine_amount, created_by)
         VALUES ($1, $2, $3, $4::time, $5, 0, NULL)
         ON CONFLICT (emp_no, day) DO UPDATE SET
            status_override = CASE WHEN attendance_adjustments.created_by IS NULL OR $6 THEN EXCLUDED.status_override
                                   ELSE attendance_adjustments.status_override END,
            new_first_in = CASE WHEN attendance_adjustments.created_by IS NULL THEN EXCLUDED.new_first_in
                                ELSE COALESCE(EXCLUDED.new_first_in, attendance_adjustments.new_first_in) END,
            reason = EXCLUDED.reason, created_at = now()
         RETURNING id`,
        [d.emp_no, day, d.kind ? OVERRIDE[d.kind] : null, firstIn, reasons.join('; '), d.kind !== null]
      );
      if (!r.rowCount) throw new Error('no row written');
      await client.query('UPDATE config_version SET version = version + 1 WHERE id = 1');
    }
    await client.query('COMMIT');
    return done('sent', null);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return done('error', explain(err));
  } finally {
    client.release();
  }
}

/** Sends one note (by id) to the Face ID system. Never throws; the outcome is stored on the note. */
export async function pushNote(id: number): Promise<void> {
  const n = await queryOne<{ employee_id: number; day: string }>('SELECT employee_id, day::text AS day FROM attendance_notes WHERE id = $1', [id]);
  if (n) await pushDay(n.employee_id, n.day);
}

/** Sends several notes one after another, in the background (never throws). */
export function pushNotesLater(ids: number[]): void {
  if (!ids.length) return;
  void (async () => {
    for (const id of ids) await pushNote(id).catch(() => {});
  })();
}

/** How an approved absence request reads on each of its days. */
const LEAVE_NOTE: Record<string, { kind: NoteKind; note: string }> = {
  annual: { kind: 'leave', note: "Mehnat ta'tili" },
  unpaid: { kind: 'leave', note: "O'z hisobidan ta'til" },
  sick: { kind: 'excused', note: 'Kasallik varaqasi' },
  business_trip: { kind: 'excused', note: 'Xizmat safari' },
};

/**
 * Keeps a leave request's day notes in line with it: approved → one note per working day
 * (a day HR already noted keeps HR's note); anything else → its notes are taken back.
 * The Face ID system gets the same, so its panel and bot show those days as excused.
 */
export async function syncLeaveRequestNotes(leaveRequestId: number): Promise<void> {
  const lr = await queryOne<{ employee_id: number; leave_type: string; status: string; start_date: string | null; end_date: string | null }>(
    `SELECT employee_id, leave_type::text, status::text, start_date::text, end_date::text FROM leave_requests WHERE id = $1`,
    [leaveRequestId]
  );
  const shape = lr ? LEAVE_NOTE[lr.leave_type] : undefined;
  if (lr && shape && lr.status === 'approved' && lr.start_date && lr.end_date) {
    const rows = await query<{ id: number }>(
      `INSERT INTO attendance_notes (employee_id, day, kind, note, leave_request_id)
       SELECT $1, d::date, $2, $3, $4
         FROM generate_series($5::date, $6::date, interval '1 day') d, attendance_settings s
        WHERE extract(isodow FROM d)::int = ANY(s.work_days)
       ON CONFLICT (employee_id, day) DO NOTHING
       RETURNING id`,
      [lr.employee_id, shape.kind, shape.note, leaveRequestId, lr.start_date, lr.end_date]
    );
    pushNotesLater(rows.map((r) => r.id));
    return;
  }
  const gone = await query<{ day: string; employee_id: number }>(
    `DELETE FROM attendance_notes WHERE leave_request_id = $1 RETURNING day::text AS day, employee_id`,
    [leaveRequestId]
  );
  if (gone.length) {
    void (async () => {
      for (const g of gone) await pushDay(g.employee_id, g.day);
    })();
  }
}

/** Retries notes not sent yet; called from the regular Face ID sync. */
export async function pushPendingNotes(limit = 20): Promise<number> {
  if (!config.davomatDatabaseUrl) return 0;
  const rows = await query<{ id: number }>(
    `SELECT id FROM attendance_notes WHERE davomat_state IN ('pending', 'error', 'off') AND day >= current_date - 60
      ORDER BY updated_at LIMIT $1`,
    [limit]
  );
  for (const r of rows) await pushNote(r.id);
  return rows.length;
}
