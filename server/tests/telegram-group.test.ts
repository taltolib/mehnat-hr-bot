/**
 * Reports to the company Telegram group: a fake Telegram API, a copy of the HR bot's tables.
 *
 *   npm test
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.LOGIN_RATE_LIMIT ??= '1000';

const sent: { token: string; body: Record<string, unknown> }[] = [];
const tg = { fail: false };
let server: Server;
const base = await new Promise<string>((resolve) => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (tg.fail) return res.writeHead(500).end(JSON.stringify({ ok: false, description: 'Internal' }));
      sent.push({ token: /^\/bot([^/]+)\//.exec(req.url ?? '')?.[1] ?? '', body: JSON.parse(raw) });
      res.writeHead(200).end(JSON.stringify({ ok: true, result: {} }));
    });
  }).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
});

const botDir = mkdtempSync(path.join(tmpdir(), 'hrbot-tg-'));
mkdirSync(path.join(botDir, 'data'));
const bot = new DatabaseSync(path.join(botDir, 'data', 'candidates.db'));
bot.exec(`
  CREATE TABLE candidates (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id INTEGER NOT NULL, full_name TEXT,
    desired_position TEXT, ai_score INTEGER, status TEXT DEFAULT 'new', created_at TEXT);
  CREATE TABLE interviews (id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL, direction_id INTEGER,
    direction_name TEXT, head_name TEXT, head_phone TEXT, interview_date TEXT NOT NULL, created_by INTEGER,
    created_at TEXT, interview_time TEXT, created_by_name TEXT);`);
const addCandidate = bot.prepare('INSERT INTO candidates (telegram_id, full_name, desired_position, ai_score, created_at) VALUES (?, ?, ?, ?, ?)');
addCandidate.run(1, 'Eski Nomzod', 'Kassir', 50, '2026-10-01T10:00:00');
addCandidate.run(2, 'Yangi <Nomzod>', 'Buxgalter', 85, '2026-11-10T15:00:00');
bot.prepare("INSERT INTO interviews (candidate_id, direction_name, interview_date, interview_time) VALUES (2, 'Moliya', '2026-11-11', '10:30')").run();

process.env.HRBOT_DIR = botDir;
process.env.TELEGRAM_API_BASE = base;
process.env.TELEGRAM_GROUP_BOT_TOKEN = 'group-token';
process.env.TELEGRAM_GROUP_CHAT_ID = '-100777';
process.env.TELEGRAM_TOPIC_DAVOMAT = '11';
process.env.TELEGRAM_TOPIC_REYTING = '13';
process.env.TELEGRAM_TOPIC_NOMZODLAR = '14';

const { pool } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { hashPassword } = await import('../src/auth.ts');
const { flushOutbox, postReports, tickGroup } = await import('../src/telegramGroup.ts');

let app: Awaited<ReturnType<typeof buildApp>>;
const PW = 'Parol1234';
let cookie = '';
const hr = async (method: string, url: string, body?: unknown) => {
  const r = await app.inject({ method: method as 'GET', url, payload: body as object, headers: cookie ? { cookie } : {} });
  const set = r.headers['set-cookie'];
  if (set) cookie = String(Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: r.statusCode, body: r.body ? r.json() : null };
};
const byThread = (thread: number) => sent.filter((m) => m.body.message_thread_id === thread).map((m) => String(m.body.text));
let ids: Record<string, number> = {};

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  app = await buildApp({ logger: false });
  await pool.query(`INSERT INTO users (username, password_hash, role, must_change_password) VALUES ('hradmin', $1, 'hr_admin', false)`, [await hashPassword(PW)]);
  assert.equal((await hr('POST', '/api/auth/login', { username: 'hradmin', password: PW })).status, 200);
  for (const [key, last, first] of [['ali', 'Aliyev', 'Vali'], ['kar', 'Karimova', 'Nodira']]) {
    const r = await hr('POST', '/api/employees', { lastName: last, firstName: first, birthDate: '1990-05-10', gender: 'male', hireDate: '2020-01-15' });
    ids = { ...ids, [key]: r.body.id };
  }
  await hr('POST', '/api/attendance/manual', { employeeId: ids.ali, date: '2026-11-10', time: '08:30', note: 'Sinov uchun' });
});

after(async () => {
  await app.close();
  await pool.end();
  bot.close();
  server.close();
  rmSync(botDir, { recursive: true, force: true });
});

describe('reports to the Telegram group', () => {
  test('one report goes to each topic, in the group, through its own bot', async () => {
    await postReports('manual', { today: '2026-11-10', minutes: 19 * 60 });
    assert.equal(await flushOutbox(), 3);
    assert.ok(sent.every((m) => m.token === 'group-token' && m.body.chat_id === '-100777'));

    const [att] = byThread(11);
    assert.match(att, /Davomat — 10-noyabr, seshanba/);
    assert.match(att, /Kechikdi: <b>1<\/b>/);
    assert.match(att, /Aliyev Vali — 30 daq\./);
    assert.match(att, /<b>Kelmaganlar:<\/b>\n• Karimova Nodira/);

    const [cand] = byThread(14);
    assert.match(cand, /yangi arizalar: <b>1<\/b>/, 'the first report looks back 24 hours, not the whole history');
    assert.match(cand, /Yangi &lt;Nomzod&gt; — Buxgalter, AI: 85\/100/);
    assert.match(cand, /Ertangi suhbatlar — 11-noyabr/);
    assert.match(cand, /10:30 — Yangi &lt;Nomzod&gt; \(Moliya\)/);

    assert.equal(byThread(13).length, 1);
  });

  test('the same report is never posted twice; the next one shows only what is new', async () => {
    await postReports('manual', { today: '2026-11-10', minutes: 19 * 60 });
    assert.equal(await flushOutbox(), 0);
    addCandidate.run(3, 'Uchinchi Nomzod', 'Savdo', 70, '2026-11-11T08:00:00');
    await postReports('0900', { today: '2026-11-11', minutes: 9 * 60 });
    await flushOutbox();
    const cand = byThread(14).at(-1)!;
    assert.match(cand, /yangi arizalar: <b>1<\/b>\n• Uchinchi Nomzod/);
    assert.match(cand, /Bugungi suhbatlar — 11-noyabr/);
  });

  test('09:00 and 19:00 every day, caught up within three hours, never twice', async () => {
    const n = sent.length;
    await tickGroup({ today: '2026-11-12', minutes: 8 * 60 + 59 });
    await flushOutbox();
    assert.equal(sent.length, n, 'not before 09:00');
    await tickGroup({ today: '2026-11-12', minutes: 9 * 60 + 1 });
    await tickGroup({ today: '2026-11-12', minutes: 9 * 60 + 2 });
    await flushOutbox();
    assert.equal(sent.length, n + 3, 'three topics once');
    await tickGroup({ today: '2026-11-12', minutes: 15 * 60 });
    await flushOutbox();
    assert.equal(sent.length, n + 3, 'nothing between the slots');
    await tickGroup({ today: '2026-11-12', minutes: 21 * 60 });
    await flushOutbox();
    assert.equal(sent.length, n + 6, 'the evening report, caught up');
  });

  test('a new rank is posted at once', async () => {
    // Starting points set by HR are not celebrated; points earned on top of them are.
    assert.equal((await hr('PUT', `/api/rating/profiles/${ids.kar}`, { basePoints: 95, office: null })).status, 200);
    const meta = await hr('GET', '/api/rating/meta');
    const r = await hr('POST', '/api/rating/entries', { employeeId: ids.kar, period: meta.body.currentPeriod, criterion: 'book' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    await flushOutbox();
    assert.match(byThread(13).at(-1)!, /Nodira Karimova <b>Junior<\/b> unvonini qo'lga kiritdi/);
  });

  test('Telegram down: the post waits and goes out later', async () => {
    tg.fail = true;
    await postReports('retry', { today: '2026-11-13', minutes: 9 * 60 });
    assert.equal(await flushOutbox(), 0);
    const waiting = await pool.query('SELECT count(*)::int AS n FROM telegram_outbox WHERE sent_at IS NULL AND attempts = 1');
    assert.equal(waiting.rows[0].n, 3);
    tg.fail = false;
    assert.equal(await flushOutbox(), 3);
  });
});
