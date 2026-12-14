/**
 * Recruiting through the Telegram HR bot: a copy of the bot's SQLite schema in a temp
 * folder and a fake Telegram API. Checks that the portal changes the bot's data the way
 * the bot does and sends the bot's own texts.
 *
 *   npm test
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.LOGIN_RATE_LIMIT ??= '1000';

// ---- Fake Telegram ----------------------------------------------------------------------

const BLOCKED = 666;
const GONE = 777;
const calls: { token: string; method: string; body: Record<string, unknown> }[] = [];
let tg: Server;
const startTelegram = () =>
  new Promise<string>((resolve) => {
    tg = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const [, bot, method] = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '') ?? [];
        const body = JSON.parse(raw || '{}');
        calls.push({ token: bot, method, body });
        res.setHeader('content-type', 'application/json');
        if (body.chat_id === BLOCKED) return res.writeHead(403).end(JSON.stringify({ ok: false, description: 'Forbidden: bot was blocked by the user' }));
        if (body.chat_id === GONE) return res.writeHead(403).end(JSON.stringify({ ok: false, description: 'Forbidden: user is deactivated' }));
        res.writeHead(200).end(JSON.stringify({ ok: true, result: {} }));
      });
    }).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(tg.address() as AddressInfo).port}`));
  });

// ---- Bot folder ---------------------------------------------------------------------------

const botDir = mkdtempSync(path.join(tmpdir(), 'hrbot-'));
mkdirSync(path.join(botDir, 'data', 'photos'), { recursive: true });
mkdirSync(path.join(botDir, 'data', 'resumes'), { recursive: true });
writeFileSync(path.join(botDir, 'data', 'photos', '1.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
writeFileSync(path.join(botDir, 'data', 'resumes', '1.pdf'), '%PDF-1.4 test');
writeFileSync(path.join(botDir, 'secret.env'), 'BOT_TOKEN=do-not-leak');
const bot = new DatabaseSync(path.join(botDir, 'data', 'candidates.db'));
// As in /opt/21asr_hr_bot/app/database.py (_SCHEMA + _MIGRATIONS).
bot.exec(`
  CREATE TABLE candidates (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id INTEGER NOT NULL, username TEXT,
    full_name TEXT, birth_date TEXT, address TEXT, languages TEXT, experience TEXT, interests TEXT, phone TEXT,
    photo_path TEXT, education TEXT, desired_position TEXT, long_term TEXT, additional_skills TEXT,
    portfolio_path TEXT, portfolio_text TEXT, ai_score INTEGER, ai_criteria TEXT, ai_summary TEXT,
    ai_recommendation TEXT, pdf_path TEXT, status TEXT DEFAULT 'new', created_at TEXT);
  CREATE TABLE locations (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, address TEXT, phone TEXT,
    interviewer TEXT, latitude REAL, longitude REAL, created_at TEXT);
  CREATE TABLE directions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, head_name TEXT,
    head_phone TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT);
  CREATE TABLE interviews (id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL, direction_id INTEGER,
    direction_name TEXT, head_name TEXT, head_phone TEXT, interview_date TEXT NOT NULL, created_by INTEGER,
    created_at TEXT, interview_time TEXT, created_by_name TEXT);
  CREATE TABLE chat_sessions (candidate_id INTEGER PRIMARY KEY, candidate_telegram_id INTEGER NOT NULL,
    candidate_name TEXT, admin_id INTEGER NOT NULL, active INTEGER DEFAULT 1, updated_at TEXT);`);
const add = bot.prepare(
  `INSERT INTO candidates (telegram_id, full_name, birth_date, phone, desired_position, ai_score, ai_criteria,
     ai_recommendation, photo_path, pdf_path, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
);
add.run(1001, 'Aliyeva Malika Sobirovna', '15.03.1998', '+998 90 123-45-67', 'Buxgalter', 88, '{"tajriba": 9}',
  'SUHBATGA TAKLIF QILISH', 'data/photos/1.jpg', 'data/resumes/1.pdf', 'new', '2026-11-01T10:00:00');
add.run(1002, 'Karimov <b>Bek</b>', 'noma\'lum', '+998 91 000-11-22', 'Kassir', 55, null, 'RAD ETISH', '../secret.env', null, 'new', '2026-11-02T10:00:00');
add.run(BLOCKED, 'Blokladi Botni', '1990-01-01', '+998 93 333-44-55', 'Kassir', 70, null, null, null, null, 'new', '2026-11-03T10:00:00');
add.run(GONE, 'Yoq Hisob', '01.01.1995', null, 'Kassir', 90, null, null, null, null, 'invited', '2026-11-04T10:00:00');
add.run(1005, 'Ochirilgan Nomzod', null, null, null, 20, null, null, null, null, 'deleted', '2026-11-05T10:00:00');
bot.prepare('INSERT INTO chat_sessions (candidate_id, candidate_telegram_id, candidate_name, admin_id, active) VALUES (2, 1002, ?, 42, 1)').run('Karimov');
bot.prepare("INSERT INTO locations (title, address, phone, interviewer, latitude, longitude) VALUES ('Bosh ofis', 'Muqimiy 166', '+998 71 200', 'Nodira', 41.3, 69.2)").run();

process.env.HRBOT_DIR = botDir;
process.env.HRBOT_TOKEN = 'test-token';
process.env.HRBOT_COMPANY = '21-ASR';
process.env.TELEGRAM_API_BASE = await startTelegram();

const { pool } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { hashPassword } = await import('../src/auth.ts');
const { parseBirthDate } = await import('../src/routes/recruiting.ts');

let app: Awaited<ReturnType<typeof buildApp>>;
const PW = 'Parol1234';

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
    let parsed: any = null;
    try {
      parsed = res.body ? res.json() : null;
    } catch {
      parsed = res.body;
    }
    return { status: res.statusCode, body: parsed, headers: res.headers, raw: res.rawPayload };
  }
  get = (url: string) => this.req('GET', url);
  post = (url: string, body: unknown = {}) => this.req('POST', url, body);
  put = (url: string, body: unknown) => this.req('PUT', url, body);
  del = (url: string) => this.req('DELETE', url);
}

async function login(username: string) {
  const c = new Client();
  const r = await c.post('/api/auth/login', { username, password: PW });
  assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.body)}`);
  return c;
}

let hr: Client;
let director: Client;
const status = (cid: number) => (bot.prepare('SELECT status FROM candidates WHERE id = ?').get(cid) as { status: string }).status;
const last = () => calls[calls.length - 1];

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  app = await buildApp({ logger: false });
  const h = await hashPassword(PW);
  await pool.query(
    `INSERT INTO users (username, password_hash, role, must_change_password) VALUES ('hradmin', $1, 'hr_admin', false), ('boss', $1, 'director', false)`,
    [h]
  );
  hr = await login('hradmin');
  director = await login('boss');
});

after(async () => {
  await app.close();
  await pool.end();
  bot.close();
  tg.close();
  rmSync(botDir, { recursive: true, force: true });
});

describe('candidates from the bot', () => {
  test('lists as the bot does: deleted hidden, top by score, search by name or phone', async () => {
    let r = await hr.get('/api/recruiting/candidates');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.total, 4);
    assert.equal(r.body.items[0].fullName, 'Yoq Hisob', 'newest first');
    assert.equal(r.body.counts.deleted, 1);
    r = await hr.get('/api/recruiting/candidates?filter=top');
    assert.deepEqual(r.body.items.map((c: { aiScore: number }) => c.aiScore), [90, 88]);
    r = await hr.get('/api/recruiting/candidates?q=malika');
    assert.equal(r.body.total, 1);
    r = await hr.get('/api/recruiting/candidates?q=901234');
    assert.equal(r.body.items[0].fullName, 'Aliyeva Malika Sobirovna');
    r = await hr.get('/api/recruiting/candidates?filter=deleted');
    assert.equal(r.body.items[0].fullName, 'Ochirilgan Nomzod');
  });

  test('card has the answers, AI result, interviews and files', async () => {
    const r = await hr.get('/api/recruiting/candidates/1');
    assert.equal(r.body.desiredPosition, 'Buxgalter');
    assert.deepEqual(r.body.aiCriteria, { tajriba: 9 });
    assert.equal(r.body.hasPhoto, true);
    assert.equal(r.body.hasResume, true);
    const photo = await hr.get('/api/recruiting/candidates/1/files/photo');
    assert.equal(photo.status, 200);
    assert.equal(photo.headers['content-type'], 'image/jpeg');
    const pdf = await hr.get('/api/recruiting/candidates/1/files/resume');
    assert.equal(pdf.headers['content-type'], 'application/pdf');
  });

  test("a stored path cannot reach outside the bot's data folder", async () => {
    const r = await hr.get('/api/recruiting/candidates/2');
    assert.equal(r.body.hasPhoto, false);
    const f = await hr.get('/api/recruiting/candidates/2/files/photo');
    assert.equal(f.status, 404);
    assert.ok(!String(f.raw).includes('do-not-leak'));
  });

  test('employees see nothing; the director works as HR', async () => {
    const made = await hr.post('/api/employees', {
      lastName: 'Xodimov', firstName: 'Oddiy', birthDate: '1990-05-10', gender: 'male', hireDate: '2020-01-15',
      account: { username: 'emp1', password: PW, role: 'employee' },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    await pool.query("UPDATE users SET must_change_password = false WHERE username = 'emp1'");
    const emp = await login('emp1');
    assert.equal((await emp.get('/api/recruiting/candidates')).status, 403);
    assert.equal((await emp.get('/api/recruiting/candidates/1/files/photo')).status, 403);
    assert.equal((await director.get('/api/recruiting/candidates')).status, 200);
    // The director acts as HR: past the permission check, a wrong status is a 400.
    assert.equal((await director.post('/api/recruiting/candidates/1/status', { status: 'bogus' })).status, 400);
  });
});

describe('decisions and messages', () => {
  test("hiring sends the bot's congratulation and is logged", async () => {
    const r = await hr.post('/api/recruiting/candidates/1/status', { status: 'accepted' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.notified, true);
    assert.equal(status(1), 'accepted');
    assert.equal(last().token, 'test-token');
    assert.equal(last().body.chat_id, 1001);
    assert.match(String(last().body.text), /Tabriklaymiz, Aliyeva Malika Sobirovna!/);
    assert.match(String(last().body.text), /21-ASR jamoasiga <b>ishga qabul qilindingiz<\/b>/);
    const card = await hr.get('/api/recruiting/candidates/1');
    assert.equal(card.body.messages.at(-1).kind, 'accepted');
    assert.equal(card.body.messages.at(-1).createdBy, 'hradmin');
  });

  test('rejecting ends the live chat, as the bot does; names are escaped', async () => {
    const r = await hr.post('/api/recruiting/candidates/2/status', { status: 'rejected' });
    assert.equal(r.body.notified, true);
    assert.equal((bot.prepare('SELECT active FROM chat_sessions WHERE candidate_id = 2').get() as { active: number }).active, 0);
    assert.match(String(last().body.text), /Hurmatli Karimov &lt;b&gt;Bek&lt;\/b&gt;,/);
    const m = await hr.post('/api/recruiting/candidates/2/messages', { text: 'Salom' });
    assert.equal(m.status, 400, 'no messages to rejected candidates');
  });

  test('reserve and delete send nothing; a deleted candidate can be brought back', async () => {
    const before = calls.length;
    await hr.post('/api/recruiting/candidates/3/status', { status: 'reserved' });
    assert.equal(status(3), 'reserved');
    await hr.post('/api/recruiting/candidates/5/status', { status: 'new' });
    assert.equal(status(5), 'new');
    assert.equal(calls.length, before);
    const bad = await hr.post('/api/recruiting/candidates/1/status', { status: 'new' });
    assert.equal(bad.status, 400, 'an accepted candidate is not reset');
  });

  test('an unreachable candidate: the decision stays, HR sees why the message failed', async () => {
    const r = await hr.post('/api/recruiting/candidates/4/status', { status: 'rejected' });
    assert.equal(r.status, 200);
    assert.equal(r.body.notified, false);
    assert.equal(r.body.reason, "bu nomzodning Telegram hisobi o'chirilgan/faol emas");
    assert.equal(status(4), 'rejected');
  });

  test('HR writes to a candidate; the text is sent as plain text', async () => {
    const r = await hr.post('/api/recruiting/candidates/1/messages', { text: 'Ertaga <10:00> da keling' });
    assert.equal(r.body.sent, true);
    assert.equal(last().body.text, "💬 <b>HR bo'limidan xabar:</b>\n\nErtaga &lt;10:00&gt; da keling");
  });
});

describe('invitations and interviews', () => {
  test('invite with a saved location sends the address and the map pin', async () => {
    await hr.post('/api/recruiting/candidates/5/status', { status: 'new' });
    const locs = (await hr.get('/api/recruiting/locations')).body;
    const n = calls.length;
    const r = await hr.post('/api/recruiting/candidates/5/invite', { mode: 'location', locationId: locs[0].id });
    assert.equal(r.body.sent, true, JSON.stringify(r.body));
    assert.equal(status(5), 'invited');
    assert.equal(calls.length, n + 2);
    assert.match(String(calls[n].body.text), /^📅 <b>Suhbatga taklif<\/b>\n\nAssalomu alaykum, Ochirilgan Nomzod!/);
    assert.match(String(calls[n].body.text), /📍 Manzil: Muqimiy 166/);
    assert.equal(calls[n + 1].method, 'sendLocation');
  });

  test('an invite that does not arrive leaves the status as it was', async () => {
    await hr.post('/api/recruiting/candidates/3/status', { status: 'new' });
    const r = await hr.post('/api/recruiting/candidates/3/invite', { mode: 'template' });
    assert.equal(r.body.sent, false);
    assert.equal(r.body.reason, "nomzod botni bloklagan bo'lishi mumkin");
    assert.equal(status(3), 'new');
  });

  test('directions: unique names, soft delete keeps old interviews', async () => {
    const d = await hr.post('/api/recruiting/directions', { name: 'Buxgalteriya', headName: 'Rahimov', headPhone: '+998 90 1' });
    assert.equal(d.status, 201);
    assert.equal((await hr.post('/api/recruiting/directions', { name: 'buxgalteriya' })).status, 409);
    const i = await hr.post('/api/recruiting/candidates/3/interviews', { directionId: d.body.id, date: '2026-11-12', time: '10:30' });
    assert.equal(i.status, 201, JSON.stringify(i.body));
    assert.equal(status(3), 'invited', 'a new candidate called in becomes invited');
    const row = bot.prepare('SELECT * FROM interviews WHERE id = ?').get(i.body.id) as Record<string, unknown>;
    assert.equal(row.direction_name, 'Buxgalteriya');
    assert.equal(row.head_name, 'Rahimov');
    assert.equal(row.created_by_name, 'hradmin (portal)');
    assert.match(String(row.created_at), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);

    await hr.put(`/api/recruiting/directions/${d.body.id}`, { name: 'Moliya', headName: 'Rahimov', headPhone: null });
    await hr.del(`/api/recruiting/directions/${d.body.id}`);
    assert.equal((await hr.get('/api/recruiting/directions')).body.length, 0);
    const list = await hr.get('/api/recruiting/interviews?from=2026-11-01&to=2026-11-30');
    assert.equal(list.body.items[0].directionName, 'Buxgalteriya', 'the snapshot stays');
    assert.equal(list.body.items[0].candidateName, 'Blokladi Botni');
  });

  test('an interview is moved and removed in place', async () => {
    const d = await hr.post('/api/recruiting/directions', { name: 'Savdo' });
    const i = await hr.post('/api/recruiting/candidates/1/interviews', { directionId: d.body.id, date: '2026-11-13' });
    assert.equal(status(1), 'accepted', 'decided candidates keep their status');
    const u = await hr.put(`/api/recruiting/interviews/${i.body.id}`, { directionId: d.body.id, date: '2026-11-14', time: '15:00' });
    assert.equal(u.status, 200);
    const card = await hr.get('/api/recruiting/candidates/1');
    assert.equal(card.body.interviewList[0].date, '2026-11-14');
    assert.equal(card.body.interviewList[0].time, '15:00');
    assert.equal((await hr.del(`/api/recruiting/interviews/${i.body.id}`)).status, 200);
    assert.equal((await hr.del(`/api/recruiting/interviews/${i.body.id}`)).status, 404);
  });

  test('locations are added and removed; coordinates come in pairs', async () => {
    assert.equal((await hr.post('/api/recruiting/locations', { title: 'Urgut', latitude: 39.4 })).status, 400);
    const l = await hr.post('/api/recruiting/locations', { title: 'Urgut', address: 'Markaz', latitude: 39.4, longitude: 67.2 });
    assert.equal(l.status, 201);
    assert.equal((await hr.del(`/api/recruiting/locations/${l.body.id}`)).status, 200);
  });

  test('reports in Excel and PDF', async () => {
    for (const type of ['candidates', 'interviews']) {
      for (const format of ['xlsx', 'pdf']) {
        const r = await hr.get(`/api/recruiting/export?type=${type}&format=${format}&from=2026-11-01&to=2026-11-30`);
        assert.equal(r.status, 200, `${type}.${format}`);
      }
    }
  });
});

describe('hired candidate becomes an employee', () => {
  test('birth dates the bot stored are understood when they are real dates', () => {
    assert.equal(parseBirthDate('15.03.1998'), '1998-03-15');
    assert.equal(parseBirthDate('1998-03-15'), '1998-03-15');
    assert.equal(parseBirthDate('31.02.1998'), null);
    assert.equal(parseBirthDate("noma'lum"), null);
    assert.equal(parseBirthDate('01.01.2025'), null, 'too young to be real');
  });

  test('once, from an accepted candidate, with what the bot knows', async () => {
    assert.equal((await hr.post('/api/recruiting/candidates/5/hire')).status, 400, 'not accepted yet');
    const r = await hr.post('/api/recruiting/candidates/1/hire');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const e = (await hr.get(`/api/employees/${r.body.employeeId}`)).body;
    assert.equal(e.lastName, 'Aliyeva');
    assert.equal(e.firstName, 'Malika Sobirovna');
    assert.equal(e.birthDate, '1998-03-15');
    assert.equal(e.gender, null);
    assert.deepEqual(e.incompleteFields, ['gender', 'hire_date']);
    assert.equal((await hr.post('/api/recruiting/candidates/1/hire')).status, 409);
    assert.equal((await hr.get('/api/recruiting/candidates/1')).body.employeeId, r.body.employeeId);
  });
});

describe('the director has the same rights as HR in settings', () => {
  test('users, logins and the audit log are readable; changes pass the permission check', async () => {
    assert.equal((await director.get('/api/users')).status, 200);
    assert.equal((await director.get('/api/login-history')).status, 200);
    assert.equal((await director.get('/api/audit-log')).status, 200);
    assert.equal((await director.post('/api/users', { username: 'x', password: 'Parol1234', role: 'hr_admin' })).status, 400);
    assert.equal((await director.post('/api/users/bulk-employee-accounts', { password: 'qisqa' })).status, 400);
    assert.equal((await director.post('/api/departments', { name: '' })).status, 400);
  });
});

describe('the director gives points and corrects attendance', () => {
  test('both work for the director exactly as for HR', async () => {
    const { rows } = await pool.query("SELECT employee_id FROM users WHERE username = 'emp1'");
    const employeeId = rows[0].employee_id;
    const meta = await director.get('/api/rating/meta');
    const points = await director.post('/api/rating/entries', { employeeId, period: meta.body.currentPeriod, criterion: 'book' });
    assert.equal(points.status, 201, JSON.stringify(points.body));
    assert.equal(points.body.status, 'approved', 'counts at once, as from HR');

    const fix = await director.post('/api/attendance/manual', { employeeId, date: '2026-11-02', time: '08:00', note: 'Terminal ishlamadi' });
    assert.equal(fix.status, 201, JSON.stringify(fix.body));
    const list = await director.get('/api/attendance/manual?date=2026-11-02');
    assert.equal(list.body[0].createdBy, 'boss');
    assert.equal((await director.del(`/api/attendance/manual/${fix.body.id}`)).status, 200);
  });
});

describe('HR notes on candidates', () => {
  test('notes are added, shown on the card and in the list, and removed', async () => {
    const r = await hr.post('/api/recruiting/candidates/3/notes', { text: "Suhbatda yaxshi taassurot qoldirdi" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const card = await hr.get('/api/recruiting/candidates/3');
    assert.equal(card.body.notes[0].body, 'Suhbatda yaxshi taassurot qoldirdi');
    assert.equal(card.body.notes[0].createdBy, 'hradmin');
    const list = await hr.get('/api/recruiting/candidates?q=Blokladi');
    assert.equal(list.body.items[0].lastNote, 'Suhbatda yaxshi taassurot qoldirdi');
    assert.equal((await hr.del(`/api/recruiting/candidates/3/notes/${r.body.id}`)).status, 200);
    assert.equal((await hr.get('/api/recruiting/candidates/3')).body.notes.length, 0);
    assert.equal((await hr.post('/api/recruiting/candidates/3/notes', { text: '   ' })).status, 400);
  });

  test('a status change can carry its reason', async () => {
    const r = await hr.post('/api/recruiting/candidates/3/status', { status: 'reserved', note: 'Keyingi oy qayta ko\'rib chiqamiz' });
    assert.equal(r.status, 200);
    const n = (await hr.get('/api/recruiting/candidates/3')).body.notes[0];
    assert.equal(n.status, 'reserved');
    assert.equal(n.body, "Keyingi oy qayta ko'rib chiqamiz");
  });

  test('the director writes notes as HR; employees cannot', async () => {
    assert.equal((await director.post('/api/recruiting/candidates/3/notes', { text: 'Direktor izohi' })).status, 201);
    const emp = await login('emp1');
    assert.equal((await emp.post('/api/recruiting/candidates/3/notes', { text: 'x' })).status, 403);
  });
});
