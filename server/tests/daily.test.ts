/**
 * Daily task sheets against a throwaway database (TEST_DATABASE_URL).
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
const { setDailyClock, tickDaily } = await import('../src/routes/daily.ts');

let app: Awaited<ReturnType<typeof buildApp>>;
const PW = 'Parol1234';
// A Wednesday and the Thursday after it, a Saturday and a Sunday.
const WED = '2026-12-09';
const THU = '2026-12-10';
const SAT = '2026-12-12';
const SUN = '2026-12-13';
const at = (today: string, hh: number, mm = 0) => setDailyClock(() => ({ today, minutes: hh * 60 + mm }));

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
    const json = String(res.headers['content-type'] ?? '').includes('json');
    return { status: res.statusCode, body: res.body && json ? res.json() : null };
  }
  get = (url: string) => this.req('GET', url);
  post = (url: string, body: unknown = {}) => this.req('POST', url, body);
  put = (url: string, body: unknown) => this.req('PUT', url, body);
  del = (url: string) => this.req('DELETE', url);
}

async function upload(c: Client, url: string, filename: string, content: Buffer) {
  const boundary = '----hrtest' + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await app.inject({ method: 'POST', url, payload, headers: { cookie: c.cookie, 'content-type': `multipart/form-data; boundary=${boundary}` } });
  return { status: res.statusCode, body: res.body ? res.json() : null };
}

async function login(username: string) {
  const c = new Client();
  const r = await c.post('/api/auth/login', { username, password: PW });
  assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.body)}`);
  return c;
}

let hr: Client;
let boss: Client;
const ids: Record<string, number> = {};
let alice: Client;
let bob: Client;

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  app = await buildApp({ logger: false });
  await pool.query(
    `INSERT INTO users (username, password_hash, role, must_change_password) VALUES ('hradmin', $1, 'hr_admin', false)`,
    [await hashPassword(PW)]
  );
  hr = await login('hradmin');
  const dept = await hr.post('/api/departments', { name: "Savdo bo'limi" });
  const other = await hr.post('/api/departments', { name: "Ombor bo'limi" });
  const make = async (key: string, lastName: string, role: string, extra: Record<string, unknown> = {}) => {
    const r = await hr.post('/api/employees', {
      lastName, firstName: 'Test', birthDate: '1990-05-10', gender: 'male', hireDate: '2020-01-15',
      departmentId: dept.body.id,
      account: { username: key, password: PW, role },
      ...extra,
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids[key] = r.body.id;
  };
  await make('boss', 'Rahbarov', 'dept_head');
  await make('alice', 'Aliyev', 'employee', { managerId: ids.boss });
  await make('bob', 'Boboyev', 'employee', { departmentId: other.body.id });
  await pool.query('UPDATE users SET must_change_password = false');
  alice = await login('alice');
  boss = await login('boss');
  bob = await login('bob');
});

after(async () => {
  setDailyClock(null);
  await app.close();
  await pool.end();
});

describe('daily task sheets', () => {
  test('HR keeps no sheet; an employee starts with an empty one', async () => {
    at(WED, 10);
    assert.equal((await hr.get('/api/daily/me')).body.eligible, false);
    const me = (await alice.get('/api/daily/me')).body;
    assert.equal(me.eligible, true);
    assert.equal(me.locked, false);
    assert.equal(me.deadline, '16:00');
    assert.equal(me.secondsLeft > 0, true);
    assert.deepEqual(me.tasks, []);
  });

  test('before 16:00 the employee writes, edits, ticks and deletes tasks', async () => {
    at(WED, 10);
    const a = await alice.post('/api/daily/tasks', { text: "Mijozlarga qo'ng'iroq" });
    const b = await alice.post('/api/daily/tasks', { text: 'Hisobot' });
    const c = await alice.post('/api/daily/tasks', { text: "O'chiriladi" });
    assert.equal(a.status, 201);
    assert.equal((await alice.put(`/api/daily/tasks/${b.body.id}`, { text: 'Kunlik hisobot' })).status, 200);
    assert.equal((await alice.put(`/api/daily/tasks/${a.body.id}/check`, { done: true })).status, 200);
    assert.equal((await alice.del(`/api/daily/tasks/${c.body.id}`)).status, 200);
    const me = (await alice.get('/api/daily/me')).body;
    assert.deepEqual(me.tasks.map((t: { text: string; done: boolean }) => [t.text, t.done]), [["Mijozlarga qo'ng'iroq", true], ['Kunlik hisobot', false]]);
    assert.equal(me.done, 1);
    assert.equal(me.total, 2);
    assert.match(me.tasks[0].checkedAt, /^\d{2}:\d{2}$/);
    assert.equal(me.tasks[1].checkedAt, null);
    assert.equal(me.approved, false);
    assert.equal(me.percent, 50);
  });

  test("nobody can touch another person's task", async () => {
    at(WED, 11);
    const id = (await alice.get('/api/daily/me')).body.tasks[0].id;
    assert.equal((await bob.put(`/api/daily/tasks/${id}/check`, { done: false })).status, 404);
    assert.equal((await bob.del(`/api/daily/tasks/${id}`)).status, 404);
    assert.equal((await hr.post('/api/daily/tasks', { text: 'x' })).status, 403);
  });

  test('HR sees progress before 16:00, not yet sent', async () => {
    at(WED, 12);
    const r = (await hr.get(`/api/daily/reports?day=${WED}`)).body;
    assert.equal(r.sent, false);
    assert.equal(r.live, true);
    assert.equal(r.people, 3);
    assert.equal(r.rows[0].fullName, 'Aliyev Test');
    assert.equal(r.rows[0].percent, 50);
    assert.equal((await alice.get('/api/daily/reports')).status, 403);
  });

  test('at 16:00 the sheets freeze and go to HR; nothing changes after', async () => {
    at(WED, 15, 59);
    await tickDaily();
    assert.equal((await hr.get(`/api/daily/reports?day=${WED}`)).body.sent, false);
    at(WED, 16);
    await tickDaily();
    await tickDaily(); // a second run changes nothing
    const r = (await hr.get(`/api/daily/reports?day=${WED}`)).body;
    assert.equal(r.sent, true);
    assert.equal(r.people, 3);
    assert.equal(r.filled, 1);
    const a = r.rows.find((x: { fullName: string }) => x.fullName === 'Aliyev Test');
    assert.deepEqual(a.items.map((i: { text: string; done: boolean }) => [i.text, i.done]), [["Mijozlarga qo'ng'iroq", true], ['Kunlik hisobot', false]]);
    assert.match(a.items[0].at, /^\d{2}:\d{2}$/);
    assert.equal(a.items[1].at, null);
    assert.equal(a.approvedAt, null);
    const b = r.rows.find((x: { fullName: string }) => x.fullName === 'Boboyev Test');
    assert.equal(b.total, 0);
    const n = await pool.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'daily'");
    assert.equal(n.rows[0].n, 2); // HR and the department head

    const me = (await alice.get('/api/daily/me')).body;
    assert.equal(me.locked, true);
    assert.equal(me.sent, true);
    assert.equal(me.percent, 50);
    assert.equal((await alice.post('/api/daily/tasks', { text: 'Kech' })).status, 409);
    assert.equal((await alice.put(`/api/daily/tasks/${(await pool.query('SELECT min(id) AS id FROM daily_tasks')).rows[0].id}/check`, { done: false })).status, 409);
  });

  test('the department head sees and approves only their staff; HR approves anyone', async () => {
    at(WED, 17);
    const seen = (await boss.get(`/api/daily/reports?day=${WED}`)).body;
    assert.deepEqual(seen.rows.map((r: { fullName: string }) => r.fullName), ['Aliyev Test']);
    const all = (await hr.get(`/api/daily/reports?day=${WED}`)).body.rows;
    const id = (name: string) => all.find((r: { fullName: string }) => r.fullName === name).reportId;
    assert.equal((await boss.post(`/api/daily/reports/${id('Boboyev Test')}/approve`)).status, 404);
    assert.equal((await boss.post(`/api/daily/reports/${id('Rahbarov Test')}/approve`)).status, 404); // not their own
    assert.equal((await alice.post(`/api/daily/reports/${id('Aliyev Test')}/approve`)).status, 403);
    assert.equal((await alice.get('/api/daily/me')).body.approved, false);

    const ok = await boss.post(`/api/daily/reports/${id('Aliyev Test')}/approve`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.approvedBy, 'boss');
    const me = (await alice.get('/api/daily/me')).body;
    assert.equal(me.approved, true);
    assert.equal(me.approvedBy, 'boss');
    assert.match(me.tasks[0].checkedAt, /^\d{2}:\d{2}$/);

    assert.equal((await hr.post(`/api/daily/reports/${id('Rahbarov Test')}/approve`)).status, 200);
    assert.equal((await hr.get(`/api/daily/reports?day=${WED}`)).body.approved, 2);
    assert.equal((await boss.get('/api/daily/me')).body.approved, true);
  });

  test('the next day the same tasks are there, unticked', async () => {
    at(THU, 9);
    const me = (await alice.get('/api/daily/me')).body;
    assert.equal(me.locked, false);
    assert.deepEqual(me.tasks.map((t: { text: string; done: boolean }) => [t.text, t.done]), [["Mijozlarga qo'ng'iroq", false], ['Kunlik hisobot', false]]);
    assert.equal(me.approved, false); // a new day waits for approval again
    // Yesterday's report is kept as it was.
    const r = (await hr.get(`/api/daily/reports?day=${WED}`)).body;
    assert.equal(r.rows.find((x: { fullName: string }) => x.fullName === 'Aliyev Test').done, 1);
  });

  test('a tick is final; stages nest; a ticked item keeps a note and evidence', async () => {
    at(THU, 10);
    const top = (await alice.post('/api/daily/tasks', { text: 'Ombor sanog\'i' })).body.id;
    const s1 = (await alice.post('/api/daily/tasks', { text: '1-qator', parentId: top })).body.id;
    const s11 = (await alice.post('/api/daily/tasks', { text: '1-qator, yuqori polka', parentId: s1 })).body.id;
    assert.equal((await bob.post('/api/daily/tasks', { text: 'x', parentId: top })).status, 404);
    // Inner stages first.
    assert.equal((await alice.put(`/api/daily/tasks/${top}/check`, { done: true })).status, 409);
    assert.equal((await alice.put(`/api/daily/tasks/${s1}/check`, { done: true })).status, 409);
    assert.equal((await alice.put(`/api/daily/tasks/${s11}/check`, { done: true, note: 'Tayyor' })).status, 200);
    assert.equal((await alice.put(`/api/daily/tasks/${s1}/check`, { done: true })).status, 200);
    // No unticking, no edits or deletes of what was ticked today.
    assert.equal((await alice.put(`/api/daily/tasks/${s11}/check`, { done: false })).status, 409);
    assert.equal((await alice.put(`/api/daily/tasks/${s11}`, { text: 'boshqa' })).status, 409);
    assert.equal((await alice.del(`/api/daily/tasks/${top}`)).status, 409);
    assert.equal((await alice.post('/api/daily/tasks', { text: 'kech', parentId: s1 })).status, 409);
    // Note and evidence (a PNG) on a ticked stage; not on an unticked one.
    assert.equal((await alice.put(`/api/daily/tasks/${s1}/note`, { note: 'Hammasi sanaldi' })).status, 200);
    assert.equal((await alice.put(`/api/daily/tasks/${top}/note`, { note: 'x' })).status, 409);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    const up = await upload(alice, `/api/daily/tasks/${s1}/files`, 'rasm.png', png);
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal((await upload(alice, `/api/daily/tasks/${top}/files`, 'rasm.png', png)).status, 409);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64, 2)]);
    assert.equal((await upload(alice, `/api/daily/tasks/${s1}/files`, 'video.mp4', mp4)).status, 201);

    const me = (await alice.get('/api/daily/me')).body;
    const row = (text: string) => me.tasks.find((x: { text: string }) => x.text === text);
    assert.deepEqual([row("Ombor sanog'i").depth, row('1-qator').depth, row('1-qator, yuqori polka').depth], [0, 1, 2]);
    assert.equal(row('1-qator').note, 'Hammasi sanaldi');
    assert.deepEqual(row('1-qator').files.map((f: { mime: string }) => f.mime), ['image/png', 'video/mp4']);
    assert.equal(row('1-qator, yuqori polka').note, 'Tayyor');
    // The owner and their department head open it; a colleague elsewhere does not.
    const fid = up.body.id;
    assert.equal((await alice.get(`/api/daily/files/${fid}`)).status, 200);
    assert.equal((await boss.get(`/api/daily/files/${fid}`)).status, 200);
    assert.equal((await bob.get(`/api/daily/files/${fid}`)).status, 404);
    // A video plays from any point.
    const vid = row('1-qator').files[1].id;
    const part = await app.inject({ method: 'GET', url: `/api/daily/files/${vid}`, headers: { cookie: alice.cookie, range: 'bytes=4-11' } });
    assert.equal(part.statusCode, 206);
    assert.equal(part.body, 'ftypisom');

    // Frozen at 16:00 with depth, note and files.
    at(THU, 16);
    await tickDaily();
    const r = (await boss.get(`/api/daily/reports?day=${THU}`)).body.rows[0];
    const line = r.items.find((i: { text: string }) => i.text === '1-qator');
    assert.equal(line.depth, 1);
    assert.equal(line.note, 'Hammasi sanaldi');
    assert.equal(line.files.length, 2);
  });

  test('Saturday is optional: only those who ticked something send a sheet', async () => {
    at(SAT, 10);
    const me = (await alice.get('/api/daily/me')).body;
    assert.equal(me.weekend, false);
    assert.equal(me.optional, true);
    assert.equal(me.locked, false);
    const id = (await alice.post('/api/daily/tasks', { text: 'Shanba ishi' })).body.id;
    assert.equal((await alice.put(`/api/daily/tasks/${id}/check`, { done: true })).status, 200);
    at(SAT, 16);
    await tickDaily();
    const r = (await hr.get(`/api/daily/reports?day=${SAT}`)).body;
    assert.equal(r.sent, true);
    assert.equal(r.optional, true);
    assert.deepEqual(r.rows.map((x: { fullName: string }) => x.fullName), ['Aliyev Test']); // bob and boss ticked nothing
    assert.equal((await bob.get('/api/daily/me')).body.locked, true);
  });

  test('no sheet on Sunday', async () => {
    at(SUN, 10);
    const me = (await alice.get('/api/daily/me')).body;
    assert.equal(me.weekend, true);
    assert.equal(me.locked, true);
    assert.equal((await alice.post('/api/daily/tasks', { text: 'Yakshanba' })).status, 409);
    at(SUN, 17);
    await tickDaily();
    assert.equal((await hr.get(`/api/daily/reports?day=${SUN}`)).body.sent, false);
  });
});
