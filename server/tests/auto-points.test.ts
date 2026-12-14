/**
 * Automatic points for coming on time, and one starting password for every employee.
 *
 *   npm test
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.LOGIN_RATE_LIMIT ??= '1000';

const { pool } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { hashPassword } = await import('../src/auth.ts');
const { awardPunctuality } = await import('../src/autoPoints.ts');
const { usernameFor } = await import('../src/usernames.ts');

let app: Awaited<ReturnType<typeof buildApp>>;
const PW = 'Parol1234';
const ids: Record<string, number> = {};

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
  put = (url: string, body: unknown) => this.req('PUT', url, body);
  del = (url: string) => this.req('DELETE', url);
}

let hr: Client;
const checkin = (employeeId: number, date: string, time: string) =>
  hr.post('/api/attendance/manual', { employeeId, date, time, note: 'Sinov uchun' });
const points = async (employeeId: number) =>
  (
    await pool.query(
      "SELECT ref_date::text AS day, status FROM rating_entries WHERE employee_id = $1 AND criterion = 'punctuality' ORDER BY ref_date",
      [employeeId]
    )
  ).rows;

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  app = await buildApp({ logger: false });
  await pool.query(
    `INSERT INTO users (username, password_hash, role, must_change_password) VALUES ('hradmin', $1, 'hr_admin', false)`,
    [await hashPassword(PW)]
  );
  hr = new Client();
  assert.equal((await hr.post('/api/auth/login', { username: 'hradmin', password: PW })).status, 200);
  const make = async (key: string, lastName: string, firstName: string) => {
    const r = await hr.post('/api/employees', { lastName, firstName, birthDate: '1990-05-10', gender: 'male', hireDate: '2020-01-15' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids[key] = r.body.id;
  };
  await make('ali', 'Aliyev', 'Vali');
  await make('kar', 'Karimova', 'Nodira');
  await make('dup', 'Aliyev', 'Vali Akmal');
  await make('gone', 'Ketgan', 'Xodim');
  await pool.query("UPDATE employees SET status = 'dismissed', dismissal_date = '2026-01-01' WHERE id = $1", [ids.gone]);
});

after(async () => {
  await app.close();
  await pool.end();
});

describe('points for coming on time', () => {
  test('+1 for each finished working day on time; late, absent and weekends get nothing', async () => {
    await checkin(ids.ali, '2026-11-02', '07:55'); // Monday, on time (08:00)
    await checkin(ids.ali, '2026-11-03', '08:25'); // late beyond the 10-minute grace
    await checkin(ids.ali, '2026-11-04', '08:09'); // within the grace: on time
    await checkin(ids.ali, '2026-11-01', '07:50'); // Sunday
    await checkin(ids.kar, '2026-11-06', '07:40'); // "today" below: not finished yet
    const r = await awardPunctuality('2026-11-06');
    assert.equal(r.awarded, 2);
    assert.deepEqual(await points(ids.ali), [
      { day: '2026-11-02', status: 'approved' },
      { day: '2026-11-04', status: 'approved' },
    ]);
    assert.deepEqual(await points(ids.kar), []);
  });

  test('running again adds nothing', async () => {
    const r = await awardPunctuality('2026-11-06');
    assert.deepEqual(r, { awarded: 0, revoked: 0 });
  });

  test('the points show in the rating, as automatic ones', async () => {
    const lb = await hr.get('/api/rating/leaderboard?period=2026-11');
    assert.equal(lb.status, 200, JSON.stringify(lb.body));
    const row = lb.body.rows.find((x: { employeeId: number }) => x.employeeId === ids.ali);
    assert.equal(row.monthPoints, 2);
    const meta = await hr.get('/api/rating/meta');
    assert.equal(meta.body.criteria.find((c: { key: string }) => c.key === 'punctuality').auto, true);
    const manual = await hr.post('/api/rating/entries', { employeeId: ids.kar, period: '2026-11', criterion: 'punctuality' });
    assert.equal(manual.status, 400, 'nobody enters these by hand');
  });

  test('a correction later is followed: the point is withdrawn or given', async () => {
    const list = (await hr.get('/api/attendance/manual?date=2026-11-02')).body;
    await hr.del(`/api/attendance/manual/${list[0].id}`);
    await checkin(ids.ali, '2026-11-02', '08:40');
    await checkin(ids.kar, '2026-11-05', '07:59');
    const r = await awardPunctuality('2026-11-06');
    assert.deepEqual(r, { awarded: 1, revoked: 1 });
    assert.equal((await points(ids.ali))[0].status, 'revoked');
    assert.deepEqual(await points(ids.kar), [{ day: '2026-11-05', status: 'approved' }]);
  });
});

describe('one starting password for every employee', () => {
  test('logins come from names and never collide', () => {
    const taken = new Set(['amonovjahongir']);
    assert.equal(usernameFor('Amonov', 'Jahongir', (u) => taken.has(u)), 'amonovjahongir2');
    assert.equal(usernameFor("Baxriyev", "O'ktam", () => false), 'baxriyevoktam');
    assert.equal(usernameFor('—', 'Mehribon', () => false), 'mehribon');
    assert.equal(usernameFor('Норпулатова', 'Нигора', () => false), 'norpulatovanigora');
  });

  test('a weak password is refused; employees cannot do this', async () => {
    assert.equal((await hr.post('/api/users/bulk-employee-accounts', { password: 'qisqa' })).status, 400);
  });

  let accounts: { employeeId: number; username: string }[] = [];
  test('every active employee without a login gets one; archived ones do not', async () => {
    const r = await hr.post('/api/users/bulk-employee-accounts', { password: 'Boshlang1ch' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    accounts = r.body.created;
    assert.deepEqual(accounts.map((a) => a.username).sort(), ['aliyevvali', 'aliyevvali2', 'karimovanodira']);
    assert.ok(!accounts.some((a) => a.employeeId === ids.gone));
    const again = await hr.post('/api/users/bulk-employee-accounts', { password: 'Boshlang1ch' });
    assert.equal(again.body.created.length, 0);
  });

  test('the employee logs in with it and must change it first', async () => {
    const c = new Client();
    const login = await c.post('/api/auth/login', { username: 'karimovanodira', password: 'Boshlang1ch' });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.user.mustChangePassword, true);
    const blocked = await c.get('/api/employees');
    assert.equal(blocked.status, 403, 'nothing else until the password is changed');

    const emp = new Client();
    await emp.post('/api/auth/login', { username: 'aliyevvali', password: 'Boshlang1ch' });
    assert.equal((await emp.post('/api/users/bulk-employee-accounts', { password: 'Boshlang1ch' })).status, 403);
  });
});

describe('employees fill in their own details', () => {
  test('personal and passport details and their own name yes, work details no', async () => {
    const c = new Client();
    await c.post('/api/auth/login', { username: 'karimovanodira', password: 'Boshlang1ch' });
    assert.equal((await c.post('/api/auth/change-password', { currentPassword: 'Boshlang1ch', newPassword: 'Yangi1parol' })).status, 200);
    const mine = await c.req('PATCH', `/api/employees/${ids.kar}`, {
      middleName: 'Akmalovna', birthDate: '1995-02-03', gender: 'female', familyStatus: 'Oilali',
      passportSeries: 'AB', passportNumber: '1234567', passportIssuedBy: 'Samarqand IIB', passportIssuedDate: '2015-01-01',
      previousExperience: 'Kassir, 3 yil', phone: '+998901112233',
    });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.passport.number, '1234567');
    assert.equal(mine.body.middleName, 'Akmalovna');
    const work = await c.req('PATCH', `/api/employees/${ids.kar}`, { hireDate: '2010-01-01', departmentId: null });
    assert.equal(work.body?.hireDate === '2010-01-01', false, 'work details are not taken from the employee');
    const rename = await c.req('PATCH', `/api/employees/${ids.kar}`, { lastName: 'Boshqa', firstName: 'Ism' });
    assert.equal(rename.status, 200, 'employees correct their own name (HR is told)');
    assert.equal(rename.body.lastName, 'Boshqa');
    const other = await c.req('PATCH', `/api/employees/${ids.ali}`, { phone: '000' });
    assert.notEqual(other.status, 200, 'never someone else');
  });

  test('an imported profile with an unchecked name: the employee may fix it, and the flags clear', async () => {
    await pool.query("UPDATE employees SET birth_date = NULL, gender = NULL, incomplete_fields = '{birth_date,gender,name}' WHERE id = $1", [ids.dup]);
    const c = new Client();
    await c.post('/api/auth/login', { username: 'aliyevvali2', password: 'Boshlang1ch' });
    await c.post('/api/auth/change-password', { currentPassword: 'Boshlang1ch', newPassword: 'Yangi1parol' });
    const r = await c.req('PATCH', `/api/employees/${ids.dup}`, { lastName: 'Aliyev', firstName: 'Akmal', birthDate: '1992-07-07', gender: 'male' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.incompleteFields, []);
  });
});

describe('signing out after inactivity', () => {
  test('a session unused for 30 minutes is closed; a used one stays', async () => {
    await pool.query("DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = 'karimovanodira')");
    const c = new Client();
    assert.equal((await c.post('/api/auth/login', { username: 'karimovanodira', password: 'Yangi1parol' })).status, 200);
    assert.equal((await c.get('/api/auth/me')).status, 200);
    await pool.query(
      "UPDATE sessions SET last_seen_at = now() - interval '20 minutes' WHERE user_id = (SELECT id FROM users WHERE username = 'karimovanodira')"
    );
    assert.equal((await c.get('/api/auth/me')).status, 200, '20 minutes is fine and counts as activity');
    await pool.query(
      "UPDATE sessions SET last_seen_at = now() - interval '31 minutes' WHERE user_id = (SELECT id FROM users WHERE username = 'karimovanodira')"
    );
    assert.equal((await c.get('/api/auth/me')).status, 401);
    const left = await pool.query("SELECT count(*)::int AS n FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = 'karimovanodira')");
    assert.equal(left.rows[0].n, 0, 'the idle session is deleted');
  });
});

describe('the HR position gives HR rights', () => {
  test('given the HR position, an employee manages staff; moved off it, the rights go', async () => {
    const pos = await hr.get('/api/positions');
    const hrPos = pos.body.find((p: { title: string }) => p.title === 'HR');
    const other = pos.body.find((p: { level: string; title: string }) => p.level === 'specialist' && p.title !== 'HR');
    assert.ok(hrPos && other, 'seeded positions');
    const c = new Client();
    await c.post('/api/auth/login', { username: 'karimovanodira', password: 'Yangi1parol' });
    assert.equal((await c.post('/api/employees', {})).status, 403, 'an employee cannot add staff');

    assert.equal((await hr.req('PATCH', `/api/employees/${ids.kar}`, { positionId: hrPos.id })).status, 200);
    const role = await pool.query("SELECT role FROM users WHERE username = 'karimovanodira'");
    assert.equal(role.rows[0].role, 'hr_admin');
    assert.equal((await c.post('/api/employees', {})).status, 400, 'now allowed (an empty form is a 400)');
    assert.equal((await c.put(`/api/rating/profiles/${ids.ali}`, { basePoints: 0, office: null, assignedRank: 2 })).status, 200, 'assigns ranks');

    assert.equal((await hr.req('PATCH', `/api/employees/${ids.kar}`, { positionId: other.id })).status, 200);
    assert.equal((await pool.query("SELECT role FROM users WHERE username = 'karimovanodira'")).rows[0].role, 'employee');
    assert.equal((await c.post('/api/employees', {})).status, 403);
  });
});

describe('logins and passwords managed by HR', () => {
  test('HR renames a login; the person signs in with the new one', async () => {
    const { rows } = await pool.query("SELECT id FROM users WHERE username = 'aliyevvali'");
    const r = await hr.req('PATCH', `/api/users/${rows[0].id}`, { username: 'vali.aliyev' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const taken = await hr.req('PATCH', `/api/users/${rows[0].id}`, { username: 'karimovanodira' });
    assert.equal(taken.status, 409);
    const bad = await hr.req('PATCH', `/api/users/${rows[0].id}`, { username: 'Ali Vali' });
    assert.equal(bad.status, 400);
  });

  test('a temporary password of 8 digits is fine; the own new one still needs letters and digits', async () => {
    const { rows } = await pool.query("SELECT id FROM users WHERE username = 'vali.aliyev'");
    assert.equal((await hr.post(`/api/users/${rows[0].id}/reset-password`, { password: '12345678' })).status, 200);
    assert.equal((await hr.post(`/api/users/${rows[0].id}/reset-password`, { password: '1234567' })).status, 400);
    const c = new Client();
    const login = await c.post('/api/auth/login', { username: 'vali.aliyev', password: '12345678' });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.mustChangePassword, true);
    assert.equal((await c.post('/api/auth/change-password', { currentPassword: '12345678', newPassword: '87654321' })).status, 400, 'digits only is not enough');
    assert.equal((await c.post('/api/auth/change-password', { currentPassword: '12345678', newPassword: 'Valijon2026' })).status, 200);
  });

  test('HR changes their own password without an employee cabinet', async () => {
    assert.equal((await hr.post('/api/auth/change-password', { currentPassword: PW, newPassword: 'Yangi2026hr' })).status, 200);
    const again = new Client();
    assert.equal((await again.post('/api/auth/login', { username: 'hradmin', password: 'Yangi2026hr' })).status, 200);
  });
});

describe('browser errors reach the server log', () => {
  test('a report is accepted quietly, signed in or not', async () => {
    const anon = new Client();
    const r = await anon.post('/api/client-errors', { kind: 'react', message: 'x is undefined', section: '#/kabinet/documents' });
    assert.equal(r.status, 204);
    assert.equal((await anon.post('/api/client-errors', { nonsense: true })).status, 204, 'malformed reports are dropped, not answered with errors');
  });
});
