/**
 * Scheduled reminders (spec §8):
 *  - birthdays in 30, 7 and 1 days (to HR) and on the day (to the employee too)
 *  - documents / certificates expiring in 30, 7 and 1 days, and once expired
 *    (to HR and the owner)
 *  - fixed-term employment contracts ending in 30, 7 and 1 days, and on the day (to HR)
 *  - required hiring documents not handed in: to the employee every 3 days, a summary
 *    to HR every week, until uploaded
 * Safe to run any number of times a day: every reminder has a dedupe key.
 */
import { query } from './db.ts';
import { notifyUsers, userOfEmployee, usersWithRole } from './notify.ts';
import { isMissing, requiredDocStatus } from './requiredDocs.ts';

const REMIND_DAYS = [30, 7, 1];

function todayLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function diffDays(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/** Next birthday on or after `today` (Feb 29 → Feb 28 in common years). */
function nextBirthday(birthIso: string, today: string): string {
  const [, m, d] = birthIso.split('-').map(Number);
  const make = (y: number) => {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const day = m === 2 && d === 29 && !leap ? 28 : d;
    return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };
  const y = Number(today.slice(0, 4));
  return diffDays(today, make(y)) >= 0 ? make(y) : make(y + 1);
}

const fmt = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

export async function runReminders(today: string = todayLocal()): Promise<number> {
  let created = 0;
  const hr = await usersWithRole(['hr_admin']);

  // Birthdays
  const emps = await query<{ id: number; name: string; birth_date: string }>(
    `SELECT id, concat_ws(' ', last_name, first_name) AS name, birth_date FROM employees WHERE status <> 'dismissed' AND birth_date IS NOT NULL`
  );
  for (const e of emps) {
    const next = nextBirthday(e.birth_date, today);
    const days = diffDays(today, next);
    if (REMIND_DAYS.includes(days)) {
      created += await notifyUsers(hr, {
        kind: 'birthday',
        title: `${e.name}ning tug'ilgan kuniga ${days} kun qoldi`,
        body: `Tug'ilgan kun: ${fmt(next)}`,
        link: 'dashboard',
        dedupeKey: `bday:${e.id}:${next}:${days}`,
      });
    } else if (days === 0) {
      created += await notifyUsers(hr, {
        kind: 'birthday',
        title: `Bugun ${e.name}ning tug'ilgan kuni`,
        link: 'dashboard',
        dedupeKey: `bday:${e.id}:${next}:0`,
      });
      created += await notifyUsers(await userOfEmployee(e.id), {
        kind: 'birthday',
        title: "Tug'ilgan kuningiz bilan tabriklaymiz!",
        body: "Mehnat jamoasi sizga sog'lik, omad va muvaffaqiyatlar tilaydi.",
        link: 'home',
        dedupeKey: `bday-self:${e.id}:${next}`,
      });
    }
  }

  // Expiring documents and certificates
  const items = await query<{ kind: 'doc' | 'cert'; id: number; employee_id: number; name: string; title: string; expiry: string }>(
    `SELECT 'doc' AS kind, d.id, d.employee_id, concat_ws(' ', e.last_name, e.first_name) AS name, d.title, d.expiry_date::text AS expiry
       FROM hr_documents d JOIN employees e ON e.id = d.employee_id
      WHERE d.expiry_date IS NOT NULL AND d.status <> 'rejected' AND e.status <> 'dismissed'
        AND d.expiry_date BETWEEN $1::date - 30 AND $1::date + 30
     UNION ALL
     SELECT 'cert', c.id, c.employee_id, concat_ws(' ', e.last_name, e.first_name), c.title, c.expiry_date::text
       FROM certificates c JOIN employees e ON e.id = c.employee_id
      WHERE c.expiry_date IS NOT NULL AND c.status <> 'rejected' AND e.status <> 'dismissed'
        AND c.expiry_date BETWEEN $1::date - 30 AND $1::date + 30`,
    [today]
  );
  for (const it of items) {
    const days = diffDays(today, it.expiry);
    const isDoc = it.kind === 'doc';
    const what = isDoc ? 'Hujjat' : 'Sertifikat';
    const link = isDoc ? 'documents' : 'certificates';
    const owner = await userOfEmployee(it.employee_id);
    if (REMIND_DAYS.includes(days)) {
      const key = `${it.kind}:${it.id}:${it.expiry}:${days}`;
      created += await notifyUsers(hr, {
        kind: isDoc ? 'doc_expiry' : 'cert_expiry',
        title: `${what} muddati tugashiga ${days} kun qoldi: ${it.name}`,
        body: `"${it.title}" — amal qilish muddati ${fmt(it.expiry)}`,
        link,
        dedupeKey: key,
      });
      created += await notifyUsers(owner, {
        kind: isDoc ? 'doc_expiry' : 'cert_expiry',
        title: `${what}ingiz muddati tugashiga ${days} kun qoldi`,
        body: `"${it.title}" — ${fmt(it.expiry)}. Yangi nusxasini yuklang.`,
        link,
        dedupeKey: key,
      });
    } else if (days < 0) {
      const key = `${it.kind}:${it.id}:${it.expiry}:expired`;
      created += await notifyUsers(hr, {
        kind: isDoc ? 'doc_expiry' : 'cert_expiry',
        title: `${what} muddati o'tdi: ${it.name}`,
        body: `"${it.title}" — muddati ${fmt(it.expiry)} da tugagan`,
        link,
        dedupeKey: key,
      });
      created += await notifyUsers(owner, {
        kind: isDoc ? 'doc_expiry' : 'cert_expiry',
        title: `${what}ingiz muddati o'tdi`,
        body: `"${it.title}" — ${fmt(it.expiry)}. Yangi nusxasini yuklang.`,
        link,
        dedupeKey: key,
      });
    }
  }
  created += await remindContracts(today, hr);
  created += await remindRequiredDocs(today, hr);
  return created;
}

/** The contract in force of each person is their newest one; a renewal stops the reminders. */
async function remindContracts(today: string, hr: number[]): Promise<number> {
  let created = 0;
  const rows = await query<{ id: number; name: string; number: string; end_date: string }>(
    `SELECT DISTINCT ON (c.employee_id) c.id, concat_ws(' ', e.last_name, e.first_name) AS name,
            c.contract_number AS number, c.end_date::text AS end_date, c.kind
       FROM employment_contracts c JOIN employees e ON e.id = c.employee_id
      WHERE e.status <> 'dismissed'
      ORDER BY c.employee_id, c.start_date DESC, c.id DESC`
  );
  for (const c of rows.filter((r) => r.end_date)) {
    const days = diffDays(today, c.end_date);
    if (!REMIND_DAYS.includes(days) && days !== 0) continue;
    created += await notifyUsers(hr, {
      kind: 'doc_expiry',
      title: days ? `Mehnat shartnomasi tugashiga ${days} kun qoldi: ${c.name}` : `Bugun mehnat shartnomasi tugaydi: ${c.name}`,
      body: `Shartnoma № ${c.number} — ${fmt(c.end_date)}. Uzaytiring yoki yangi shartnoma kiriting.`,
      link: 'employees',
      dedupeKey: `contract:${c.id}:${c.end_date}:${days}`,
    });
  }
  return created;
}

async function remindRequiredDocs(today: string, hr: number[]): Promise<number> {
  let created = 0;
  const day = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
  const all = await requiredDocStatus(null);
  let owing = 0;
  for (const [employeeId, items] of all) {
    const missing = items.filter(isMissing);
    if (!missing.length) continue;
    owing++;
    created += await notifyUsers(await userOfEmployee(employeeId), {
      kind: 'doc_required',
      title: `Topshirilmagan hujjatlar: ${missing.length} ta`,
      body: `HR bo'limiga yuklang: ${missing.map((m) => m.label).join('; ')}`,
      link: 'documents',
      dedupeKey: `reqdocs:${employeeId}:${Math.floor(day / 3)}`,
    });
  }
  if (owing) {
    created += await notifyUsers(hr, {
      kind: 'doc_required',
      title: `${owing} nafar xodimning hujjatlari to'liq emas`,
      body: "Ro'yxat: Hujjatlar bo'limi → «Hujjatlari to'liq bo'lmagan xodimlar».",
      link: 'documents',
      dedupeKey: `reqdocs-hr:${Math.floor((day + 3) / 7)}`,
    });
  }
  return created;
}
