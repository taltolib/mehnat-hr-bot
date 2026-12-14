/**
 * Live sync from the Face ID attendance system, against a throwaway copy of its tables
 * (a second database next to TEST_DATABASE_URL), plus check-ins HR enters by hand.
 *
 *   npm test
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import pg from 'pg';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.LOGIN_RATE_LIMIT ??= '1000';

const fakeUrl = new URL(process.env.TEST_DATABASE_URL);
fakeUrl.pathname = '/davomat_fake';
process.env.DAVOMAT_DATABASE_URL = fakeUrl.toString();
process.env.DAVOMAT_BOT_TOKEN = 'test-bot-token-0123456789abcdef';

const { pool } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { hashPassword } = await import('../src/auth.ts');
const { closeDavomat } = await import('../src/davomat.ts');
const { closeDavomatNotes } = await import('../src/davomatNotes.ts');

let app: Awaited<ReturnType<typeof buildApp>>;
let fake: pg.Pool;
const PW = 'Parol1234';
const ids: Record<string, number> = {};
const DAY = '2026-11-02'; // a Monday

class Client {
  cookie = '';
  async req(method: string, url: string, body?: unknown) {
    const res = await app.inject({
      method: method as 'GET',
      url,
      payload: body === undefined ? undefined : (body as object),
      headers: this.cookie ? { cookie: this.cookie } : {},
    });
    const set = res.headers['set-cookie'];
    if (set) this.cookie = String(Array.isArray(set) ? set[0] : set).split(';')[0];
    return { status: res.statusCode, body: res.body ? res.json() : null };
  }
  get = (url: string) => this.req('GET', url);
  post = (url: string, body: unknown = {}) => this.req('POST', url, body);
  del = (url: string) => this.req('DELETE', url);
}

async function login(username: string) {
  const c = new Client();
  const r = await c.post('/api/auth/login', { username, password: PW });
  assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.body)}`);
  return c;
}

let hr: Client;
const sync = async () => {
  const r = await hr.post('/api/attendance/davomat/sync');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { people: number; imported: number; matched: number; created: number };
};
const person = async (empNo: string) =>
  (await hr.get('/api/attendance/davomat')).body.people.find((p: { empNo: string }) => p.empNo === empNo);
const dayOf = async (employeeId: number, date = DAY) =>
  (await hr.get(`/api/attendance/daily?date=${date}`)).body.items.find((i: { employeeId: number }) => i.employeeId === employeeId);
const scan = (empNo: string | null, name: string, at: string, type = 'checkIn') =>
  fake.query('INSERT INTO attendance (emp_no, employee_name, event_type, event_time) VALUES ($1, $2, $3, $4)', [empNo, name, type, at]);

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await pool.query('DROP DATABASE IF EXISTS davomat_fake WITH (FORCE)');
  await pool.query('CREATE DATABASE davomat_fake');
  // Like the real login, everything is read-only unless a transaction asks to write; the test's own
  // pool (standing in for the Face ID system) opts out.
  await pool.query('ALTER DATABASE davomat_fake SET default_transaction_read_only = on');
  fake = new pg.Pool({ connectionString: fakeUrl.toString(), max: 2, options: '-c default_transaction_read_only=off' });
  // Dropping the database at the end ends its connections; that is expected, not a failure.
  fake.on('error', () => {});
  // The columns we read, as in ~/ser/face_id_terminal/schema.sql.
  await fake.query(`
    CREATE TABLE employees (emp_no text PRIMARY KEY, name text NOT NULL, work_start time NOT NULL DEFAULT '09:00',
                            work_end time NOT NULL DEFAULT '18:00', active boolean NOT NULL DEFAULT true, department text);
    CREATE TABLE attendance (id serial PRIMARY KEY, emp_no text, employee_name text, event_type text,
                             event_time timestamp, late_minutes int DEFAULT 0, serial_no bigint, device text);
    INSERT INTO employees (emp_no, name, work_start, work_end) VALUES
      ('S001', 'Aliyev Vali', '09:00', '18:00'),
      ('S002', 'Karimova Nodira', '08:00', '17:00'),
      ('S003', 'Boboyev Test', '08:00', '17:00');
    -- Corrections made in its web panel (~/ser/face_id_terminal/schema.sql) and its recount trigger.
    CREATE TABLE attendance_adjustments (id bigserial PRIMARY KEY, emp_no text NOT NULL REFERENCES employees(emp_no) ON DELETE CASCADE,
                                         day date NOT NULL, status_override text, new_first_in time, reason text,
                                         fine_amount numeric(12,2) DEFAULT 0, created_by bigint,
                                         created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (emp_no, day));
    CREATE TABLE config_version (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), version bigint NOT NULL DEFAULT 1);
    INSERT INTO config_version VALUES (1, 1);`);

  await migrate(() => {});
  app = await buildApp({ logger: false });
  await pool.query(
    `INSERT INTO users (username, password_hash, role, must_change_password) VALUES ('hradmin', $1, 'hr_admin', false)`,
    [await hashPassword(PW)]
  );
  hr = await login('hradmin');
  const make = async (key: string, lastName: string, firstName: string, extra: Record<string, unknown> = {}) => {
    const r = await hr.post('/api/employees', {
      lastName, firstName, birthDate: '1990-05-10', gender: 'male', hireDate: '2020-01-15',
      account: { username: key, password: PW, role: 'employee' },
      ...extra,
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids[key] = r.body.id;
  };
  await make('vali', 'Aliyev', 'Vali');
  await make('nodira', 'Karimova', 'Nodira');
  await make('bob', 'Boboyev', 'Test', { devicePersonId: 'OTHER-9' });
  await pool.query('UPDATE users SET must_change_password = false');

  await scan('S001', 'Aliyev Vali', `${DAY} 08:50:00`);
  await scan('S001', 'Aliyev Vali', `${DAY} 18:05:00`, 'checkOut');
  await scan('S002', 'Karimova Nodira', `${DAY} 08:20:00`);
  await scan('S003', 'Boboyev Test', `${DAY} 07:55:00`);
});

after(async () => {
  await app.close();
  await closeDavomat();
  await closeDavomatNotes();
  await fake.end();
  await pool.query('DROP DATABASE IF EXISTS davomat_fake WITH (FORCE)');
  await pool.end();
});

describe('live sync from the Face ID system', () => {
  test('reads the roster and every check-in once', async () => {
    const r = await sync();
    assert.equal(r.people, 3);
    assert.equal(r.created, 0, 'namesakes of employees are left for HR');
    assert.equal(r.imported, 4);
    const again = await sync();
    assert.equal(again.imported, 0, 'a second run adds nothing');
    const n = await pool.query("SELECT count(*)::int AS n FROM attendance_events WHERE source = 'davomat'");
    assert.equal(n.rows[0].n, 4);
  });

  test('a name match is only a suggestion; another terminal id on the card blocks it', async () => {
    const vali = await person('S001');
    assert.equal(vali.employeeId, null);
    assert.equal(vali.suggestedEmployeeId, ids.vali);
    // Boboyev's card carries a different terminal id: same name, different person.
    const ev = await pool.query("SELECT employee_id FROM attendance_events WHERE device_person_id = 'S003'");
    assert.equal(ev.rows[0].employee_id, null);
  });

  test('linking attaches past check-ins and uses the individual hours', async () => {
    const r = await hr.post('/api/attendance/davomat/link', { empNo: 'S001', employeeId: ids.vali });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.linked, 2);
    const d = await dayOf(ids.vali);
    // 08:50 is late by the company schedule (08:00) but on time for his 09:00 start.
    assert.equal(d.status, 'present');
    assert.equal(d.firstIn, '08:50');
    assert.equal(d.lastOut, '18:05');
    const emp = await pool.query('SELECT device_person_id, work_start::text FROM employees WHERE id = $1', [ids.vali]);
    assert.deepEqual(emp.rows[0], { device_person_id: 'S001', work_start: '09:00:00' });

    // The cabinet of the employee shows the same day.
    const vali = await login('vali');
    const month = await vali.get(`/api/attendance/employee/${ids.vali}?month=${DAY.slice(0, 7)}`);
    assert.equal(month.body.days.find((x: { date: string }) => x.date === DAY).firstIn, '08:50');
  });

  test('one terminal id, one employee', async () => {
    const r = await hr.post('/api/attendance/davomat/link', { empNo: 'S001', employeeId: ids.nodira });
    assert.equal(r.status, 409);
    const other = await hr.post('/api/attendance/davomat/link', { empNo: 'S003', employeeId: ids.bob });
    assert.equal(other.status, 409, 'card already has another terminal id');
  });

  test('new check-ins of a linked person arrive matched; schedule changes follow', async () => {
    await scan('S001', 'Aliyev Vali', '2026-11-03 09:20:00');
    await fake.query("UPDATE employees SET work_start = '10:00', work_end = '19:00' WHERE emp_no = 'S001'");
    const r = await sync();
    assert.equal(r.imported, 1);
    assert.equal(r.matched, 1);
    const d = await dayOf(ids.vali, '2026-11-03');
    assert.equal(d.status, 'present', '09:20 is on time for the new 10:00 start');
  });

  test('a person given the id on the employee card is picked up by the next sync', async () => {
    const r = await hr.req('PATCH', `/api/employees/${ids.nodira}`, { devicePersonId: 'S002' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await sync();
    const d = await dayOf(ids.nodira);
    assert.equal(d.firstIn, '08:20');
    assert.equal(d.status, 'late', '08:20 against her 08:00 start, beyond the 10-minute grace');
  });

  test('people of the live system are not listed among unmatched Excel names', async () => {
    const r = await hr.get('/api/attendance/unmatched');
    assert.equal(r.body.some((u: { devicePersonId: string }) => u.devicePersonId === 'S003'), false);
  });

  test('their table restored from a backup: read again without duplicates', async () => {
    await fake.query('TRUNCATE attendance RESTART IDENTITY');
    await scan('S001', 'Aliyev Vali', `${DAY} 08:50:00`);
    await scan('S002', 'Karimova Nodira', '2026-11-04 08:01:00');
    const r = await sync();
    assert.equal(r.imported, 1, 'only the row not seen before');
  });

  test('unlinking detaches check-ins and the individual hours', async () => {
    const r = await hr.post('/api/attendance/davomat/link', { empNo: 'S001', employeeId: null });
    assert.equal(r.status, 200);
    const emp = await pool.query('SELECT device_person_id, work_start FROM employees WHERE id = $1', [ids.vali]);
    assert.deepEqual(emp.rows[0], { device_person_id: null, work_start: null });
    assert.equal((await dayOf(ids.vali)).firstIn, null);
  });

  test('a broken connection is reported, not hidden', async () => {
    await fake.query('ALTER TABLE attendance RENAME TO attendance_moved');
    const r = await hr.post('/api/attendance/davomat/sync');
    assert.equal(r.status, 502);
    const s = (await hr.get('/api/attendance/davomat')).body;
    assert.match(s.lastError, /attendance/);
    await fake.query('ALTER TABLE attendance_moved RENAME TO attendance');
    await sync();
    assert.equal((await hr.get('/api/attendance/davomat')).body.lastError, null);
  });

  test('only HR sees and runs the sync', async () => {
    const vali = await login('vali');
    assert.equal((await vali.get('/api/attendance/davomat')).status, 403);
    assert.equal((await vali.post('/api/attendance/davomat/sync')).status, 403);
    assert.equal((await vali.post('/api/attendance/davomat/link', { empNo: 'S001', employeeId: ids.vali })).status, 403);
  });

  test('the sync never writes to their database', async () => {
    const before = await fake.query('SELECT count(*)::int AS n FROM attendance');
    await sync();
    const afterRun = await fake.query('SELECT count(*)::int AS n FROM attendance');
    assert.equal(afterRun.rows[0].n, before.rows[0].n);
  });
});

describe('check-ins entered by HR', () => {
  test('HR adds a missed check-in with a reason; it counts for the day', async () => {
    const r = await hr.post('/api/attendance/manual', { employeeId: ids.bob, date: '2026-11-05', time: '07:58', note: 'Terminal ishlamadi' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const d = await dayOf(ids.bob, '2026-11-05');
    assert.equal(d.firstIn, '07:58');
    assert.equal(d.status, 'present');
    const list = await hr.get('/api/attendance/manual?date=2026-11-05');
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].note, 'Terminal ishlamadi');
    assert.equal(list.body[0].createdBy, 'hradmin');
  });

  test('the same minute twice, a future time and a missing reason are refused', async () => {
    const dup = await hr.post('/api/attendance/manual', { employeeId: ids.bob, date: '2026-11-05', time: '07:58', note: 'Yana bir bor' });
    assert.equal(dup.status, 409);
    const future = await hr.post('/api/attendance/manual', { employeeId: ids.bob, date: '2099-01-01', time: '08:00', note: 'Kelajak' });
    assert.equal(future.status, 400);
    const noNote = await hr.post('/api/attendance/manual', { employeeId: ids.bob, date: '2026-11-05', time: '09:00', note: '' });
    assert.equal(noNote.status, 400);
  });

  test('employees cannot enter times; HR can delete only hand-entered ones', async () => {
    const bob = await login('bob');
    const r = await bob.post('/api/attendance/manual', { employeeId: ids.bob, date: '2026-11-05', time: '08:00', note: 'Men keldim' });
    assert.equal(r.status, 403);

    const synced = await pool.query("SELECT id FROM attendance_events WHERE source = 'davomat' LIMIT 1");
    assert.equal((await hr.del(`/api/attendance/manual/${synced.rows[0].id}`)).status, 404, 'terminal rows cannot be deleted');

    const list = await hr.get('/api/attendance/manual?date=2026-11-05');
    assert.equal((await hr.del(`/api/attendance/manual/${list.body[0].id}`)).status, 200);
    assert.equal((await dayOf(ids.bob, '2026-11-05')).firstIn, null);
    const log = await pool.query("SELECT action FROM audit_log WHERE entity = 'attendance' ORDER BY id");
    assert.ok(log.rows.some((x: { action: string }) => x.action === 'manual_checkin'));
    assert.ok(log.rows.some((x: { action: string }) => x.action === 'delete_manual_checkin'));
  });
});

describe('day notes by HR', () => {
  const NDAY = '2026-11-06'; // a Friday nobody scanned on
  const adj = async (empNo: string, day = NDAY) =>
    (await fake.query('SELECT status_override, reason, created_by FROM attendance_adjustments WHERE emp_no = $1 AND day = $2', [empNo, day])).rows[0];
  const version = async () => Number((await fake.query('SELECT version FROM config_version')).rows[0].version);

  test('Sababli kelmadi: the day reads excused with the note, and the Face ID system gets it', async () => {
    const link = await hr.post('/api/attendance/davomat/link', { empNo: 'S001', employeeId: ids.vali });
    assert.equal(link.status, 200, JSON.stringify(link.body));
    assert.equal((await dayOf(ids.vali, NDAY)).status, 'absent');
    const v0 = await version();
    const r = await hr.req('PUT', '/api/attendance/notes', { employeeId: ids.vali, date: NDAY, kind: 'excused', note: 'Shifokorda' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.davomatState, 'sent', JSON.stringify(r.body));
    const d = await dayOf(ids.vali, NDAY);
    assert.equal(d.status, 'excused');
    assert.equal(d.note, 'Shifokorda');
    assert.deepEqual(await adj('S001'), { status_override: 'leave', reason: 'Sababli kelmadi: Shifokorda', created_by: null });
    assert.equal(await version(), v0 + 1, 'its scheduler is told to recount');

    const month = await hr.get(`/api/attendance/employee/${ids.vali}?month=2026-11`);
    assert.equal(month.body.totals.excused, 1);
    assert.equal(month.body.days.find((x: { date: string }) => x.date === NDAY).note, 'Shifokorda');
  });

  test("saving again replaces the note: Ta'tilda, then a comment only", async () => {
    await hr.req('PUT', '/api/attendance/notes', { employeeId: ids.vali, date: NDAY, kind: 'leave', note: '' });
    assert.equal((await dayOf(ids.vali, NDAY)).status, 'leave');
    assert.equal((await adj('S001')).reason, "Ta'tilda");

    const r = await hr.req('PUT', '/api/attendance/notes', { employeeId: ids.vali, date: NDAY, kind: 'note', note: 'Ogohlantirildi' });
    assert.equal(r.status, 200);
    const d = await dayOf(ids.vali, NDAY);
    assert.equal(d.status, 'absent', 'a comment does not change the status');
    assert.equal(d.note, 'Ogohlantirildi');
    assert.deepEqual(await adj('S001'), { status_override: null, reason: 'Ogohlantirildi', created_by: null });
    const list = await hr.get(`/api/attendance/notes?date=${NDAY}`);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].createdBy, 'hradmin');
  });

  test("a day already corrected in the Face ID panel takes HR's status and reason, keeping its time; unlinked people stay in the portal", async () => {
    await fake.query(
      "INSERT INTO attendance_adjustments (emp_no, day, status_override, new_first_in, reason, fine_amount, created_by) VALUES ('S002', $1, 'leave', '08:10', '', 5000, 7)",
      [NDAY]
    );
    const r = await hr.req('PUT', '/api/attendance/notes', { employeeId: ids.nodira, date: NDAY, kind: 'excused', note: 'Kasal' });
    assert.equal(r.status, 200);
    assert.equal(r.body.davomatState, 'sent', JSON.stringify(r.body));
    assert.deepEqual(await adj('S002'), { status_override: 'leave', reason: 'Sababli kelmadi: Kasal', created_by: 7 });
    const kept = (await fake.query("SELECT new_first_in::text AS t, fine_amount::int AS f FROM attendance_adjustments WHERE emp_no = 'S002'")).rows[0];
    assert.deepEqual(kept, { t: '08:10:00', f: 5000 });
    assert.equal((await dayOf(ids.nodira, NDAY)).status, 'excused');

    const b = await hr.req('PUT', '/api/attendance/notes', { employeeId: ids.bob, date: NDAY, kind: 'excused', note: '' });
    assert.equal(b.body.davomatState, 'error', 'bob carries a terminal id the Face ID system does not know');
  });

  test('deleting takes back only what the portal wrote; a comment-only note needs text; employees cannot', async () => {
    const list = (await hr.get(`/api/attendance/notes?date=${NDAY}`)).body as { id: number; employeeId: number }[];
    for (const n of list) assert.equal((await hr.del(`/api/attendance/notes/${n.id}`)).status, 200);
    assert.equal(await adj('S001'), undefined);
    assert.equal((await adj('S002')).created_by, 7, "the panel's own row stays");
    assert.equal((await dayOf(ids.vali, NDAY)).status, 'absent');

    const empty = await hr.req('PUT', '/api/attendance/notes', { employeeId: ids.vali, date: NDAY, kind: 'note', note: '' });
    assert.equal(empty.status, 400);
    const bob = await login('bob');
    const own = await bob.req('PUT', '/api/attendance/notes', { employeeId: ids.bob, date: NDAY, kind: 'excused', note: 'Men' });
    assert.equal(own.status, 403);
    const log = await pool.query("SELECT action FROM audit_log WHERE entity = 'attendance' AND action LIKE '%attendance_note'");
    assert.ok(log.rows.length >= 2);
  });

  /** Background sends: wait until the Face ID system has `n` rows for this person in [from, to]. */
  const waitRows = async (empNo: string, from: string, to: string, n: number) => {
    let rows: { day: string; reason: string }[] = [];
    for (let i = 0; i < 40; i++) {
      rows = (await fake.query(
        "SELECT day::text AS day, reason FROM attendance_adjustments WHERE emp_no = $1 AND day BETWEEN $2 AND $3 ORDER BY day",
        [empNo, from, to]
      )).rows;
      if (rows.length === n) return rows;
      await new Promise((r) => setTimeout(r, 100));
    }
    return rows;
  };

  test('several days at once: every working day in the range, days off skipped', async () => {
    const r = await hr.req('PUT', '/api/attendance/notes', {
      employeeId: ids.vali, date: '2026-11-09', dateTo: '2026-11-15', kind: 'excused', note: 'Kasal',
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.days, 5, 'Mon-Fri; Saturday and Sunday are days off');
    assert.equal((await dayOf(ids.vali, '2026-11-12')).status, 'excused');
    const rows = await waitRows('S001', '2026-11-09', '2026-11-15', 5);
    assert.equal(rows.length, 5);
    assert.ok(rows.every((x) => x.reason === 'Sababli kelmadi: Kasal'));

    const back = await hr.req('PUT', '/api/attendance/notes', { employeeId: ids.vali, date: '2026-11-10', dateTo: '2026-11-09', kind: 'excused', note: '' });
    assert.equal(back.status, 400);
  });

  test('an approved leave request marks its working days and reaches the Face ID system; rejecting takes them back', async () => {
    const lr = await hr.post('/api/leave-requests', {
      employeeId: ids.nodira, leaveType: 'sick', startDate: '2026-11-16', endDate: '2026-11-22', reason: 'Kasallik varaqasi',
    });
    assert.equal(lr.status, 201, JSON.stringify(lr.body));
    assert.equal((await fake.query("SELECT count(*)::int AS n FROM attendance_adjustments WHERE emp_no = 'S002' AND day >= '2026-11-16'")).rows[0].n, 0, 'nothing before approval');

    assert.equal((await hr.post(`/api/leave-requests/${lr.body.id}/review`, { status: 'approved' })).status, 200);
    const rows = await waitRows('S002', '2026-11-16', '2026-11-22', 5);
    assert.equal(rows.length, 5);
    assert.ok(rows.every((x) => x.reason === 'Sababli kelmadi: Kasallik varaqasi'));
    const notes = await hr.get('/api/attendance/notes?date=2026-11-18');
    const n = notes.body.find((x: { employeeId: number }) => x.employeeId === ids.nodira);
    assert.equal(n.leaveRequestId, lr.body.id);

    assert.equal((await hr.post(`/api/leave-requests/${lr.body.id}/review`, { status: 'rejected' })).status, 200);
    assert.equal((await waitRows('S002', '2026-11-16', '2026-11-22', 0)).length, 0);
    assert.equal((await hr.get('/api/attendance/notes?date=2026-11-18')).body.some((x: { employeeId: number }) => x.employeeId === ids.nodira), false);
  });
});

describe("the Face ID system's Telegram bot (Davomatni boshqarish)", () => {
  const TOKEN = 'test-bot-token-0123456789abcdef';
  const bot = async (method: string, url: string, body?: unknown, headers: Record<string, string> = { 'x-bot-token': TOKEN }) => {
    const res = await app.inject({ method: method as 'GET', url, payload: body as object | undefined, headers });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };
  const row = async (empNo: string, day: string) =>
    (await fake.query(
      "SELECT status_override, to_char(new_first_in, 'HH24:MI') AS first_in, reason, created_by FROM attendance_adjustments WHERE emp_no = $1 AND day = $2",
      [empNo, day]
    )).rows[0];
  const MDAY = '2026-10-27'; // a Tuesday

  test('needs the token, and is refused through the public proxy', async () => {
    assert.equal((await bot('GET', '/api/davomat-bot/day?empNo=S001', undefined, {})).status, 401);
    assert.equal((await bot('GET', '/api/davomat-bot/day?empNo=S001', undefined, { 'x-bot-token': 'wrong-token-0123456789abcdef00' })).status, 401);
    assert.equal((await bot('GET', '/api/davomat-bot/day?empNo=S001', undefined, { 'x-bot-token': TOKEN, 'x-forwarded-for': '1.2.3.4' })).status, 404);
    assert.equal((await bot('GET', '/api/davomat-bot/day?empNo=NOPE')).status, 404);
  });

  test('an arrival time entered from the bot is in the portal and reaches the Face ID system; removing takes it back', async () => {
    assert.equal((await hr.post('/api/attendance/davomat/link', { empNo: 'S001', employeeId: ids.vali })).status, 200);
    const r = await bot('POST', '/api/davomat-bot/manual', { empNo: 'S001', date: MDAY, time: '09:05', note: 'Karta ishlamadi', actor: 'Ali' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.manual[0].time, '09:05');
    assert.equal(r.body.manual[0].by, 'Davomat bot: Ali');
    assert.notEqual((await dayOf(ids.vali, MDAY)).status, 'absent');
    let x: Record<string, unknown> | undefined;
    for (let i = 0; i < 40 && !(x = await row('S001', MDAY)); i++) await new Promise((res) => setTimeout(res, 100));
    assert.deepEqual(x, { status_override: null, first_in: '09:05', reason: "Qo'lda kiritildi 09:05: Karta ishlamadi", created_by: null });
    const list = (await hr.get(`/api/attendance/manual?date=${MDAY}`)).body;
    assert.equal(list[0].createdBy, 'Davomat bot: Ali');

    // A mark on the same day keeps the time; taking the time off keeps the mark.
    const n = await bot('PUT', '/api/davomat-bot/note', { empNo: 'S001', date: MDAY, kind: 'excused', note: 'Shifokorda', actor: 'Ali' });
    assert.equal(n.status, 200, JSON.stringify(n.body));
    assert.deepEqual(await row('S001', MDAY), {
      status_override: 'leave', first_in: '09:05', reason: "Sababli kelmadi: Shifokorda; Qo'lda kiritildi 09:05: Karta ishlamadi", created_by: null,
    });
    assert.equal((await bot('DELETE', '/api/davomat-bot/manual', { empNo: 'S001', date: MDAY, actor: 'Ali' })).status, 200);
    for (let i = 0; i < 40 && (await row('S001', MDAY))?.first_in; i++) await new Promise((res) => setTimeout(res, 100));
    assert.deepEqual(await row('S001', MDAY), { status_override: 'leave', first_in: null, reason: 'Sababli kelmadi: Shifokorda', created_by: null });
    const off = await bot('DELETE', '/api/davomat-bot/note', { empNo: 'S001', date: MDAY, actor: 'Ali' });
    assert.equal(off.status, 200);
    assert.equal(off.body.note, null);
    assert.equal(await row('S001', MDAY), undefined);
  });

  test('a scan earlier than the hand-entered time stays the arrival', async () => {
    await scan('S001', 'Aliyev Vali', '2026-10-28 08:40:00');
    await sync();
    await bot('POST', '/api/davomat-bot/manual', { empNo: 'S001', date: '2026-10-28', time: '09:30', note: 'Qayta kirdi', actor: 'Ali' });
    await new Promise((res) => setTimeout(res, 500));
    assert.equal(await row('S001', '2026-10-28'), undefined, 'nothing to correct');
  });

  test('leave from the bot covers the working days up to the date', async () => {
    const r = await bot('PUT', '/api/davomat-bot/note', { empNo: 'S001', date: '2026-10-19', dateTo: '2026-10-25', kind: 'leave', note: "Mehnat ta'tili", actor: 'Ali' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.days, 5);
    assert.equal((await dayOf(ids.vali, '2026-10-21')).status, 'leave');
    let n = 0;
    for (let i = 0; i < 40 && n < 5; i++) {
      n = (await fake.query("SELECT count(*)::int AS n FROM attendance_adjustments WHERE emp_no = 'S001' AND day BETWEEN '2026-10-19' AND '2026-10-25'")).rows[0].n;
      if (n < 5) await new Promise((res) => setTimeout(res, 100));
    }
    assert.equal(n, 5);
    const notes = (await hr.get('/api/attendance/notes?date=2026-10-21')).body;
    assert.equal(notes.find((x: { employeeId: number }) => x.employeeId === ids.vali).createdBy, 'Davomat bot: Ali');
  });
});

describe('employees created from the Face ID system', () => {
  test('names are split by the surname ending, unclear ones are flagged', async () => {
    const { splitName } = await import('../src/davomatEmployees.ts');
    assert.deepEqual(splitName("Toxirov Sur'at"), { lastName: 'Toxirov', firstName: "Sur'at", sure: true });
    assert.deepEqual(splitName('Otamurod Azimzoda'), { lastName: 'Azimzoda', firstName: 'Otamurod', sure: true });
    assert.deepEqual(splitName('RUSHANA SHERBOYEVA'), { lastName: 'Sherboyeva', firstName: 'Rushana', sure: true });
    assert.deepEqual(splitName("O'KTAM BAXRIYEV"), { lastName: 'Baxriyev', firstName: "O'ktam", sure: true });
    assert.deepEqual(splitName('Parizoda Amonova'), { lastName: 'Amonova', firstName: 'Parizoda', sure: true });
    assert.equal(splitName('Mehribon').sure, false);
    assert.equal(splitName('Mehribon').lastName, '—');
  });

  let created: { s4: number; s5: number };
  test('HR creates employees for new people: hours, terminal id and first check-in come along', async () => {
    await fake.query(`INSERT INTO employees (emp_no, name, work_start, work_end) VALUES
      ('S004', 'RUSHANA SHERBOYEVA', '08:30', '16:00'), ('S005', 'Mehribon', '08:00', '17:00')`);
    await scan('S004', 'RUSHANA SHERBOYEVA', '2026-10-01 08:25:00');
    await scan('S004', 'RUSHANA SHERBOYEVA', `${DAY} 08:45:00`);
    // New active people become employees on the next sync by themselves.
    const synced = await sync();
    assert.equal(synced.created, 2);
    const r = await hr.post('/api/attendance/davomat/create', { empNos: ['S004', 'S005', 'S002'] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.created, 0, 'nobody twice');
    assert.equal(r.body.skipped.length, 3);
    const rows = (await pool.query("SELECT id, device_person_id FROM employees WHERE device_person_id IN ('S004', 'S005')")).rows;
    created = {
      s4: rows.find((x: { device_person_id: string }) => x.device_person_id === 'S004').id,
      s5: rows.find((x: { device_person_id: string }) => x.device_person_id === 'S005').id,
    };

    const e = (await hr.get(`/api/employees/${created.s4}`)).body;
    assert.equal(e.lastName, 'Sherboyeva');
    assert.equal(e.firstName, 'Rushana');
    assert.equal(e.birthDate, null);
    assert.equal(e.gender, null);
    assert.equal(e.hireDate, '2026-10-01');
    assert.deepEqual(e.incompleteFields, ['birth_date', 'gender', 'hire_date']);
    assert.ok((await hr.get(`/api/employees/${created.s5}`)).body.incompleteFields.includes('name'));

    const d = await dayOf(created.s4);
    assert.equal(d.firstIn, '08:45');
    assert.equal(d.status, 'late', '08:45 against her own 08:30 start, beyond the 10-minute grace');
    const again = await hr.post('/api/attendance/davomat/create', { empNos: ['S004'] });
    assert.equal(again.body.created, 0, 'running twice adds nobody');
  });

  test('the rest of the portal copes with an empty birth date and gender', async () => {
    const list = await hr.get('/api/employees');
    assert.equal(list.status, 200);
    const { runReminders } = await import('../src/reminders.ts');
    await runReminders(DAY);
    // Every report, in both formats, with these profiles inside.
    const types = (await hr.get('/api/reports')).body.map((t: { type: string }) => t.type);
    assert.ok(types.length > 0);
    for (const t of types) {
      for (const format of ['xlsx', 'pdf']) {
        const res = await app.inject({
          method: 'GET',
          url: `/api/reports/${t}?format=${format}&month=2026-11&from=2020-01-01&to=2026-12-31&days=400`,
          headers: { cookie: hr.cookie },
        });
        assert.equal(res.statusCode, 200, `${t}.${format}: ${res.body.slice(0, 200)}`);
      }
    }
  });

  test('a normal new employee still needs birth date and gender', async () => {
    const r = await hr.post('/api/employees', { lastName: 'Yangi', firstName: 'Xodim', hireDate: '2026-01-10' });
    assert.equal(r.status, 400);
    const sneaky = await pool
      .query("UPDATE employees SET birth_date = NULL WHERE id = $1", [ids.vali])
      .then(() => 'ok', (err: Error) => err.message);
    assert.match(sneaky, /employees_birth_date_known/);
  });

  test('flags go away as HR fills the fields in, not when saving other things', async () => {
    let r = await hr.req('PATCH', `/api/employees/${created.s4}`, { hireDate: '2026-10-01', phone: '+998901234567' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.incompleteFields.includes('hire_date'), 'same guessed date: still to check');
    r = await hr.req('PATCH', `/api/employees/${created.s4}`, { birthDate: '1998-04-12', gender: 'female', hireDate: '2025-06-01' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.incompleteFields, []);
    assert.equal(r.body.gender, 'female');
  });

  test('only HR creates employees from the terminal list', async () => {
    const vali = await login('vali');
    assert.equal((await vali.post('/api/attendance/davomat/create', { empNos: ['S005'] })).status, 403);
  });
});

describe('extra Face ID numbers (another branch terminal)', () => {
  const TOKEN = 'test-bot-token-0123456789abcdef';
  const bot = async (method: string, url: string, body?: unknown) => {
    const res = await app.inject({ method: method as 'GET', url, payload: body as object | undefined, headers: { 'x-bot-token': TOKEN } });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };
  const version = async () => Number((await fake.query('SELECT version FROM config_version WHERE id = 1')).rows[0].version);
  const url = () => `/api/employees/${ids.nodira}/face-aliases`;

  before(async () => {
    // As created by the Face ID bot (telegram_bot/main.py, init_db).
    await fake.query(`
      CREATE TABLE IF NOT EXISTS branches (name text PRIMARY KEY, prefix text NOT NULL DEFAULT '', sort_order int NOT NULL DEFAULT 0);
      INSERT INTO branches VALUES ('Samarqand', '', 0), ('Urgut ofis', 'U', 1), ('Pastdarg''om', 'P', 2), ('Ko''chmas Mulk', 'KM', 3)
        ON CONFLICT DO NOTHING;
      CREATE TABLE IF NOT EXISTS employee_aliases (
        alias_emp_no text PRIMARY KEY, emp_no text NOT NULL REFERENCES employees(emp_no) ON DELETE CASCADE,
        branch text NOT NULL, dev_no text NOT NULL, created_by text, created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (alias_emp_no <> emp_no));`);
    const r = await hr.req('PATCH', `/api/employees/${ids.nodira}`, { devicePersonId: 'S002' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  test('HR adds a number of another branch terminal; the Face ID system gets it and reloads', async () => {
    const info = await hr.get(url());
    assert.equal(info.status, 200, JSON.stringify(info.body));
    assert.equal(info.body.empNo, 'S002');
    assert.equal(info.body.homeBranch, 'Samarqand');
    assert.equal(info.body.branches.length, 4);
    const v0 = await version();
    const r = await hr.post(url(), { branch: "Pastdarg'om", deviceNo: '57' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.alias, 'P-57');
    const row = (await fake.query("SELECT emp_no, dev_no, created_by FROM employee_aliases WHERE alias_emp_no = 'P-57'")).rows[0];
    assert.deepEqual(row, { emp_no: 'S002', dev_no: '57', created_by: 'HR portal: hradmin' });
    assert.ok((await version()) > v0, 'the bot reloads its caches');
    assert.equal((await hr.get(url())).body.aliases.length, 1);
  });

  test('the same number twice, the main number itself and a bad number are refused', async () => {
    assert.equal((await hr.post(url(), { branch: "Pastdarg'om", deviceNo: '57' })).status, 409);
    assert.equal((await hr.post(url(), { branch: 'Samarqand', deviceNo: 'S002' })).status, 400);
    assert.equal((await hr.post(url(), { branch: "Pastdarg'om", deviceNo: '5 7' })).status, 400);
    assert.equal((await hr.post(url(), { branch: 'Yo\'q filial', deviceNo: '1' })).status, 400);
    // A number on a real colleague's card is never taken.
    assert.equal((await hr.post(url(), { branch: 'Samarqand', deviceNo: 'OTHER-9' })).status, 400);
  });

  test('scans imported under the number before it was set move to the person', async () => {
    await scan('P-59', 'Karimova Nodira', '2026-11-10 08:30:00');
    await sync();
    assert.equal((await dayOf(ids.nodira, '2026-11-10')).firstIn, null);
    const r = await hr.post(url(), { branch: "Pastdarg'om", deviceNo: '59' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await dayOf(ids.nodira, '2026-11-10')).firstIn, '08:30');
  });

  test('a number that became a separate person needs a confirmed merge; then it is one person everywhere', async () => {
    await fake.query("INSERT INTO employees (emp_no, name) VALUES ('P-58', 'Yangi Kishi')");
    await scan('P-58', 'Yangi Kishi', '2026-11-11 08:40:00');
    await sync(); // the portal makes a card of its own for the new person
    const card = await pool.query("SELECT id FROM employees WHERE device_person_id = 'P-58'");
    assert.equal(card.rows.length, 1);

    const ask = await hr.post(url(), { branch: "Pastdarg'om", deviceNo: '58' });
    assert.equal(ask.status, 409);
    assert.equal(ask.body.code, 'ALIAS_MERGE');
    assert.match(ask.body.error, /Yangi Kishi/);

    const ok = await hr.post(url(), { branch: "Pastdarg'om", deviceNo: '58', merge: true });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await fake.query("SELECT count(*)::int AS n FROM attendance WHERE emp_no = 'P-58'")).rows[0].n, 0);
    assert.equal((await fake.query("SELECT active FROM employees WHERE emp_no = 'P-58'")).rows[0].active, false);
    const old = await pool.query('SELECT status::text, device_person_id FROM employees WHERE id = $1', [card.rows[0].id]);
    assert.deepEqual(old.rows[0], { status: 'dismissed', device_person_id: null });
    assert.equal((await dayOf(ids.nodira, '2026-11-11')).firstIn, '08:40');
  });

  test('the Face ID bot lists, adds and removes them with its token', async () => {
    const list = await bot('GET', '/api/davomat-bot/aliases?empNo=S002');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.aliases.map((a: { alias: string }) => a.alias).sort(), ['P-57', 'P-58', 'P-59']);
    const add = await bot('POST', '/api/davomat-bot/alias', { empNo: 'S002', branch: "Ko'chmas Mulk", deviceNo: '7', actor: 'Admin' });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    assert.equal(add.body.alias, 'KM-7');
    const del = await bot('DELETE', '/api/davomat-bot/alias', { empNo: 'S002', alias: 'P-57', actor: 'Admin' });
    assert.equal(del.status, 200);
    assert.equal((await bot('DELETE', '/api/davomat-bot/alias', { empNo: 'S002', alias: 'P-57', actor: 'Admin' })).status, 404);
    // Removing keeps the days already counted.
    assert.equal((await dayOf(ids.nodira, '2026-11-10')).firstIn, '08:30');
  });

  test('only HR manages them in the portal', async () => {
    const nodira = await login('nodira');
    assert.equal((await nodira.get(url())).status, 403);
    assert.equal((await nodira.post(url(), { branch: "Pastdarg'om", deviceNo: '60' })).status, 403);
  });
});
