/**
 * Extra Face ID numbers ("Qo'shimcha Face ID"): a person working for a while at another
 * branch is enrolled on that branch's Hikvision terminal under a number of its own. The
 * Face ID system keys people by branch prefix + terminal number ("P-57"), so that would
 * be a second, separate person. An alias row in the Face ID database
 * (employee_aliases: alias_emp_no -> emp_no) makes its receiver write those scans under the
 * person's main number, so its bot, its web panel and this portal all see one person.
 *
 * Both the portal (employee card, HR) and the Face ID bot (via /api/davomat-bot/alias) add
 * and remove aliases here; the bot picks changes up through config_version.
 */
import type pg from 'pg';
import { writerPool } from './davomatNotes.ts';
import { query, queryOne } from './db.ts';
import { HttpError } from './errors.ts';

export interface FaceAlias {
  alias: string;
  branch: string;
  deviceNo: string;
  createdBy: string | null;
  createdAt: string;
}

export interface FaceBranch {
  name: string;
  prefix: string;
}

function pool(): pg.Pool {
  const p = writerPool();
  if (!p) throw new HttpError(503, 'Face ID (Davomat) tizimi portalga ulanmagan.');
  return p;
}

function explain(err: unknown): never {
  if (err instanceof HttpError) throw err;
  const e = err as { code?: string; message?: string };
  if (e.code === '42P01') throw new HttpError(503, "Face ID tizimida qo'shimcha raqamlar jadvali hali yo'q (Davomat botini qayta ishga tushiring).");
  if (e.code === '42501') throw new HttpError(503, "Face ID tizimiga yozish ruxsati berilmagan.");
  throw new HttpError(503, `Face ID tizimiga ulanib bo'lmadi: ${(e.message ?? String(err)).slice(0, 200)}`);
}

async function withClient<T>(write: boolean, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  let c: pg.PoolClient;
  try {
    c = await pool().connect();
  } catch (err) {
    explain(err);
  }
  try {
    await c.query(write ? 'BEGIN READ WRITE' : 'BEGIN READ ONLY');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    explain(err);
  } finally {
    c.release();
  }
}

/** Same rule as the Face ID receiver: "<prefix>-<number>", or the bare number without a prefix. */
export const aliasKey = (prefix: string, deviceNo: string) => (prefix ? `${prefix}-${deviceNo}` : deviceNo);

export async function faceBranches(): Promise<FaceBranch[]> {
  return withClient(false, async (c) =>
    (await c.query<FaceBranch>(`SELECT name, COALESCE(prefix, '') AS prefix FROM branches ORDER BY sort_order, name`)).rows
  );
}

/** The person's home branch: the one whose prefix their main number carries. */
export function homeBranch(branches: FaceBranch[], empNo: string): string | null {
  const hit = branches.find((b) => b.prefix && empNo.startsWith(`${b.prefix}-`));
  return hit?.name ?? branches.find((b) => !b.prefix)?.name ?? null;
}

export async function listAliases(empNo: string): Promise<FaceAlias[]> {
  return withClient(false, async (c) =>
    (
      await c.query<FaceAlias>(
        `SELECT alias_emp_no AS alias, branch, dev_no AS "deviceNo", created_by AS "createdBy", created_at::text AS "createdAt"
           FROM employee_aliases WHERE emp_no = $1 ORDER BY created_at`,
        [empNo]
      )
    ).rows
  );
}

/** Every alias, for the sync (the table may not exist yet: then none). */
export async function allAliases(c: pg.Pool | pg.PoolClient): Promise<{ alias: string; empNo: string }[]> {
  const t = await c.query<{ t: string | null }>(`SELECT to_regclass('employee_aliases')::text AS t`);
  if (!t.rows[0]?.t) return [];
  return (await c.query<{ alias: string; empNo: string }>(`SELECT alias_emp_no AS alias, emp_no AS "empNo" FROM employee_aliases`)).rows;
}

/** Scans already imported under the alias (before it was set) move to the person here too. */
async function relinkPortal(alias: string, empNo: string) {
  await query(
    `UPDATE attendance_events ev SET employee_id = e.id
       FROM employees e
      WHERE e.device_person_id = $2 AND ev.device_person_id = $1 AND ev.source <> 'manual'
        AND (ev.employee_id IS NULL OR ev.employee_id <> e.id)
        AND NOT EXISTS (SELECT 1 FROM employees o WHERE o.device_person_id = $1)`,
    [alias, empNo]
  );
}

export interface AddAlias {
  empNo: string;
  branch: string;
  deviceNo: string;
  /** The number is already a separate person in the Face ID system: merge them into this one. */
  merge: boolean;
  actor: string;
}

/**
 * Adds an alias. When the number already is a person of its own in the Face ID system
 * (it scanned before the alias was set, and was added automatically), the call is refused
 * with code ALIAS_MERGE and that person's name, unless `merge` confirms it is the same
 * person: then their scans and corrections move to the main number and they are switched off.
 */
export async function addAlias(a: AddAlias): Promise<FaceAlias> {
  const branches = await faceBranches();
  const br = branches.find((b) => b.name === a.branch);
  if (!br) throw new HttpError(400, 'Bunday filial Face ID tizimida yo\'q.');
  const alias = aliasKey(br.prefix, a.deviceNo);
  if (alias === a.empNo) throw new HttpError(400, 'Bu xodimning asosiy Face ID raqami. Boshqa filialdagi raqamni yozing.');
  // The number is on another portal employee's card. Only a card the sync made from the
  // Face ID list by itself (no login) may be merged; a real colleague never is.
  const owner = await queryOne<{ id: number; name: string; imported: boolean; account: boolean }>(
    `SELECT e.id, concat_ws(' ', e.last_name, e.first_name) AS name,
            EXISTS (SELECT 1 FROM audit_log l WHERE l.action = 'import_davomat' AND l.entity = 'employee' AND l.entity_id = e.id::text) AS imported,
            EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id) AS account
       FROM employees e WHERE e.device_person_id = $1`,
    [alias]
  );
  const main = await queryOne<{ id: number }>('SELECT id FROM employees WHERE device_person_id = $1', [a.empNo]);
  if (owner && (!owner.imported || owner.account || owner.id === main?.id)) {
    throw new HttpError(409, `${a.branch} qurilmasidagi ${a.deviceNo}-raqam HR portalda ${owner.name} ga tegishli.`);
  }

  const row = await withClient(true, async (c) => {
    const mainRow = await c.query<{ name: string }>('SELECT name FROM employees WHERE emp_no = $1', [a.empNo]);
    if (!mainRow.rows.length) throw new HttpError(404, 'Bu Face ID raqamli xodim Face ID tizimida topilmadi.');
    const taken = await c.query<{ emp_no: string; name: string | null }>(
      `SELECT a.emp_no, e.name FROM employee_aliases a LEFT JOIN employees e ON e.emp_no = a.emp_no WHERE a.alias_emp_no = $1`,
      [alias]
    );
    if (taken.rows.length) {
      const t = taken.rows[0];
      throw new HttpError(409, t.emp_no === a.empNo ? 'Bu raqam allaqachon shu xodimga biriktirilgan.' : `Bu raqam allaqachon ${t.name ?? t.emp_no} ga biriktirilgan.`);
    }
    if ((await c.query('SELECT 1 FROM employee_aliases WHERE emp_no = $1', [alias])).rows.length)
      throw new HttpError(409, "Bu raqamning o'ziga boshqa qo'shimcha raqamlar biriktirilgan.");

    const other = await c.query<{ name: string; events: string }>(
      `SELECT e.name, (SELECT count(*) FROM attendance WHERE emp_no = e.emp_no)::text AS events FROM employees e WHERE e.emp_no = $1`,
      [alias]
    );
    if (other.rows.length || owner) {
      const o = other.rows[0] ?? { name: owner!.name, events: '0' };
      if (!a.merge) {
        throw new HttpError(
          409,
          `${a.branch} qurilmasidagi ${a.deviceNo}-raqam Face ID tizimida «${o.name}» nomi bilan alohida xodim bo'lib turibdi (${o.events} ta yozuv). ` +
            `U shu xodimning o'zi bo'lsa, birlashtirishni tasdiqlang: yozuvlari shu xodimga o'tadi.`,
          'ALIAS_MERGE'
        );
      }
      const name = mainRow.rows[0].name;
      await c.query('UPDATE attendance SET emp_no = $2, employee_name = $3 WHERE emp_no = $1', [alias, a.empNo, name]);
      // A correction for a day the main number has none of its own moves along; the rest goes.
      await c.query(
        `UPDATE attendance_adjustments x SET emp_no = $2 WHERE x.emp_no = $1
            AND NOT EXISTS (SELECT 1 FROM attendance_adjustments y WHERE y.emp_no = $2 AND y.day = x.day)`,
        [alias, a.empNo]
      );
      await c.query('DELETE FROM attendance_adjustments WHERE emp_no = $1', [alias]);
      if ((await c.query(`SELECT to_regclass('daily_attendance')::text AS t`)).rows[0].t) {
        // Recounted by the Face ID panel's aggregator from the moved scans.
        await c.query('DELETE FROM daily_attendance WHERE emp_no = $1', [alias]);
      }
      await c.query('UPDATE employees SET active = false WHERE emp_no = $1', [alias]);
    }
    const ins = await c.query<FaceAlias>(
      `INSERT INTO employee_aliases (alias_emp_no, emp_no, branch, dev_no, created_by) VALUES ($1, $2, $3, $4, $5)
       RETURNING alias_emp_no AS alias, branch, dev_no AS "deviceNo", created_by AS "createdBy", created_at::text AS "createdAt"`,
      [alias, a.empNo, a.branch, a.deviceNo, a.actor.slice(0, 100)]
    );
    await c.query('UPDATE config_version SET version = version + 1 WHERE id = 1');
    return ins.rows[0];
  });
  if (owner && main) {
    // The card the sync made for the number: its scans go to the person, the card to the archive.
    await query(
      `UPDATE attendance_events SET employee_id = $2, device_person_id = $3 WHERE employee_id = $1 AND source <> 'manual'`,
      [owner.id, main.id, alias]
    );
    await query(
      `UPDATE employees SET device_person_id = NULL, status = 'dismissed', dismissal_date = current_date,
              dismissal_reason = $2, updated_at = now() WHERE id = $1`,
      [owner.id, `Qo'shimcha Face ID: asosiy kartochka bilan birlashtirildi (${a.empNo})`.slice(0, 300)]
    );
  }
  await relinkPortal(alias, a.empNo);
  return row;
}

export async function removeAlias(empNo: string, alias: string): Promise<void> {
  await withClient(true, async (c) => {
    const r = await c.query('DELETE FROM employee_aliases WHERE emp_no = $1 AND alias_emp_no = $2', [empNo, alias]);
    if (!r.rowCount) throw new HttpError(404, "Bu qo'shimcha raqam topilmadi.");
    await c.query('UPDATE config_version SET version = version + 1 WHERE id = 1');
  });
}

/** Run by the sync: scans imported under an alias belong to the person. */
export async function relinkAliases(src: pg.Pool) {
  const list = await allAliases(src);
  for (const a of list) await relinkPortal(a.alias, a.empNo);
}
