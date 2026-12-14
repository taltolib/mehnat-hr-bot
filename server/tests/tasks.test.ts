/**
 * Tasks (vazifalar) against a throwaway database (TEST_DATABASE_URL).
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

let app: Awaited<ReturnType<typeof buildApp>>;
const PW = 'Parol1234';
const HOUR = 3600_000;
const iso = (offsetHours: number) => new Date(Date.now() + offsetHours * HOUR).toISOString();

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
  patch = (url: string, body: unknown) => this.req('PATCH', url, body);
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

const ids: Record<string, number> = {};
const u: Record<string, Client> = {};
const task = (title: string, assignees: string[], startH = -1, dueH = 24) => ({
  title,
  assigneeIds: assignees.map((a) => ids[a]),
  startsAt: iso(startH),
  dueAt: iso(dueH),
});
const titles = (rows: { title: string }[]) => rows.map((r) => r.title).sort();

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  app = await buildApp({ logger: false });
  await pool.query(
    `INSERT INTO users (username, password_hash, role, must_change_password) VALUES ('hradmin', $1, 'hr_admin', false)`,
    [await hashPassword(PW)]
  );
  const hr = await login('hradmin');
  u.hr = hr;
  const savdo = (await hr.post('/api/departments', { name: "Savdo bo'limi" })).body.id;
  const ombor = (await hr.post('/api/departments', { name: "Ombor bo'limi" })).body.id;
  const make = async (key: string, lastName: string, role: string, departmentId: number, extra: Record<string, unknown> = {}) => {
    const r = await hr.post('/api/employees', {
      lastName, firstName: 'Test', birthDate: '1990-05-10', gender: 'male', hireDate: '2020-01-15',
      departmentId,
      account: { username: key, password: PW, role },
      ...extra,
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids[key] = r.body.id;
  };
  await make('direktor', 'Direktorov', 'director', savdo);
  await make('boss', 'Rahbarov', 'dept_head', savdo);
  await make('alice', 'Aliyev', 'employee', savdo, { managerId: ids.boss });
  await make('carol', 'Karimov', 'employee', savdo);
  await make('boss2', 'Omborov', 'dept_head', ombor);
  await make('bob', 'Boboyev', 'employee', ombor);
  await pool.query('UPDATE users SET must_change_password = false');
  for (const k of ['direktor', 'boss', 'alice', 'carol', 'boss2', 'bob']) u[k] = await login(k);
});

after(async () => {
  await app.close();
  await pool.end();
});

describe('tasks', () => {
  test('who reaches whom at once, and who only by a request', async () => {
    const direct = async (who: string) =>
      Object.fromEntries((await u[who].get('/api/tasks/assignable')).body.map((r: { id: number; direct: boolean }) => [r.id, r.direct]));
    const a = await direct('alice');
    assert.equal(a[ids.alice], true);
    assert.equal(a[ids.carol], false);
    const b = await direct('boss');
    assert.equal(b[ids.alice], true);
    assert.equal(b[ids.carol], true);
    assert.equal(b[ids.bob], false);
    const d = await direct('direktor');
    assert.equal(d[ids.bob], true);
    assert.equal(d[ids.boss2], true);
    const h = await direct('hr');
    assert.equal(h[ids.alice], false); // HR gives tasks to others only through their head
  });

  test('the director gives a task to anyone; it reaches them at once', async () => {
    const r = await u.direktor.post('/api/tasks', task('Ombor inventarizatsiyasi', ['bob', 'alice']));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.requested, 0);
    assert.deepEqual(titles((await u.bob.get('/api/tasks')).body), ['Ombor inventarizatsiyasi']);
    assert.deepEqual(titles((await u.alice.get('/api/tasks')).body), ['Ombor inventarizatsiyasi']);
    const n = await pool.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'task'");
    assert.equal(n.rows[0].n, 2);
    // Each person has their own copy.
    assert.equal((await u.direktor.get('/api/tasks?view=given')).body.length, 2);
  });

  test("a head gives to their own at once; to another department it is a request to that head", async () => {
    assert.equal((await u.boss.post('/api/tasks', task('Mijozlar bazasi', ['alice']))).body.requested, 0);
    const req = await u.boss.post('/api/tasks', task('Yuk tushirish', ['bob']));
    assert.equal(req.body.requested, 1);
    const id = req.body.ids[0];
    // Not with bob yet; bob cannot open it.
    assert.deepEqual(titles((await u.bob.get('/api/tasks')).body), ['Ombor inventarizatsiyasi']);
    assert.equal((await u.bob.get(`/api/tasks/${id}`)).status, 404);
    // boss2 decides; boss cannot decide their own request.
    assert.deepEqual(titles((await u.boss2.get('/api/tasks?view=requests')).body), ['Yuk tushirish']);
    assert.equal((await u.boss.get('/api/tasks?view=requests')).body.length, 0);
    assert.equal((await u.boss.post(`/api/tasks/${id}/decision`, { approve: true })).status, 404);
    const given = (await u.boss.get('/api/tasks?view=given')).body.find((t: { id: number }) => t.id === id);
    assert.equal(given.approval, 'pending');
    assert.equal((await u.boss2.post(`/api/tasks/${id}/decision`, { approve: true })).status, 200);
    assert.equal((await u.boss2.post(`/api/tasks/${id}/decision`, { approve: false, reason: 'x' })).status, 409);
    assert.deepEqual(titles((await u.bob.get('/api/tasks')).body), ['Ombor inventarizatsiyasi', 'Yuk tushirish']);
    const done = await pool.query(`SELECT title FROM notifications WHERE user_id = (SELECT id FROM users WHERE username = 'boss') AND kind = 'task'`);
    assert.ok(done.rows.some((r: { title: string }) => r.title.startsWith("Vazifa so'rovi tasdiqlandi")));
  });

  test('an employee asks for a colleague through their head; the head may turn it down', async () => {
    const r = await u.alice.post('/api/tasks', task('Hujjatlarni skanerlash', ['carol']));
    assert.equal(r.body.requested, 1);
    const id = r.body.ids[0];
    assert.deepEqual(titles((await u.boss.get('/api/tasks?view=requests')).body), ['Hujjatlarni skanerlash']);
    assert.equal((await u.boss.post(`/api/tasks/${id}/decision`, { approve: false })).status, 400); // a reason is needed
    assert.equal((await u.boss.post(`/api/tasks/${id}/decision`, { approve: false, reason: 'Karimov band' })).status, 200);
    assert.deepEqual((await u.carol.get('/api/tasks')).body, []);
    const mine = (await u.alice.get('/api/tasks?view=given')).body[0];
    assert.equal(mine.approval, 'rejected');
    assert.equal(mine.rejectReason, 'Karimov band');
    // Anyone gives themselves a task at once.
    assert.equal((await u.carol.post('/api/tasks', task("O'z rejam", ['carol']))).body.requested, 0);
    assert.deepEqual(titles((await u.carol.get('/api/tasks')).body), ["O'z rejam"]);
  });

  test('the person writes nested stages and ticks them; a tick is final', async () => {
    const t = (await u.alice.get('/api/tasks')).body.find((x: { title: string }) => x.title === 'Mijozlar bazasi');
    const s1 = (await u.alice.post(`/api/tasks/${t.id}/steps`, { text: "Ro'yxat yig'ish" })).body.id;
    const s11 = (await u.alice.post(`/api/tasks/${t.id}/steps`, { text: 'Toshkent', parentId: s1 })).body.id;
    const s2 = (await u.alice.post(`/api/tasks/${t.id}/steps`, { text: 'Tekshirish' })).body.id;
    assert.equal((await u.boss.post(`/api/tasks/${t.id}/steps`, { text: 'x' })).status, 403); // only the person
    assert.equal((await u.alice.post(`/api/tasks/steps/${s1}/done`)).status, 409); // inner first
    assert.equal((await u.alice.post(`/api/tasks/steps/${s11}/done`, { note: "50 ta mijoz" })).status, 200);
    assert.equal((await u.alice.post(`/api/tasks/steps/${s11}/done`)).status, 409);
    assert.equal((await u.alice.del(`/api/tasks/steps/${s1}`)).status, 409);
    assert.equal((await u.alice.put(`/api/tasks/steps/${s11}`, { text: 'boshqa' })).status, 409);
    assert.equal((await u.alice.post(`/api/tasks/steps/${s1}/done`)).status, 200);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
    const f = await upload(u.alice, `/api/tasks/${t.id}/files?stepId=${s1}`, 'skrin.png', png);
    assert.equal(f.status, 201, JSON.stringify(f.body));
    const txt = await upload(u.alice, `/api/tasks/${t.id}/files`, 'a.txt', Buffer.from('salom dunyo'));
    assert.equal(txt.status, 415);

    let view = (await u.boss.get(`/api/tasks/${t.id}`)).body;
    assert.equal(view.status, 'in_progress');
    assert.equal(view.stepsDone, 2);
    assert.equal(view.stepsTotal, 3);
    assert.equal(view.percent, 67);
    assert.equal(view.currentStep, 'Tekshirish');
    assert.deepEqual(view.steps.map((s: { text: string; depth: number }) => [s.text, s.depth]), [["Ro'yxat yig'ish", 0], ['Toshkent', 1], ['Tekshirish', 0]]);
    assert.equal(view.steps[1].note, '50 ta mijoz');
    assert.match(view.steps[1].doneAt, /^\d{2}\.\d{2} \d{2}:\d{2}$/);
    assert.equal(view.steps[0].files.length, 1);
    assert.equal((await u.boss.get(`/api/tasks/files/${f.body.id}`)).status, 200);
    assert.equal((await u.bob.get(`/api/tasks/files/${f.body.id}`)).status, 404);

    assert.equal((await u.alice.post(`/api/tasks/${t.id}/done`)).status, 409); // a stage is open
    assert.equal((await u.alice.post(`/api/tasks/steps/${s2}/done`)).status, 200);
    assert.equal((await u.alice.post(`/api/tasks/${t.id}/done`, { note: 'Tayyor' })).status, 200);
    view = (await u.boss.get(`/api/tasks/${t.id}`)).body;
    assert.equal(view.status, 'done');
    assert.equal(view.percent, 100);
    assert.equal((await u.alice.post(`/api/tasks/${t.id}/steps`, { text: 'kech' })).status, 409);
    const n = await pool.query(`SELECT 1 FROM notifications WHERE dedupe_key = $1`, [`task-done:${t.id}`]);
    assert.equal(n.rows.length, 1);
  });

  test('who sees what: the person, the giver, their head, the director', async () => {
    const team = async (who: string) => titles((await u[who].get('/api/tasks?view=team')).body);
    assert.deepEqual(await team('boss'), ['Mijozlar bazasi', "O'z rejam", 'Ombor inventarizatsiyasi']); // alice's and carol's
    assert.deepEqual(await team('boss2'), ['Ombor inventarizatsiyasi', 'Yuk tushirish']); // bob's
    assert.ok((await team('direktor')).includes("O'z rejam"));
    assert.equal((await u.alice.get('/api/tasks?view=team')).status, 403);
    // HR sees every task, as the founder does, but decides no requests.
    assert.deepEqual(await team('hr'), await team('direktor'));
    assert.equal((await u.hr.get(`/api/tasks/${(await u.bob.get('/api/tasks')).body[0].id}`)).status, 200);
    assert.equal((await u.hr.get('/api/tasks?view=requests')).body.length, 0);
    const bobs = (await u.bob.get('/api/tasks')).body[0];
    assert.equal((await u.boss.get(`/api/tasks/${bobs.id}`)).status, 404); // not boss's people, not boss's task
  });

  test('the person moves a task on the board; done is final', async () => {
    const id = (await u.carol.get('/api/tasks')).body.find((x: { title: string }) => x.title === "O'z rejam").id;
    const board = async () => (await u.carol.get(`/api/tasks/${id}`)).body;
    assert.equal((await board()).board, 'todo');
    assert.equal((await u.boss.put(`/api/tasks/${id}/stage`, { stage: 'doing' })).status, 403);
    assert.equal((await u.carol.put(`/api/tasks/${id}/stage`, { stage: 'doing' })).status, 200);
    assert.deepEqual([(await board()).board, (await board()).status], ['doing', 'in_progress']);
    assert.equal((await u.carol.put(`/api/tasks/${id}/stage`, { stage: 'todo' })).status, 200);
    const s = (await u.carol.post(`/api/tasks/${id}/steps`, { text: 'Birinchi' })).body.id;
    await u.carol.post(`/api/tasks/steps/${s}/done`);
    assert.equal((await board()).board, 'doing'); // a ticked stage moves it on
    assert.equal((await u.carol.put(`/api/tasks/${id}/stage`, { stage: 'todo' })).status, 409);
    assert.equal((await u.carol.post(`/api/tasks/${id}/done`)).status, 200);
    assert.equal((await board()).board, 'done');
    assert.equal((await u.carol.put(`/api/tasks/${id}/stage`, { stage: 'doing' })).status, 409);
    const later = (await u.carol.post('/api/tasks', task('Keyinroq', ['carol'], 10, 20))).body.ids[0];
    assert.equal((await u.carol.put(`/api/tasks/${later}/stage`, { stage: 'doing' })).status, 409);
  });

  test('a task shows in the daily sheet from its start, not before', async () => {
    await u.boss.post('/api/tasks', task('Ertangi yig\'ilish', ['alice'], 30, 40));
    const me = (await u.alice.get('/api/daily/me')).body;
    if (me.weekend) return; // the daily sheet is off on weekends
    const shown = me.workTasks.map((t: { title: string }) => t.title);
    assert.ok(shown.includes('Ombor inventarizatsiyasi'));
    assert.ok(!shown.includes("Ertangi yig'ilish"));
  });

  test('only the giver changes or removes a task; the end comes after the start', async () => {
    const t = (await u.alice.get('/api/tasks')).body.find((x: { title: string }) => x.title === 'Ombor inventarizatsiyasi');
    assert.equal((await u.alice.patch(`/api/tasks/${t.id}`, { title: 'x' })).status, 403);
    assert.equal((await u.direktor.patch(`/api/tasks/${t.id}`, { dueAt: iso(-5) })).status, 400);
    assert.equal((await u.direktor.patch(`/api/tasks/${t.id}`, { dueAt: iso(-0.5) })).status, 200);
    assert.equal((await u.alice.get(`/api/tasks/${t.id}`)).body.status, 'overdue');
    assert.equal((await u.alice.del(`/api/tasks/${t.id}`)).status, 403);
    assert.equal((await u.direktor.del(`/api/tasks/${t.id}`)).status, 200);
    assert.equal((await u.alice.get(`/api/tasks/${t.id}`)).status, 404);
  });
});
