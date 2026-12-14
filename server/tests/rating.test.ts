/**
 * Points, ranks and nominations against a throwaway database (TEST_DATABASE_URL).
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
const { rankFor, starsFor } = await import('../src/rating.ts');

let app: Awaited<ReturnType<typeof buildApp>>;
const PW = 'Parol1234';
const ids: Record<string, number> = {};
let period = '';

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
}

async function login(username: string) {
  const c = new Client();
  const r = await c.post('/api/auth/login', { username, password: PW });
  assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.body)}`);
  return c;
}

let hr: Client;
const award = (employeeId: number, criterion: string, extra: Record<string, unknown> = {}) =>
  hr.post('/api/rating/entries', { employeeId, period, criterion, ...extra });
const row = async (c: Client, employeeId: number, query = '') => {
  const r = await c.get(`/api/rating/leaderboard${query}`);
  return r.body.rows.find((x: { employeeId: number }) => x.employeeId === employeeId);
};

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
  await make('bob', 'Boboyev', 'employee');
  await pool.query('UPDATE users SET must_change_password = false');
  period = (await hr.get('/api/rating/meta')).body.currentPeriod;
});

after(async () => {
  await app.close();
  await pool.end();
});

describe('rank rules', () => {
  test('rank boundaries follow the table', () => {
    const cases: [number, string][] = [
      [-5, 'Stajyor'], [0, 'Stajyor'], [100, 'Stajyor'], [101, 'Junior'], [300, 'Junior'], [301, 'Middle'],
      [500, 'Middle'], [999, 'Middle'], [1000, 'Senior'], [3999, 'Senior'], [4000, 'Ekspert'], [5000, 'Ekspert'],
    ];
    for (const [total, title] of cases) assert.equal(rankFor(total).title, title, String(total));
  });

  test('one star per 100 points, never negative', () => {
    assert.deepEqual([-5, 0, 99, 100, 250, 800].map(starsFor), [0, 0, 0, 1, 2, 8]);
  });
});

describe('awarding points', () => {
  test('HR award counts at once and the employee sees it', async () => {
    const r = await award(ids.alice, 'book');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'approved');
    const alice = await login('alice');
    const me = (await alice.get(`/api/rating/employees/${ids.alice}`)).body;
    assert.equal(me.totalPoints, 10);
    assert.equal(me.monthPoints, 10);
    assert.equal(me.entries.length, 1);
    const notes = (await alice.get('/api/notifications')).body;
    assert.ok(JSON.stringify(notes).includes('+10 ball'));
  });

  test('point values must match the criterion', async () => {
    assert.equal((await award(ids.alice, 'book', { points: 7 })).status, 400);
    assert.equal((await award(ids.alice, 'revenue', { points: 7 })).status, 400);
    assert.equal((await award(ids.alice, 'penalty', { points: 5, comment: 'x' })).status, 400);
    assert.equal((await award(ids.alice, 'nonsense')).status, 400);
  });

  test('a penalty needs a reason and lowers the total', async () => {
    assert.equal((await award(ids.bob, 'penalty')).status, 400);
    assert.equal((await award(ids.bob, 'penalty', { comment: 'CRM qoidasi buzildi' })).status, 201);
    assert.equal((await row(hr, ids.bob)).totalPoints, -5);
  });

  test('revenue counts once a month, and is free again after a revoke', async () => {
    const first = await award(ids.bob, 'revenue', { points: 5 });
    assert.equal(first.status, 201);
    assert.equal((await award(ids.bob, 'revenue', { points: 10 })).status, 409);
    assert.equal((await hr.post(`/api/rating/entries/${first.body.id}/revoke`, { note: 'xato' })).status, 200);
    assert.equal((await row(hr, ids.bob)).totalPoints, -5);
    assert.equal((await award(ids.bob, 'revenue', { points: 10 })).status, 201);
  });

  test('future months are refused', async () => {
    assert.equal((await award(ids.alice, 'book', { period: '2999-01' })).status, 400);
  });
});

describe('who may do what', () => {
  test('an employee proposes for themselves only, HR confirms', async () => {
    const alice = await login('alice');
    const body = { employeeId: ids.alice, period, criterion: 'crm_idea', comment: "Mijoz qidiruvini soddalashtirish" };
    const r = await alice.post('/api/rating/entries', body);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'pending');
    const before = (await row(hr, ids.alice)).totalPoints;
    assert.equal((await alice.post(`/api/rating/entries/${r.body.id}/approve`)).status, 403);
    assert.equal((await hr.post(`/api/rating/entries/${r.body.id}/approve`)).status, 200);
    assert.equal((await row(hr, ids.alice)).totalPoints, before + 5);
    assert.equal((await hr.post(`/api/rating/entries/${r.body.id}/approve`)).status, 409);
  });

  test('an employee cannot award themselves revenue or touch a colleague', async () => {
    const alice = await login('alice');
    assert.equal((await alice.post('/api/rating/entries', { employeeId: ids.alice, period, criterion: 'revenue', comment: 'x' })).status, 403);
    assert.equal((await alice.post('/api/rating/entries', { employeeId: ids.bob, period, criterion: 'book', comment: 'x' })).status, 404);
    assert.equal((await alice.post('/api/rating/entries', { employeeId: ids.alice, period, criterion: 'book' })).status, 400);
  });

  test("a manager's entry waits for HR", async () => {
    const boss = await login('boss');
    const r = await boss.post('/api/rating/entries', { employeeId: ids.alice, period, criterion: 'courtesy' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'pending');
    assert.ok((await hr.get('/api/rating/entries/pending')).body.some((x: { id: number }) => x.id === r.body.id));
    assert.equal((await hr.post(`/api/rating/entries/${r.body.id}/reject`, { note: 'dalil yetarli emas' })).status, 200);
  });

  test('everyone sees the leaderboard, only permitted people see the history', async () => {
    const bob = await login('bob');
    assert.ok(await row(bob, ids.alice));
    assert.equal((await bob.get(`/api/rating/employees/${ids.alice}`)).status, 404);
    assert.equal((await new Client().get('/api/rating/leaderboard')).status, 401);
    const bobsView = JSON.stringify((await bob.get('/api/rating/leaderboard')).body.rows);
    assert.ok(!bobsView.includes('comment'), 'leaderboard must not leak entry comments');
  });

  test('only HR sets starting points', async () => {
    const alice = await login('alice');
    const body = { basePoints: 400, office: null };
    assert.equal((await alice.put(`/api/rating/profiles/${ids.alice}`, body)).status, 403);
    assert.equal((await hr.put(`/api/rating/profiles/${ids.bob}`, { basePoints: -1, office: null })).status, 400);
  });
});

describe('ranks and announcements', () => {
  test('starting points set the rank without telling the whole company', async () => {
    assert.equal((await hr.put(`/api/rating/profiles/${ids.boss}`, { basePoints: 994, office: 'Samarqand' })).status, 200);
    const me = (await hr.get(`/api/rating/employees/${ids.boss}`)).body;
    assert.equal(me.rank.title, 'Middle');
    assert.equal(me.stars, 9);
    assert.deepEqual(me.nextRank, { title: 'Senior', from: 1000, missing: 6 });
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE title LIKE '%unvonini%'`);
    assert.equal(rows.length, 0);
  });

  test('reaching a rank notifies everyone, once', async () => {
    assert.equal((await award(ids.boss, 'rules')).status, 201);
    const bob = await login('bob');
    const count = async () =>
      (await pool.query(`SELECT 1 FROM notifications WHERE title LIKE '%Senior unvonini%'`)).rows.length;
    const everyone = (await pool.query('SELECT 1 FROM users WHERE NOT is_blocked')).rows.length;
    assert.equal(await count(), everyone);
    assert.ok(JSON.stringify((await bob.get('/api/notifications')).body).includes('Senior unvonini'));

    // Falling below and climbing back is not a second celebration.
    const penalty = await award(ids.boss, 'penalty', { points: -10, comment: 'test' });
    assert.equal(penalty.status, 201);
    assert.equal((await hr.post(`/api/rating/entries/${penalty.body.id}/revoke`)).status, 200);
    assert.equal((await award(ids.boss, 'book')).status, 201);
    assert.equal(await count(), everyone);
  });
});

describe('leaderboard and nominations', () => {
  test('sorted by month points, the branch (office) filter narrows the list', async () => {
    // The office is the employee's branch now.
    const branches = (await hr.get('/api/branches')).body as { id: number; name: string }[];
    const samarqand = branches.find((b) => b.name === 'Samarqand shahar')!;
    assert.equal((await hr.req('PATCH', `/api/employees/${ids.boss}`, { branchId: samarqand.id })).status, 200);
    const { rows } = (await hr.get('/api/rating/leaderboard')).body;
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].monthPoints >= rows[i].monthPoints);
    assert.deepEqual(rows.map((r: { place: number }) => r.place), rows.map((_: unknown, i: number) => i + 1));
    const urgut = (await hr.get(`/api/rating/leaderboard?office=${encodeURIComponent('Samarqand shahar')}`)).body.rows;
    assert.deepEqual(urgut.map((r: { employeeId: number }) => r.employeeId), [ids.boss]);
  });

  test('nominations pick the right people', async () => {
    const { nominations } = (await hr.get('/api/rating/leaderboard')).body;
    const winners = (key: string) =>
      nominations.find((n: { key: string }) => n.key === key).winners.map((w: { employeeId: number }) => w.employeeId);
    assert.deepEqual(winners('innovator'), [ids.alice]);
    assert.deepEqual(winners('general'), [ids.boss]);
    assert.ok(winners('reader').includes(ids.alice));
    assert.ok(!winners('discipline').includes(ids.bob), 'a penalty rules out Temir Intizom');
    assert.ok(winners('discipline').includes(ids.alice));
    assert.deepEqual(winners('clients'), []);
  });

  test('knowledge test points count for Bilim Sherifi and show in its table', async () => {
    const { awardTestPoints } = await import('../src/routes/rating.ts');
    await awardTestPoints(ids.bob, period, 90, pool);
    const board = (await hr.get('/api/rating/leaderboard')).body;
    const bob = board.knowledge.find((k: { employeeId: number }) => k.employeeId === ids.bob);
    assert.equal(bob.testPoints, 10);
    assert.ok(bob.points >= 10);
    const reader = board.nominations.find((n: { key: string }) => n.key === 'reader');
    const top = Math.max(...board.knowledge.map((k: { points: number }) => k.points));
    assert.equal(reader.winners.length > 0, true);
    for (const w of reader.winners) assert.equal(board.knowledge.find((k: { employeeId: number }) => k.employeeId === w.employeeId).points, top);
  });

  test('an empty month has no winners', async () => {
    const { nominations } = (await hr.get('/api/rating/leaderboard?period=2020-01')).body;
    for (const n of nominations) assert.deepEqual(n.winners, []);
  });

  test('dismissed employees leave the leaderboard', async () => {
    await pool.query(`UPDATE employees SET status = 'dismissed', dismissal_date = current_date WHERE id = $1`, [ids.bob]);
    assert.equal(await row(hr, ids.bob), undefined);
    assert.equal((await award(ids.bob, 'book')).status, 400);
  });
});

describe('colleagues see each other and the good news', () => {
  test('every employee sees the staff directory with ranks, without personal data', async () => {
    const alice = await login('alice');
    const r = await alice.get('/api/directory');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.some((x: { fullName: string }) => x.fullName.startsWith('Rahbarov')), 'colleagues, not only own team');
    assert.ok(!r.body.some((x: { fullName: string }) => x.fullName.startsWith('Boboyev')), 'dismissed people are not listed');
    const boss = r.body.find((x: { fullName: string }) => x.fullName.startsWith('Rahbarov'));
    assert.ok(boss.rank.title);
    assert.equal(typeof boss.totalPoints, 'number');
    for (const key of ['phone', 'email', 'address', 'passport', 'birthDate']) assert.ok(!(key in boss), key);
  });

  test('the directory is a points ranking with places; the director and the founder are not in it', async () => {
    const alice = await login('alice');
    const rows = (await alice.get('/api/directory')).body as { fullName: string; totalPoints: number; place: number }[];
    for (let i = 1; i < rows.length; i++) {
      assert.ok(rows[i - 1].totalPoints >= rows[i].totalPoints, 'highest points first');
      assert.equal(rows[i].place, i + 1, 'no shared places, even with equal points');
    }
    assert.equal(rows[0].place, 1);
    await pool.query(`UPDATE users SET role = 'founder' WHERE username = 'boss'`);
    try {
      const after = (await alice.get('/api/directory')).body as { fullName: string }[];
      assert.ok(!after.some((x) => x.fullName.startsWith('Rahbarov')), 'the founder is not ranked');
    } finally {
      await pool.query(`UPDATE users SET role = 'dept_head' WHERE username = 'boss'`);
    }
  });

  test('points earned are announced to everyone; penalties are not', async () => {
    const boss = await login('boss');
    const before = (await boss.get('/api/notifications')).body.items.length;
    assert.equal((await award(ids.alice, 'courtesy')).status, 201);
    const after = (await boss.get('/api/notifications')).body.items;
    assert.equal(after.length, before + 1);
    assert.match(after[0].title, /Aliyev Test \+5 ball oldi: Xushmuomalalik/);
    assert.equal((await award(ids.alice, 'penalty', { points: -5, comment: 'Kechikish' })).status, 201);
    assert.equal((await boss.get('/api/notifications')).body.items.length, before + 1, 'no broadcast for a penalty');
  });
});

describe('ranks set by HR', () => {
  test('HR sets a rank: it is the floor, points can lift it higher, clearing goes back to points', async () => {
    const boss = await login('boss');
    const before = (await boss.get('/api/notifications')).body.items.length;
    const set = await hr.put(`/api/rating/profiles/${ids.alice}`, { basePoints: 0, office: null, assignedRank: 4 });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const card = (await hr.get(`/api/rating/employees/${ids.alice}`)).body;
    assert.equal(card.rank.title, 'Senior');
    assert.equal(card.assignedRank, 4);
    assert.equal(card.nextRank.title, 'Ekspert');
    const row = await (async () => (await hr.get('/api/rating/leaderboard')).body.rows.find((x: { employeeId: number }) => x.employeeId === ids.alice))();
    assert.equal(row.rank.title, 'Senior');
    assert.equal((await boss.get('/api/notifications')).body.items.length, before, 'a rank HR sets is not announced');

    // Points above the assigned rank still count.
    await hr.put(`/api/rating/profiles/${ids.alice}`, { basePoints: 4500, office: null });
    assert.equal((await hr.get(`/api/rating/employees/${ids.alice}`)).body.rank.title, 'Ekspert', 'absent assignedRank keeps it');

    await hr.put(`/api/rating/profiles/${ids.alice}`, { basePoints: 0, office: null, assignedRank: null });
    const back = (await hr.get(`/api/rating/employees/${ids.alice}`)).body;
    assert.equal(back.assignedRank, null);
    assert.notEqual(back.rank.title, 'Senior');
  });

  test('only HR (and the director) set ranks', async () => {
    const alice = await login('alice');
    assert.equal((await alice.put(`/api/rating/profiles/${ids.alice}`, { basePoints: 0, office: null, assignedRank: 5 })).status, 403);
  });
});

describe('home page standings', () => {
  test('day, month and year: points in the window, best first, open to everyone signed in', async () => {
    assert.equal((await award(ids.boss, 'book')).status, 201);
    const alice = await login('alice');
    for (const range of ['day', 'month', 'year', 'total'] as const) {
      const r = await alice.get(`/api/rating/standings?range=${range}`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.range, range);
      const rows = r.body.rows as { employeeId: number; points: number; place: number; rank: { title: string } }[];
      const boss = rows.find((x) => x.employeeId === ids.boss);
      assert.ok(boss && boss.points >= 10, `${range}: ${JSON.stringify(rows)}`);
      assert.ok(boss.rank.title);
      for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].points >= rows[i].points, `${range} sorted`);
      assert.ok(rows.every((x) => x.points !== 0), 'no one without points');
    }
    // A day starts from 0: points given yesterday are no longer in "today", still in the total.
    await pool.query(
      `UPDATE rating_entries SET reviewed_at = now() - interval '1 day', created_at = now() - interval '1 day'
        WHERE employee_id = $1 AND date_trunc('month', now() - interval '1 day') = date_trunc('month', now())`,
      [ids.boss]
    );
    const moved = (await pool.query('SELECT count(*)::int AS n FROM rating_entries WHERE employee_id = $1 AND reviewed_at::date < current_date', [ids.boss])).rows[0].n;
    if (moved) {
      const day = (await alice.get('/api/rating/standings?range=day')).body;
      assert.equal(day.rows.find((x: { employeeId: number }) => x.employeeId === ids.boss), undefined);
      const month = (await alice.get('/api/rating/standings?range=month')).body;
      assert.ok(month.rows.find((x: { employeeId: number }) => x.employeeId === ids.boss).points >= 10);
    }
    assert.equal((await alice.get('/api/rating/standings?range=week')).status, 400);
    assert.equal((await new Client().get('/api/rating/standings')).status, 401);
  });
});
