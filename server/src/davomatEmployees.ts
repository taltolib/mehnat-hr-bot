/**
 * Creates portal employees from people of the Face ID attendance system. Only what that
 * system knows is copied: name, terminal id and individual hours. Birth date and gender
 * stay empty, the hire date is taken from the first check-in; all of it is flagged in
 * incomplete_fields for HR to complete.
 */
import { query, queryOne, type Db } from './db.ts';

export interface DavomatPersonInput {
  empNo: string;
  name: string;
  workStart: string | null;
  workEnd: string | null;
  /** Date of the first check-in, 'YYYY-MM-DD'; today when the person never scanned. */
  firstSeen: string | null;
}

export interface CreatedEmployee {
  empNo: string;
  employeeId: number;
  lastName: string;
  firstName: string;
}

export interface SkippedPerson {
  empNo: string;
  name: string;
  reason: string;
}

const SURNAME = /(ov|ova|ev|eva|yev|yeva|zoda|iy|aya)$/i;
/** Endings only surnames have; "-zoda" is also a first name ending (Parizoda, Shahzoda). */
const STRONG_SURNAME = /(ov|ova|ev|eva)$/i;

/** "RUSHANA SHERBOYEVA" → "Rushana", "Sherboyeva"; "O'KTAM" → "O'ktam". */
function titleCase(word: string): string {
  const w = word.toLocaleLowerCase('uz');
  return w.charAt(0).toLocaleUpperCase('uz') + w.slice(1);
}

/**
 * Terminals hold names in either order ("Toxirov Sur'at", "Umida Nurmatova").
 * The surname is the word with an Uzbek surname ending; unclear cases are flagged.
 */
export function splitName(full: string): { lastName: string; firstName: string; sure: boolean } {
  const words = full.trim().split(/\s+/).filter(Boolean).map(titleCase);
  if (words.length === 0) return { lastName: '—', firstName: '—', sure: false };
  if (words.length === 1) return { lastName: '—', firstName: words[0].slice(0, 60), sure: false };
  const first = words[0];
  const last = words[words.length - 1];
  let firstIsSurname = SURNAME.test(first);
  let lastIsSurname = SURNAME.test(last);
  if (firstIsSurname && lastIsSurname) {
    firstIsSurname = STRONG_SURNAME.test(first);
    lastIsSurname = STRONG_SURNAME.test(last);
  }
  if (lastIsSurname && !firstIsSurname) {
    return { lastName: words[words.length - 1].slice(0, 60), firstName: words.slice(0, -1).join(' ').slice(0, 60), sure: true };
  }
  return { lastName: words[0].slice(0, 60), firstName: words.slice(1).join(' ').slice(0, 60), sure: firstIsSurname && !lastIsSurname };
}

const validHours = (s: string | null, e: string | null) => Boolean(s && e && e.slice(0, 5) > s.slice(0, 5));

export async function createEmployeesFromDavomat(
  people: DavomatPersonInput[],
  actor: { userId: number | null; username: string },
  today: string,
  db: Db
): Promise<{ created: CreatedEmployee[]; skipped: SkippedPerson[] }> {
  const created: CreatedEmployee[] = [];
  const skipped: SkippedPerson[] = [];
  for (const p of people) {
    const empNo = p.empNo.trim().slice(0, 64);
    if (!empNo) continue;
    const taken = await queryOne<{ name: string }>(
      `SELECT concat_ws(' ', last_name, first_name) AS name FROM employees WHERE device_person_id = $1`,
      [empNo],
      db
    );
    if (taken) {
      skipped.push({ empNo, name: p.name, reason: `allaqachon bor: ${taken.name}` });
      continue;
    }
    const { lastName, firstName, sure } = splitName(p.name);
    const namesake = await queryOne<{ id: number }>(
      `SELECT id FROM employees WHERE lower(last_name) = lower($1) AND lower(first_name) = lower($2) AND status <> 'dismissed'`,
      [lastName, firstName],
      db
    );
    if (namesake) {
      skipped.push({ empNo, name: p.name, reason: "shu ismli xodim bor: Face ID raqamini uning kartasiga yozing" });
      continue;
    }
    const hours = validHours(p.workStart, p.workEnd);
    const incomplete = ['birth_date', 'gender', 'hire_date', ...(sure ? [] : ['name'])];
    const row = await queryOne<{ id: number }>(
      `INSERT INTO employees (last_name, first_name, birth_date, gender, hire_date, device_person_id,
                              work_start, work_end, incomplete_fields)
       VALUES ($1, $2, NULL, NULL, $3, $4, $5, $6, $7) RETURNING id`,
      [lastName, firstName, p.firstSeen && p.firstSeen <= today ? p.firstSeen : today, empNo,
       hours ? p.workStart : null, hours ? p.workEnd : null, incomplete],
      db
    );
    // Check-ins already copied from the terminal belong to the new employee.
    await query('UPDATE attendance_events SET employee_id = $1 WHERE device_person_id = $2 AND employee_id IS NULL', [row!.id, empNo], db);
    await query(
      `INSERT INTO audit_log (user_id, username, action, entity, entity_id, details)
       VALUES ($1, $2, 'import_davomat', 'employee', $3, $4)`,
      [actor.userId, actor.username, String(row!.id), JSON.stringify({ empNo, name: p.name })],
      db
    );
    created.push({ empNo, employeeId: row!.id, lastName, firstName });
  }
  return { created, skipped };
}
