/**
 * API integration tests against a throwaway database (TEST_DATABASE_URL).
 * Covers the spec's acceptance criteria for roles and access control.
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
process.env.UPLOAD_DIR = 'storage/test-uploads';

const { pool } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { hashPassword } = await import('../src/auth.ts');

type App = Awaited<ReturnType<typeof buildApp>>;
let app: App;

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function multipartBody(filename: string, content: Buffer) {
  const boundary = '----hrtest' + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

class Client {
  cookie = '';
  async upload(url: string, filename: string, content: Buffer) {
    const { body, contentType } = multipartBody(filename, content);
    const res = await app.inject({
      method: 'POST',
      url,
      payload: body,
      headers: { 'content-type': contentType, ...(this.cookie ? { cookie: this.cookie } : {}) },
    });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  }
  async raw(url: string) {
    return app.inject({ method: 'GET', url, headers: this.cookie ? { cookie: this.cookie } : {} });
  }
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
  patch = (url: string, body: unknown) => this.req('PATCH', url, body);
  put = (url: string, body: unknown) => this.req('PUT', url, body);
}

async function login(username: string, password: string) {
  const c = new Client();
  const r = await c.post('/api/auth/login', { username, password });
  assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.body)}`);
  return c;
}

const PW = 'Parol1234';
const ids: Record<string, number> = {};

function emp(lastName: string, departmentId: number | null, extra: Record<string, unknown> = {}) {
  return {
    lastName,
    firstName: 'Test',
    birthDate: '1990-05-10',
    gender: 'male',
    hireDate: '2020-01-15',
    departmentId,
    ...extra,
  };
}

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  app = await buildApp({ logger: false });
  await pool.query(
    `INSERT INTO users (username, password_hash, role, must_change_password) VALUES ('hradmin', $1, 'hr_admin', false)`,
    [await hashPassword(PW)]
  );
});

after(async () => {
  const { rm } = await import('node:fs/promises');
  await rm('storage/test-uploads', { recursive: true, force: true });
  await app.close();
  await pool.end();
});

describe('auth', () => {
  test('login attempts are rate limited per IP + username', async () => {
    const limited = await buildApp({ logger: false, loginRateLimit: 3 });
    try {
      let last = 0;
      for (let i = 0; i < 4; i++) {
        last = (await limited.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nobody', password: 'x' } })).statusCode;
        if (last === 429) break;
      }
      assert.equal(last, 429);
      // A different username from the same IP is not affected.
      const other = await limited.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'hradmin', password: PW } });
      assert.equal(other.statusCode, 200);
    } finally {
      await limited.close();
    }
  });

  test('wrong password is rejected and logged', async () => {
    const c = new Client();
    const r = await c.post('/api/auth/login', { username: 'hradmin', password: 'wrong' });
    assert.equal(r.status, 401);
    const { rows } = await pool.query(`SELECT success FROM login_history WHERE username = 'hradmin'`);
    assert.ok(rows.some((x) => x.success === false));
  });

  test('anonymous requests get 401', async () => {
    assert.equal((await new Client().get('/api/employees')).status, 401);
  });

  test('foreign origin cannot log in (CSRF guard)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hradmin', password: PW },
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(res.statusCode, 403);
  });
});

describe('HR admin manages org and employees', () => {
  test('setup departments, positions, employees with accounts', async () => {
    const hr = await login('hradmin', PW);
    const finance = await hr.post('/api/departments', { name: "Moliya bo'limi" });
    const it = await hr.post('/api/departments', { name: "IT bo'limi" });
    assert.equal(finance.status, 201);
    ids.finance = finance.body.id;
    ids.it = it.body.id;

    const pos = await hr.post('/api/positions', { title: 'Mutaxassis', level: 'specialist', departmentId: ids.finance });
    assert.equal(pos.status, 201);

    const make = async (key: string, lastName: string, dept: number | null, username: string, role: string) => {
      const r = await hr.post('/api/employees', {
        ...emp(lastName, dept, { passportSeries: 'AA', passportNumber: '1234567' }),
        account: { username, password: PW, role },
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      ids[key] = r.body.id;
    };
    await make('director', 'Direktorov', null, 'director', 'director');
    await make('finHead', 'Boshliqov', ids.finance, 'finhead', 'dept_head');
    await make('finEmp', 'Xodimov', ids.finance, 'finemp', 'employee');
    await make('itEmp', 'Dasturchiyev', ids.it, 'itemp', 'employee');
    await make('manager', 'Menejerov', ids.it, 'manager', 'employee');
    await make('operator', 'Operatorov', ids.it, 'operator', 'employee');
    await hr.patch(`/api/employees/${ids.operator}`, { managerId: ids.manager });

    // New accounts must change their password first.
    const c = await login('finemp', PW);
    assert.equal((await c.get('/api/employees')).body.code, 'PASSWORD_CHANGE_REQUIRED');
    await pool.query(`UPDATE users SET must_change_password = false`);
  });

  test('duplicate username is rejected', async () => {
    const hr = await login('hradmin', PW);
    const r = await hr.post('/api/employees', { ...emp('Ikkinchi', ids.it), account: { username: 'finemp', password: PW } });
    assert.equal(r.status, 409);
    // Transaction rolled back: no orphan employee was created.
    const { rows } = await pool.query(`SELECT 1 FROM employees WHERE last_name = 'Ikkinchi'`);
    assert.equal(rows.length, 0);
  });

  test('weak password is rejected', async () => {
    const hr = await login('hradmin', PW);
    const r = await hr.post('/api/users', { username: 'weak', password: '123', role: 'director' });
    assert.equal(r.status, 400);
  });
});

describe('role-based visibility (acceptance criteria 1, 2, 8)', () => {
  test('director sees every department and employee', async () => {
    const c = await login('director', PW);
    const r = await c.get('/api/employees');
    assert.equal(r.body.total, 6);
  });

  test('department head sees work info but no personal data; the director sees all, as HR', async () => {
    const hr = await login('hradmin', PW);
    await hr.patch(`/api/employees/${ids.finEmp}`, { phone: '+998 90 000 00 01', address: 'Toshkent', familyStatus: 'Oilali' });
    const d = await login('director', PW);
    const full = await d.get(`/api/employees/${ids.finEmp}`);
    assert.equal(full.body.phone, '+998 90 000 00 01');
    assert.equal(full.body.passport.series, 'AA');
    for (const who of ['finhead']) {
      const c = await login(who, PW);
      const r = await c.get(`/api/employees/${ids.finEmp}`);
      assert.equal(r.status, 200, who);
      assert.equal(r.body.lastName, 'Xodimov');
      assert.equal(r.body.departmentId, ids.finance);
      for (const key of ['passport', 'phone', 'email', 'address', 'familyStatus']) {
        assert.equal(r.body[key], null, `${who} sees ${key}`);
      }
    }
  });

  test('department head sees only their own department', async () => {
    const c = await login('finhead', PW);
    const r = await c.get('/api/employees');
    const names = r.body.items.map((e: { lastName: string }) => e.lastName).sort();
    assert.deepEqual(names, ['Boshliqov', 'Xodimov']);
    assert.equal((await c.get(`/api/employees/${ids.itEmp}`)).status, 404);
  });

  test('employee sees only themselves, including own passport', async () => {
    const c = await login('finemp', PW);
    const r = await c.get('/api/employees');
    assert.equal(r.body.total, 1);
    assert.equal(r.body.items[0].passport.number, '1234567');
    assert.equal((await c.get(`/api/employees/${ids.finHead}`)).status, 404);
  });

  test('HR viewing passport is written to the audit log', async () => {
    const hr = await login('hradmin', PW);
    await hr.get(`/api/employees/${ids.itEmp}`);
    const { rows } = await pool.query(
      `SELECT 1 FROM audit_log WHERE action = 'view_confidential' AND entity_id = $1`,
      [String(ids.itEmp)]
    );
    assert.equal(rows.length, 1);
  });
});

describe('editing permissions', () => {
  test('employee can update own contacts but not position or department', async () => {
    const c = await login('finemp', PW);
    const ok = await c.patch(`/api/employees/${ids.finEmp}`, { phone: '+998 90 111 22 33' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.phone, '+998 90 111 22 33');
    await c.patch(`/api/employees/${ids.finEmp}`, { departmentId: ids.it });
    const after = await c.get(`/api/employees/${ids.finEmp}`);
    assert.equal(after.body.departmentId, ids.finance);
  });

  test('department head edits work details of their staff, not personal data or HR positions', async () => {
    const c = await login('finhead', PW);
    const before = (await (await login('hradmin', PW)).get(`/api/employees/${ids.finEmp}`)).body;
    const r = await c.patch(`/api/employees/${ids.finEmp}`, { phone: '000', vacationDaysLeft: 17 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = (await (await login('hradmin', PW)).get(`/api/employees/${ids.finEmp}`)).body;
    assert.equal(after.vacationDaysLeft, 17);
    assert.equal(after.phone, before.phone, 'personal data stays with HR');
    // Outside their department: not visible, so not editable.
    assert.equal((await c.patch(`/api/employees/${ids.itEmp}`, { vacationDaysLeft: 1 })).status, 404);
    // A position that would give HR rights is HR's call.
    const hr = await login('hradmin', PW);
    const hrPos = await hr.post('/api/positions', { title: 'HR', level: 'chief_specialist', departmentId: null });
    const posId = hrPos.body.id ?? (await hr.get('/api/positions')).body.find((p: { title: string }) => p.title === 'HR').id;
    assert.equal((await c.patch(`/api/employees/${ids.finEmp}`, { positionId: posId })).status, 403);
    await hr.patch(`/api/employees/${ids.finEmp}`, { vacationDaysLeft: before.vacationDaysLeft });
  });

  test('non-HR roles cannot create employees or users; the director can, as HR', async () => {
    const c = await login('finhead', PW);
    assert.equal((await c.post('/api/employees', emp('Yangi', ids.it))).status, 403);
    assert.equal((await c.post('/api/users', { username: 'x1x', password: PW, role: 'hr_admin' })).status, 403);
    // Allowed past the permission check: an incomplete form is a 400, not a 403.
    const d = await login('director', PW);
    assert.equal((await d.post('/api/employees', {})).status, 400);
    assert.equal((await d.post('/api/users', { username: 'x', password: PW, role: 'employee' })).status, 400);
  });

  test('HR edit is recorded in the audit log with the change', async () => {
    const hr = await login('hradmin', PW);
    await hr.patch(`/api/employees/${ids.itEmp}`, { familyStatus: 'Oilali' });
    const { rows } = await pool.query(
      `SELECT details FROM audit_log WHERE action = 'update' AND entity = 'employee' AND entity_id = $1`,
      [String(ids.itEmp)]
    );
    assert.deepEqual(rows.at(-1).details.familyStatus, { from: null, to: 'Oilali' });
  });

  test('PATCH without status keeps the current status', async () => {
    const hr = await login('hradmin', PW);
    await hr.patch(`/api/employees/${ids.itEmp}`, { status: 'on_leave' });
    const r = await hr.patch(`/api/employees/${ids.itEmp}`, { address: 'Toshkent' });
    assert.equal(r.body.status, 'on_leave');
  });
});

describe('archive (acceptance criterion 3)', () => {
  async function addDismissalOrder(hr: Client, employeeId: number, opts: { upload?: boolean } = {}) {
    const doc = await hr.post('/api/documents', {
      employeeId,
      category: 'dismissal_order',
      title: "Ishdan bo'shatish buyrug'i",
    });
    assert.equal(doc.status, 201, JSON.stringify(doc.body));
    if (opts.upload !== false) {
      const up = await hr.upload(`/api/documents/${doc.body.id}/file`, 'buyruq.pdf', PDF);
      assert.equal(up.status, 200, JSON.stringify(up.body));
    }
    return doc.body.id as number;
  }

  async function makeTempEmployee(hr: Client, lastName: string) {
    const r = await hr.post('/api/employees', emp(lastName, ids.it));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id as number;
  }

  test('archive without dismissal order file is refused', async () => {
    const hr = await login('hradmin', PW);
    const id = await makeTempEmployee(hr, 'Arxivsiz');
    const r = await hr.post(`/api/employees/${id}/archive`, { dismissalDate: '2026-11-01', reason: 'Ariza' });
    assert.equal(r.status, 400);
  });

  test('archive with dismissal_order row but no file is refused', async () => {
    const hr = await login('hradmin', PW);
    const id = await makeTempEmployee(hr, 'ArxivFaylsiz');
    await addDismissalOrder(hr, id, { upload: false });
    const r = await hr.post(`/api/employees/${id}/archive`, { dismissalDate: '2026-11-01', reason: 'Ariza' });
    assert.equal(r.status, 400);
  });

  test('archive with only rejected dismissal_order is refused', async () => {
    const hr = await login('hradmin', PW);
    const id = await makeTempEmployee(hr, 'ArxivRad');
    const docId = await addDismissalOrder(hr, id);
    assert.equal((await hr.post(`/api/documents/${docId}/review`, { status: 'rejected', comment: 'Noto\'g\'ri' })).status, 200);
    const r = await hr.post(`/api/employees/${id}/archive`, { dismissalDate: '2026-11-01', reason: 'Ariza' });
    assert.equal(r.status, 400);
  });

  test('archiving blocks the account and ends its sessions', async () => {
    const emp = await login('itemp', PW);
    const hr = await login('hradmin', PW);
    await addDismissalOrder(hr, ids.itEmp);
    const r = await hr.post(`/api/employees/${ids.itEmp}/archive`, { dismissalDate: '2026-11-01', reason: 'Ariza' });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'dismissed');
    assert.equal(r.body.account.isBlocked, true);

    assert.equal((await emp.get('/api/auth/me')).status, 401);
    const relogin = await new Client().post('/api/auth/login', { username: 'itemp', password: PW });
    assert.equal(relogin.status, 403);
  });

  test('archived employees are hidden by default and listed on request', async () => {
    const hr = await login('hradmin', PW);
    // 3 throwaway staff from refusal tests stay active; itEmp is dismissed.
    assert.equal((await hr.get('/api/employees')).body.total, 8);
    assert.equal((await hr.get('/api/employees?status=dismissed')).body.total, 1);
  });

  test('prior filed dismissal_order still allows archive after restore', async () => {
    const hr = await login('hradmin', PW);
    const id = await makeTempEmployee(hr, 'ArxivQayta');
    await addDismissalOrder(hr, id);
    assert.equal((await hr.post(`/api/employees/${id}/archive`, { dismissalDate: '2026-11-01', reason: 'Ariza' })).status, 200);
    assert.equal((await hr.post(`/api/employees/${id}/restore`)).status, 200);
    const again = await hr.post(`/api/employees/${id}/archive`, { dismissalDate: '2026-11-15', reason: 'Qayta' });
    assert.equal(again.status, 200);
    assert.equal(again.body.status, 'dismissed');
  });

  test('cannot delete a department that still has staff', async () => {
    const hr = await login('hradmin', PW);
    const r = await hr.req('DELETE', `/api/departments/${ids.finance}`);
    assert.equal(r.status, 409);
  });

  test('last HR admin cannot be blocked', async () => {
    const hr = await login('hradmin', PW);
    const { rows } = await pool.query(`SELECT id FROM users WHERE username = 'director'`);
    await hr.patch(`/api/users/${rows[0].id}`, { role: 'director' });
    const self = await pool.query(`SELECT id FROM users WHERE username = 'hradmin'`);
    const r = await hr.patch(`/api/users/${self.rows[0].id}`, { isBlocked: true });
    assert.equal(r.status, 400);
  });
});

describe('documents, certificates, leave, courses', () => {
  test('confidential documents: the department head and director see them, other staff do not', async () => {
    const emp = await login('finemp', PW);
    const a = await emp.post('/api/documents', { employeeId: ids.finEmp, category: 'narcology', title: 'Narkologiya', issuedDate: '2026-01-10', expiryDate: '2027-01-10' });
    const b = await emp.post('/api/documents', { employeeId: ids.finEmp, category: 'diploma', title: 'TDIU diplomi' });
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);

    const own = await emp.get('/api/documents');
    assert.equal(own.body.length, 2);
    assert.ok(own.body.every((d: { status: string }) => d.status === 'pending'));

    const head = await login('finhead', PW);
    assert.deepEqual(
      (await head.get('/api/documents')).body.map((d: { category: string }) => d.category).sort(),
      ['diploma', 'narcology'],
      'the department head sees all documents of their staff'
    );
    const other = await login('manager', PW);
    assert.ok(!(await other.get('/api/documents')).body.some((d: { category: string }) => d.category === 'narcology'));
    const dir = await login('director', PW);
    assert.equal((await dir.get(`/api/documents?employeeId=${ids.finEmp}`)).body.length, 2, 'the director sees confidential ones, as HR');
    const hr = await login('hradmin', PW);
    assert.equal((await hr.get(`/api/documents?employeeId=${ids.finEmp}`)).body.length, 2);
  });

  test('HR can create a dismissal_order document', async () => {
    const hr = await login('hradmin', PW);
    const r = await hr.post('/api/documents', {
      employeeId: ids.finEmp,
      category: 'dismissal_order',
      title: "Ishdan bo'shatish buyrug'i",
    });
    assert.equal(r.status, 201);
  });

  test('director can create a dismissal_order for another employee (archive flow)', async () => {
    const dir = await login('director', PW);
    const ok = await dir.post('/api/documents', {
      employeeId: ids.finEmp,
      category: 'dismissal_order',
      title: "Ishdan bo'shatish buyrug'i",
    });
    assert.equal(ok.status, 201);
    const blocked = await dir.post('/api/documents', {
      employeeId: ids.finEmp,
      category: 'diploma',
      title: 'Boshqa hujjat',
    });
    assert.equal(blocked.status, 403);
  });

  test('employee cannot submit documents for someone else; only HR approves', async () => {
    const emp = await login('finemp', PW);
    const r = await emp.post('/api/documents', { employeeId: ids.finHead, category: 'other', title: 'Begona' });
    assert.equal(r.status, 404);
    const [doc] = (await emp.get('/api/documents')).body;
    assert.equal((await emp.post(`/api/documents/${doc.id}/review`, { status: 'approved' })).status, 403);
    const hr = await login('hradmin', PW);
    assert.equal((await hr.post(`/api/documents/${doc.id}/review`, { status: 'approved' })).status, 200);
  });

  test('department head can send a certificate for their staff (pending)', async () => {
    const head = await login('finhead', PW);
    const r = await head.post('/api/certificates', { employeeId: ids.finEmp, title: 'ACCA F3', provider: 'ACCA', issuedDate: '2026-03-01' });
    assert.equal(r.status, 201);
    const list = await (await login('finemp', PW)).get('/api/certificates');
    assert.equal(list.body[0].status, 'pending');
  });

  test('approving annual leave deducts vacation days; rejecting restores them', async () => {
    const emp = await login('finemp', PW);
    const r = await emp.post('/api/leave-requests', { employeeId: ids.finEmp, leaveType: 'annual', startDate: '2026-12-01', endDate: '2026-12-05', reason: "Rejali ta'til" });
    assert.equal(r.status, 201);
    const hr = await login('hradmin', PW);
    await hr.post(`/api/leave-requests/${r.body.id}/review`, { status: 'approved' });
    assert.equal((await hr.get(`/api/employees/${ids.finEmp}`)).body.vacationDaysLeft, 16);
    await hr.post(`/api/leave-requests/${r.body.id}/review`, { status: 'rejected' });
    assert.equal((await hr.get(`/api/employees/${ids.finEmp}`)).body.vacationDaysLeft, 21);
  });

  test('course progress is tracked per employee', async () => {
    const hr = await login('hradmin', PW);
    const c = await hr.post('/api/courses', { title: 'Excel', category: 'IT', instructor: 'Trener', durationHours: 10 });
    const emp = await login('finemp', PW);
    await emp.post(`/api/courses/${c.body.id}/progress`, {});
    const r = await emp.post(`/api/courses/${c.body.id}/progress`, {});
    assert.equal(r.body.myProgress, 40);
    const head = await login('finhead', PW);
    const course = (await head.get('/api/courses')).body.find((x: { id: number }) => x.id === c.body.id);
    assert.equal(course.myProgress, null);
    assert.equal(course.enrolledCount, 1);
  });

  test('other requests (no dates) are accepted, reviewed, and kept out of attendance', async () => {
    const emp = await login('finemp', PW);
    const noSubject = await emp.post('/api/leave-requests', { employeeId: ids.finEmp, leaveType: 'other', reason: 'Matn' });
    assert.equal(noSubject.status, 400);
    const noDates = await emp.post('/api/leave-requests', { employeeId: ids.finEmp, leaveType: 'annual', reason: 'Sanasiz' });
    assert.equal(noDates.status, 400);
    const long = 'Uzoq matn. '.repeat(150);
    const r = await emp.post('/api/leave-requests', {
      employeeId: ids.finEmp, leaveType: 'material_aid', startDate: '2026-12-01', endDate: '2026-12-02', reason: long,
    });
    assert.equal(r.status, 201);
    const o = await emp.post('/api/leave-requests', { employeeId: ids.finEmp, leaveType: 'other', subject: 'Ish joyi', reason: 'Monitor kerak' });
    assert.equal(o.status, 201);
    const mine = (await emp.get('/api/leave-requests')).body;
    const aid = mine.find((x: { id: number }) => x.id === r.body.id);
    assert.equal(aid.startDate, null);
    assert.equal(aid.daysCount, null);
    assert.equal(aid.reason, long.trim());
    assert.equal(mine.find((x: { id: number }) => x.id === o.body.id).subject, 'Ish joyi');
    const hr = await login('hradmin', PW);
    const before = (await hr.get(`/api/employees/${ids.finEmp}`)).body.vacationDaysLeft;
    assert.equal((await hr.post(`/api/leave-requests/${r.body.id}/review`, { status: 'approved' })).status, 200);
    assert.equal((await hr.get(`/api/employees/${ids.finEmp}`)).body.vacationDaysLeft, before);
  });

  test('HR assigns a course to several employees; employees see it as assigned', async () => {
    const hr = await login('hradmin', PW);
    const c = await hr.post('/api/courses', { title: 'Muloqot', category: 'Soft skills', instructor: 'Trener', durationHours: 4 });
    const put = await hr.put(`/api/courses/${c.body.id}/assignees`, { employeeIds: [ids.finEmp, ids.finHead] });
    assert.equal(put.status, 200);
    assert.equal(put.body.added, 2);
    const again = await hr.put(`/api/courses/${c.body.id}/assignees`, { employeeIds: [ids.finEmp, ids.finHead] });
    assert.equal(again.body.added, 0);
    const emp = await login('finemp', PW);
    assert.equal((await emp.put(`/api/courses/${c.body.id}/assignees`, { employeeIds: [ids.finEmp] })).status, 403);
    let mine = (await emp.get('/api/courses')).body.find((x: { id: number }) => x.id === c.body.id);
    assert.equal(mine.assignedToMe, true);
    assert.equal(mine.assignees.length, 1, 'an employee sees only themselves among the assignees');
    assert.equal((await hr.get('/api/courses')).body.find((x: { id: number }) => x.id === c.body.id).assignees.length, 2);
    assert.equal(mine.enrolledCount, 2);
    // finEmp made progress, so dropping both keeps finEmp's enrollment but not the assignment.
    await emp.post(`/api/courses/${c.body.id}/progress`, {});
    await hr.put(`/api/courses/${c.body.id}/assignees`, { employeeIds: [] });
    mine = (await emp.get('/api/courses')).body.find((x: { id: number }) => x.id === c.body.id);
    assert.equal(mine.assignedToMe, false);
    assert.equal(mine.assignees.length, 0);
    assert.equal(mine.enrolledCount, 1);
    assert.equal((await hr.put(`/api/courses/${c.body.id}/assignees`, { employeeIds: [999999] })).status, 400);
  });
});

describe('evaluation merged into points (acceptance criterion 6)', () => {
  test('the old evaluation criteria are points criteria, with no repeats', async () => {
    const hr = await login('hradmin', PW);
    const criteria = (await hr.get('/api/rating/meta')).body.criteria as { key: string; label: string }[];
    const keys = criteria.map((c) => c.key);
    for (const k of ['work_quality', 'manager_score', 'rules', 'execution', 'development', 'knowledge_test']) assert.ok(keys.includes(k), k);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(new Set(criteria.map((c) => c.label.toLowerCase())).size, criteria.length);
    assert.equal((await hr.get('/api/evaluations')).status, 404, 'the old page is gone');
  });

  test('department head scores own staff; HR confirms; once a month; not themselves or other departments', async () => {
    const head = await login('finhead', PW);
    const period = '2026-11';
    const r = await head.post('/api/rating/entries', { employeeId: ids.finEmp, period, criterion: 'work_quality', points: 10, comment: 'Yaxshi' });
    assert.equal(r.status, 201);
    assert.equal(r.body.status, 'pending');
    assert.equal((await head.post('/api/rating/entries', { employeeId: ids.finEmp, period, criterion: 'work_quality', points: 5 })).status, 409);
    assert.equal((await head.post('/api/rating/entries', { employeeId: ids.finEmp, period, criterion: 'work_quality', points: 7 })).status, 400);
    assert.equal((await head.post('/api/rating/entries', { employeeId: ids.finHead, period, criterion: 'manager_score', comment: 'x' })).status, 403);
    assert.equal((await head.post('/api/rating/entries', { employeeId: ids.itEmp, period, criterion: 'manager_score' })).status, 404);
  });
});

describe('direct managers (customer roles: Menejer -> Operator/Stajyor)', () => {
  test('customer positions are seeded', async () => {
    const hr = await login('hradmin', PW);
    const titles = (await hr.get('/api/positions')).body.map((p: { title: string }) => p.title);
    for (const t of ['HR', 'Direktor', 'Bosh buxgalter', 'Buxgalter', 'Menejer', 'Operator', 'Stajyor']) {
      assert.ok(titles.includes(t), t);
    }
  });

  test('manager sees direct reports (work info only) but not other colleagues', async () => {
    const m = await login('manager', PW);
    const list = (await m.get('/api/employees')).body.items.map((e: { lastName: string }) => e.lastName).sort();
    assert.deepEqual(list, ['Menejerov', 'Operatorov']);
    const op = (await m.get(`/api/employees/${ids.operator}`)).body;
    assert.equal(op.passport, null);
    assert.equal(op.phone, null);
  });

  test('operator does not see their manager or anyone else', async () => {
    const o = await login('operator', PW);
    assert.equal((await o.get('/api/employees')).body.total, 1);
    assert.equal((await o.get(`/api/employees/${ids.manager}`)).status, 404);
  });

  test('manager scores direct reports only; the director may, as HR', async () => {
    const body = { period: '2026-11', criterion: 'manager_score', points: 10 };
    const m = await login('manager', PW);
    assert.equal((await m.post('/api/rating/entries', { ...body, employeeId: ids.operator })).status, 201);
    assert.equal((await m.post('/api/rating/entries', { ...body, employeeId: ids.finEmp })).status, 404);
    const d = await login('director', PW);
    assert.equal((await d.post('/api/rating/entries', { ...body, points: 999, employeeId: ids.operator })).status, 400, 'allowed, the points are invalid');
  });
});

describe('file uploads (spec §12: PDF/JPG/PNG; acceptance criteria 4, 8)', () => {
  test('employee uploads a scan of their own document and can download it', async () => {
    const emp = await login('finemp', PW);
    const doc = await emp.post('/api/documents', { employeeId: ids.finEmp, category: 'diploma', title: 'Bakalavr diplomi' });
    const up = await emp.upload(`/api/documents/${doc.body.id}/file`, 'diplom.pdf', PDF);
    assert.equal(up.status, 200, JSON.stringify(up.body));
    ids.diplomaDoc = doc.body.id;

    const list = (await emp.get('/api/documents')).body.find((d: { id: number }) => d.id === doc.body.id);
    assert.equal(list.fileName, 'diplom.pdf');
    assert.equal(list.fileType, 'application/pdf');

    const dl = await emp.raw(`/api/documents/${doc.body.id}/file`);
    assert.equal(dl.statusCode, 200);
    assert.equal(dl.headers['content-type'], 'application/pdf');
    assert.match(String(dl.headers['content-disposition']), /attachment/);
    assert.deepEqual(dl.rawPayload, PDF);
  });

  test('a renamed non-PDF file is rejected by content, not extension', async () => {
    const emp = await login('finemp', PW);
    const doc = await emp.post('/api/documents', { employeeId: ids.finEmp, category: 'other', title: 'Soxta' });
    const r = await emp.upload(`/api/documents/${doc.body.id}/file`, 'virus.pdf', Buffer.from('MZ not a pdf'));
    assert.equal(r.status, 415);
  });

  test("other staff cannot download an employee's confidential document; the department head can", async () => {
    const emp = await login('finemp', PW);
    const doc = await emp.post('/api/documents', { employeeId: ids.finEmp, category: 'criminal_record', title: 'Sudlanmaganlik' });
    await emp.upload(`/api/documents/${doc.body.id}/file`, 'sud.pdf', PDF);
    const c = await login('manager', PW);
    assert.equal((await c.raw(`/api/documents/${doc.body.id}/file`)).statusCode, 404);
    assert.equal((await c.upload(`/api/documents/${doc.body.id}/file`, 'x.pdf', PDF)).status, 404);
    const head = await login('finhead', PW);
    assert.equal((await head.raw(`/api/documents/${doc.body.id}/file`)).statusCode, 200);
    const hr = await login('hradmin', PW);
    assert.equal((await hr.raw(`/api/documents/${doc.body.id}/file`)).statusCode, 200);
    const { rows } = await pool.query(
      `SELECT 1 FROM audit_log WHERE action = 'view_confidential' AND entity = 'document' AND entity_id = $1`,
      [String(doc.body.id)]
    );
    assert.equal(rows.length, 2, 'both the head and HR opening it are logged');
  });

  test('after approval only HR can replace the file; re-uploading a rejected one resubmits it', async () => {
    const hr = await login('hradmin', PW);
    const emp = await login('finemp', PW);
    await hr.post(`/api/documents/${ids.diplomaDoc}/review`, { status: 'approved' });
    assert.equal((await emp.upload(`/api/documents/${ids.diplomaDoc}/file`, 'yangi.pdf', PDF)).status, 403);

    await hr.post(`/api/documents/${ids.diplomaDoc}/review`, { status: 'rejected', comment: 'Skan oqilmaydi' });
    assert.equal((await emp.upload(`/api/documents/${ids.diplomaDoc}/file`, 'aniq.png', PNG)).status, 200);
    const d = (await emp.get('/api/documents')).body.find((x: { id: number }) => x.id === ids.diplomaDoc);
    assert.equal(d.status, 'pending');
    assert.equal(d.fileName, 'aniq.png');
    // The replaced file row is gone (no orphans).
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM files WHERE original_name = 'diplom.pdf'`);
    assert.equal(rows[0].n, 0);
  });

  test('certificate and leave request scans', async () => {
    const emp = await login('finemp', PW);
    const cert = await emp.post('/api/certificates', { employeeId: ids.finEmp, title: 'IELTS 7.0', provider: 'British Council', issuedDate: '2026-02-01' });
    assert.equal((await emp.upload(`/api/certificates/${cert.body.id}/file`, 'ielts.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).status, 200);
    const leave = await emp.post('/api/leave-requests', { employeeId: ids.finEmp, leaveType: 'sick', startDate: '2026-11-02', endDate: '2026-11-03', reason: 'Shamollash' });
    assert.equal((await emp.upload(`/api/leave-requests/${leave.body.id}/file`, 'varaqa.pdf', PDF)).status, 200);
    const head = await login('finhead', PW);
    assert.equal((await head.raw(`/api/leave-requests/${leave.body.id}/file`)).statusCode, 200);
    const m = await login('manager', PW);
    assert.equal((await m.raw(`/api/certificates/${cert.body.id}/file`)).statusCode, 404);
  });

  test('profile photo: only JPG/PNG, only self or HR', async () => {
    const emp = await login('finemp', PW);
    assert.equal((await emp.upload(`/api/employees/${ids.finEmp}/photo`, 'me.pdf', PDF)).status, 415);
    assert.equal((await emp.upload(`/api/employees/${ids.finEmp}/photo`, 'me.png', PNG)).status, 200);
    assert.equal((await emp.upload(`/api/employees/${ids.finHead}/photo`, 'x.png', PNG)).status, 403);
    assert.equal((await emp.get(`/api/employees/${ids.finEmp}`)).body.hasPhoto, true);
    const d = await login('director', PW);
    const photo = await d.raw(`/api/employees/${ids.finEmp}/photo`);
    assert.equal(photo.statusCode, 200);
    assert.equal(photo.headers['content-type'], 'image/png');
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM files WHERE original_name = 'me.pdf'`);
    assert.equal(rows[0].n, 0);
  });
});

describe('leave: director has the same rights as HR', () => {
  test('director submits for an employee and approves; nobody reviews their own request', async () => {
    const d = await login('director', PW);
    const r = await d.post('/api/leave-requests', { employeeId: ids.operator, leaveType: 'business_trip', startDate: '2026-12-10', endDate: '2026-12-12', reason: 'Samarqand filiali' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await d.post(`/api/leave-requests/${r.body.id}/review`, { status: 'approved' })).status, 200);

    const own = await d.post('/api/leave-requests', { employeeId: ids.director, leaveType: 'annual', startDate: '2026-12-20', endDate: '2026-12-25', reason: 'Yillik tatil' });
    assert.equal((await d.post(`/api/leave-requests/${own.body.id}/review`, { status: 'approved' })).status, 403);
    const hr = await login('hradmin', PW);
    assert.equal((await hr.post(`/api/leave-requests/${own.body.id}/review`, { status: 'approved' })).status, 200);

    const head = await login('finhead', PW);
    assert.equal((await head.post(`/api/leave-requests/${r.body.id}/review`, { status: 'rejected' })).status, 403);
  });
});

describe('attendance from the Face ID terminal (Hikvision export)', () => {
  const MON = '2026-11-02';
  const csv = [
    'Person ID;Name;Department;Time;Attendance Status',
    `;Test Xodimov;Moliya;${MON} 08:05:12;Check-in`,
    `;Test Xodimov;Moliya;${MON} 18:10:40;Check-out`,
    `;Boshliqov Test;Moliya;${MON} 08:30:00;Check-in`,
    `;Операторов Тест;IT;${MON} 07:55:00;Check-in`,
    `;Noma'lum Odam;;${MON} 08:00:00;Check-in`,
    `;Test Xodimov;Moliya;${MON} 08:05:12;Check-in`,
    `D-1;Ruler Big;;${MON} 07:50:00;Check-in`,
  ].join('\r\n');

  test('only HR imports; names match in any order and in Cyrillic; duplicates are skipped', async () => {
    const hr = await login('hradmin', PW);
    await hr.patch(`/api/employees/${ids.director}`, { devicePersonId: 'D-1' });
    const head = await login('finhead', PW);
    assert.equal((await head.upload('/api/attendance/import', 'davomat.csv', Buffer.from(csv))).status, 403);

    const r = await hr.upload('/api/attendance/import', 'davomat.csv', Buffer.from(csv));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.total, 7);
    assert.equal(r.body.duplicate, 1);
    assert.equal(r.body.matched, 5);
    assert.deepEqual(r.body.unmatchedNames, [{ name: "Noma'lum Odam", count: 1 }]);

    const again = await hr.upload('/api/attendance/import', 'davomat.csv', Buffer.from(csv));
    assert.equal(again.body.duplicate, 7);
  });

  test('daily report: present, late, absent; first in / last out', async () => {
    const hr = await login('hradmin', PW);
    const r = await hr.get(`/api/attendance/daily?date=${MON}`);
    const by = Object.fromEntries(r.body.items.map((i: { employeeId: number }) => [i.employeeId, i]));
    assert.equal(by[ids.finEmp].status, 'present');
    assert.equal(by[ids.finEmp].firstIn, '08:05');
    assert.equal(by[ids.finEmp].lastOut, '18:10');
    assert.equal(by[ids.finHead].status, 'late');
    assert.equal(by[ids.finHead].lateMinutes, 30);
    assert.equal(by[ids.operator].status, 'present');
    assert.equal(by[ids.director].status, 'present'); // matched by terminal person id
    assert.equal(by[ids.manager].status, 'absent');
    assert.equal(by[ids.itEmp], undefined); // archived employees are not listed
  });

  test('HR links an unknown terminal name once; past check-ins are matched', async () => {
    const hr = await login('hradmin', PW);
    const [u] = (await hr.get('/api/attendance/unmatched')).body;
    assert.equal(u.name, "Noma'lum Odam");
    const r = await hr.post('/api/attendance/aliases', { nameKey: u.nameKey, employeeId: ids.manager });
    assert.equal(r.body.linked, 1);
    const day = await hr.get(`/api/attendance/daily?date=${MON}`);
    assert.equal(day.body.items.find((i: { employeeId: number }) => i.employeeId === ids.manager).status, 'present');
    assert.equal((await hr.get('/api/attendance/unmatched')).body.length, 0);
  });

  test('xlsx export with separate Date and Time columns', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Report');
    ws.addRow(['Hisobot: Davomat']);
    ws.addRow(['ID', 'Ism', 'Sana', 'Vaqt']);
    ws.addRow(['', 'Xodimov Test', '2026-11-03', '08:20:00']);
    ws.addRow(['', 'Xodimov Test', new Date(Date.UTC(2026, 10, 3)), '17:00']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const hr = await login('hradmin', PW);
    const r = await hr.upload('/api/attendance/import', 'hisobot.xlsx', buf);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.matched, 2);
    const day = (await hr.get('/api/attendance/daily?date=2026-11-03')).body.items.find(
      (i: { employeeId: number }) => i.employeeId === ids.finEmp
    );
    assert.equal(day.status, 'late');
    assert.equal(day.earlyLeaveMinutes, 60);
  });

  test('approved leave and days off are not counted as absence', async () => {
    const hr = await login('hradmin', PW);
    const leaveDay = (await hr.get('/api/attendance/daily?date=2026-12-10')).body.items.find(
      (i: { employeeId: number }) => i.employeeId === ids.operator
    );
    assert.equal(leaveDay.status, 'leave');
    assert.equal(leaveDay.leaveType, 'business_trip');
    const sunday = (await hr.get('/api/attendance/daily?date=2026-11-01')).body;
    assert.ok(sunday.items.every((i: { status: string }) => i.status === 'weekend'));
  });

  test('visibility: employee sees only own month; department head only their department', async () => {
    const emp = await login('finemp', PW);
    const own = await emp.get(`/api/attendance/employee/${ids.finEmp}?month=2026-11`);
    assert.equal(own.status, 200);
    assert.equal(own.body.totals.present, 1);
    assert.equal(own.body.totals.late, 1);
    assert.equal((await emp.get(`/api/attendance/employee/${ids.finHead}?month=2026-11`)).status, 404);
    const daily = (await emp.get(`/api/attendance/daily?date=${MON}`)).body.items;
    assert.deepEqual(daily.map((i: { employeeId: number }) => i.employeeId), [ids.finEmp]);

    const head = await login('finhead', PW);
    const names = (await head.get(`/api/attendance/daily?date=${MON}`)).body.items.map((i: { fullName: string }) => i.fullName).sort();
    assert.deepEqual(names, ['Boshliqov Test', 'Xodimov Test']);
  });

  test('work schedule is configurable by HR', async () => {
    const hr = await login('hradmin', PW);
    const s = await hr.req('PUT', '/api/attendance/settings', { workStart: '09:00', workEnd: '18:00', workDays: [1, 2, 3, 4, 5, 6], lateGraceMinutes: 5 });
    assert.equal(s.status, 200);
    const r = await hr.get(`/api/attendance/daily?date=${MON}`);
    assert.equal(r.body.items.find((i: { employeeId: number }) => i.employeeId === ids.finHead).status, 'present');
    const bad = await hr.req('PUT', '/api/attendance/settings', { workStart: '18:00', workEnd: '09:00', workDays: [1], lateGraceMinutes: 5 });
    assert.equal(bad.status, 400);
    await hr.req('PUT', '/api/attendance/settings', { workStart: '08:00', workEnd: '18:00', workDays: [1, 2, 3, 4, 5], lateGraceMinutes: 10 });
  });
});

describe('notifications and reminders (spec §8, acceptance criterion 5)', () => {
  type N = { id: number; kind: string; title: string; readAt: string | null };
  const mine = async (c: Client) => (await c.get('/api/notifications?limit=200')).body as { unread: number; items: N[] };

  test('birthday reminders at 30/7/1 days go to HR once; on the day the employee is congratulated', async () => {
    const hr = await login('hradmin', PW);
    const run = (today: string) => hr.post('/api/notifications/run-reminders', { today });
    assert.ok((await run('2026-04-10')).body.created >= 1); // finEmp born 1990-05-10 -> 30 days
    assert.equal((await run('2026-04-10')).body.created, 0); // deduplicated
    const hrN = await mine(hr);
    assert.ok(hrN.items.some((n) => n.kind === 'birthday' && n.title.includes('Xodimov Test') && n.title.includes('30 kun')));

    await run('2026-05-10');
    const emp = await login('finemp', PW);
    assert.ok((await mine(emp)).items.some((n) => n.kind === 'birthday' && n.title.includes('tabriklaymiz')));
    // Other employees do not get someone else's birthday reminders.
    const op = await login('operator', PW);
    assert.ok(!(await mine(op)).items.some((n) => n.title.includes('Xodimov Test')));
  });

  test('document expiry: 30 days before and after expiry, to HR and the owner', async () => {
    const hr = await login('hradmin', PW);
    await hr.post('/api/notifications/run-reminders', { today: '2026-12-11' }); // narcology doc expires 2027-01-10
    await hr.post('/api/notifications/run-reminders', { today: '2027-01-11' });
    const emp = await login('finemp', PW);
    const titles = (await mine(emp)).items.filter((n) => n.kind === 'doc_expiry').map((n) => n.title);
    assert.ok(titles.some((t) => t.includes('30 kun')), JSON.stringify(titles));
    assert.ok(titles.some((t) => t.includes("o'tdi")));
    assert.ok((await mine(hr)).items.some((n) => n.kind === 'doc_expiry' && n.title.includes('Xodimov Test')));
    // The director does not get reminders about confidential documents.
    const d = await login('director', PW);
    assert.ok(!(await mine(d)).items.some((n) => n.kind === 'doc_expiry'));
  });

  test('events: new hire to director, review decision to owner, announcement to everyone', async () => {
    const d = await login('director', PW);
    assert.ok((await mine(d)).items.some((n) => n.kind === 'new_employee' && n.title.includes('Xodimov Test')));
    const emp = await login('finemp', PW);
    assert.ok((await mine(emp)).items.some((n) => n.kind === 'review' && n.title.includes('tasdiqlandi')));

    const hr = await login('hradmin', PW);
    await hr.post('/api/announcements', { title: 'Yig\'ilish', summary: 'Juma kuni soat 10:00 da', category: 'hr', authorName: 'HR' });
    assert.ok((await mine(emp)).items.some((n) => n.kind === 'announcement'));
    assert.ok(!(await mine(hr)).items.some((n) => n.kind === 'announcement')); // not to the author
  });

  test('HR is told about submissions; employee marks notifications read', async () => {
    const emp = await login('finemp', PW);
    await emp.post('/api/certificates', { employeeId: ids.finEmp, title: 'Excel kursi', provider: 'Coursera', issuedDate: '2026-10-01' });
    const hr = await login('hradmin', PW);
    assert.ok((await mine(hr)).items.some((n) => n.kind === 'submission' && n.title.includes('sertifikat')));

    const before = await mine(emp);
    assert.ok(before.unread > 0);
    await emp.post(`/api/notifications/${before.items[0].id}/read`);
    assert.equal((await mine(emp)).unread, before.unread - 1);
    // Cannot mark someone else's notification.
    const other = await login('operator', PW);
    await other.post(`/api/notifications/${before.items[1].id}/read`);
    assert.equal((await mine(emp)).unread, before.unread - 1);
    await emp.post('/api/notifications/read-all');
    assert.equal((await mine(emp)).unread, 0);
  });

  test('only HR (and the director) trigger reminders manually', async () => {
    const d = await login('finhead', PW);
    assert.equal((await d.post('/api/notifications/run-reminders', {})).status, 403);
  });
});

describe('position history (spec §5Б)', () => {
  test('changing position closes the previous entry and notifies the employee', async () => {
    const hr = await login('hradmin', PW);
    const positions = (await hr.get('/api/positions')).body as { id: number; title: string }[];
    const buxgalter = positions.find((p) => p.title === 'Buxgalter')!;
    await hr.patch(`/api/employees/${ids.finEmp}`, { positionId: buxgalter.id });

    const emp = await login('finemp', PW);
    const hist = (await emp.get(`/api/employees/${ids.finEmp}/history`)).body;
    assert.equal(hist.length, 2);
    assert.equal(hist[0].positionTitle, 'Buxgalter');
    assert.equal(hist[0].endDate, null);
    assert.notEqual(hist[1].endDate, null);
    assert.equal(hist[1].startDate, '2020-01-15');
    assert.ok((await emp.get('/api/notifications')).body.items.some((n: { kind: string }) => n.kind === 'position_change'));

    // Editing an unrelated field adds no history entry.
    await hr.patch(`/api/employees/${ids.finEmp}`, { address: 'Chilonzor' });
    assert.equal((await emp.get(`/api/employees/${ids.finEmp}/history`)).body.length, 2);
    // Others cannot read it.
    const op = await login('operator', PW);
    assert.equal((await op.get(`/api/employees/${ids.finEmp}/history`)).status, 404);
  });
});

describe('reports in Excel and PDF (spec §9, acceptance criterion 7)', () => {
  const TYPES = ['employees', 'by_department', 'hires_dismissals', 'ratings', 'certificates', 'missing_documents', 'expiring', 'timesheet'];

  async function sheetText(buf: Buffer): Promise<string> {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const out: string[] = [];
    wb.worksheets[0].eachRow((row) => out.push((row.values as unknown[]).slice(1).map((v) => String(v ?? '')).join('|')));
    return out.join('\n');
  }

  test('every report renders as .xlsx and .pdf for HR', async () => {
    const hr = await login('hradmin', PW);
    for (const t of TYPES) {
      const x = await hr.raw(`/api/reports/${t}?format=xlsx&month=2026-11&from=2020-01-01&to=2026-12-31&days=400`);
      assert.equal(x.statusCode, 200, `${t} xlsx: ${x.body.slice(0, 200)}`);
      assert.equal(x.rawPayload.subarray(0, 2).toString(), 'PK', t);
      const pdf = await hr.raw(`/api/reports/${t}?format=pdf&month=2026-11`);
      assert.equal(pdf.statusCode, 200, `${t} pdf: ${pdf.body.slice(0, 200)}`);
      assert.equal(pdf.rawPayload.subarray(0, 5).toString(), '%PDF-', t);
    }
  });

  test('report content: employee list, missing documents, timesheet codes', async () => {
    const hr = await login('hradmin', PW);
    const list = await sheetText((await hr.raw('/api/reports/employees?format=xlsx')).rawPayload);
    assert.match(list, /Xodimov Test/);
    assert.match(list, /Telefon/);
    assert.doesNotMatch(list, /Dasturchiyev/); // archived, not in the active list
    const all = await sheetText((await hr.raw('/api/reports/employees?format=xlsx&status=all')).rawPayload);
    assert.match(all, /Dasturchiyev/);

    const missing = await sheetText((await hr.raw('/api/reports/missing_documents?format=xlsx')).rawPayload);
    assert.match(missing, /Boshliqov Test/); // has no documents at all

    const ts = await sheetText((await hr.raw('/api/reports/timesheet?format=xlsx&month=2026-11')).rawPayload);
    const line = ts.split('\n').find((l) => l.startsWith('Xodimov Test'))!;
    const cells = line.split('|');
    assert.equal(cells[1], 'D'); // 1 Nov 2026 is a Sunday
    assert.equal(cells[2], '+'); // 2 Nov present
    assert.equal(cells[3], 'K'); // 3 Nov late
  });

  test('reports are for HR and the director only', async () => {
    const head = await login('finhead', PW);
    assert.equal((await head.get('/api/reports')).status, 403);
    assert.equal((await head.raw('/api/reports/employees?format=xlsx')).statusCode, 403);
    assert.equal((await head.raw('/api/reports/expiring?format=xlsx&days=400')).statusCode, 403);

    const d = await login('director', PW);
    assert.equal((await d.raw('/api/reports/employees?format=pdf')).statusCode, 200);
    const types = (await d.get('/api/reports')).body.map((r: { type: string }) => r.type);
    assert.ok(types.includes('missing_documents'), 'the director has HR reports too');

    const emp = await login('finemp', PW);
    assert.equal((await emp.raw('/api/reports/employees?format=xlsx')).statusCode, 403);
    assert.equal((await emp.raw('/api/reports/nonexistent')).statusCode, 403);
  });
});

describe('education records (spec §5В)', () => {
  test('employee adds own education with diploma scan; HR approves; others see per scope', async () => {
    const emp = await login('finemp', PW);
    const r = await emp.post('/api/education', {
      employeeId: ids.finEmp, institution: 'Toshkent davlat iqtisodiyot universiteti', degree: 'bachelor',
      specialty: 'Buxgalteriya hisobi', field: 'Iqtisodiyot', diplomaNumber: 'B-1234567', graduationYear: 2012,
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await emp.upload(`/api/education/${r.body.id}/file`, 'diplom.pdf', PDF)).status, 200);
    let list = (await emp.get('/api/education')).body;
    assert.equal(list[0].status, 'pending');
    assert.equal(list[0].fileName, 'diplom.pdf');

    assert.equal((await emp.post('/api/education', { employeeId: ids.finHead, institution: 'X Univ', degree: 'master', specialty: 'Huquq', graduationYear: 2010 })).status, 403);

    const hr = await login('hradmin', PW);
    await hr.post(`/api/education/${r.body.id}/review`, { status: 'approved' });
    list = (await emp.get('/api/education')).body;
    assert.equal(list[0].status, 'approved');
    // approved: only HR may delete or replace the scan
    assert.equal((await emp.req('DELETE', `/api/education/${r.body.id}`)).status, 403);
    assert.equal((await emp.upload(`/api/education/${r.body.id}/file`, 'boshqa.pdf', PDF)).status, 403);

    const head = await login('finhead', PW);
    assert.equal((await head.get(`/api/education?employeeId=${ids.finEmp}`)).body.length, 1);
    const op = await login('operator', PW);
    assert.equal((await op.get(`/api/education?employeeId=${ids.finEmp}`)).body.length, 0);
    assert.equal((await op.raw(`/api/education/${r.body.id}/file`)).statusCode, 404);
  });
});

describe('cashier and founder roles', () => {
  test('HR adds a cashier and a founder; the founder has the director\'s rights, the cashier an employee\'s', async () => {
    const hr = await login('hradmin', PW);
    for (const [lastName, username, role] of [['Kassirov', 'kassir1', 'cashier'], ['Tasischiyev', 'founder1', 'founder']]) {
      const r = await hr.post('/api/employees', { ...emp(lastName, ids.finance), account: { username, password: PW, role } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      ids[username] = r.body.id;
    }
    await pool.query(`UPDATE users SET must_change_password = false WHERE username IN ('kassir1', 'founder1')`);

    const f = await login('founder1', PW);
    assert.equal((await f.get('/api/auth/me')).body.user.role, 'founder');
    const all = await f.get('/api/employees');
    assert.ok(all.body.total > 2);
    assert.equal((await f.post('/api/employees', {})).status, 400); // past the permission check
    assert.equal((await f.get('/api/users')).status, 200);

    const k = await login('kassir1', PW);
    const mine = await k.get('/api/employees');
    assert.equal(mine.body.total, 1);
    assert.equal(mine.body.items[0].lastName, 'Kassirov');
    assert.equal((await k.post('/api/employees', {})).status, 403);
    assert.equal((await k.get('/api/users')).status, 403);
  });

  test('a position change keeps a cashier or founder role given by hand', async () => {
    const hr = await login('hradmin', PW);
    const pos = await hr.post('/api/positions', { title: 'Bosh hisobchi', level: 'head', departmentId: ids.finance });
    assert.equal(pos.status, 201);
    await hr.patch(`/api/employees/${ids.kassir1}`, { positionId: pos.body.id });
    const { rows } = await pool.query(`SELECT role FROM users WHERE username = 'kassir1'`);
    assert.equal(rows[0].role, 'cashier');
  });

  test('direct manager: department head automatically; heads, the director and staff without a department report to the founder', async () => {
    const hr = await login('hradmin', PW);
    await hr.patch(`/api/departments/${ids.finance}`, { headEmployeeId: ids.finHead });
    const get = async (id: number) => (await hr.get(`/api/employees/${id}`)).body;
    const staff = await get(ids.finEmp);
    assert.equal(staff.managerId, null);
    assert.equal(staff.effectiveManagerId, ids.finHead);
    assert.equal(staff.managerAuto, true);
    assert.equal((await get(ids.finHead)).effectiveManagerId, ids.founder1);
    assert.equal((await get(ids.director)).effectiveManagerId, ids.founder1);
    assert.equal((await get(ids.founder1)).effectiveManagerId, null);
    // One HR set stays.
    const op = await get(ids.operator);
    assert.equal(op.effectiveManagerId, ids.manager);
    assert.equal(op.managerAuto, false);
  });
});

describe('red counts on Arizalar, Hujjatlar, Sertifikatlar for HR', () => {
  test('a pending request counts until HR decides; opening the section does not clear it; employees get none', async () => {
    const hr = await login('hradmin', PW);
    const base = (await hr.get('/api/inbox/pending')).body;
    const e = await login('finemp', PW);
    const r = await e.post('/api/leave-requests', { employeeId: ids.finEmp, leaveType: 'other', subject: "Ma'lumotnoma", reason: 'Ish joyidan' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await e.get('/api/inbox/pending')).body.management, 0);

    assert.equal((await hr.get('/api/inbox/pending')).body.management, base.management + 1);
    await hr.get('/api/leave-requests'); // looking at the list changes nothing
    assert.equal((await hr.get('/api/inbox/pending')).body.management, base.management + 1);
    const rev = await hr.post(`/api/leave-requests/${r.body.id}/review`, { status: 'approved' });
    assert.equal(rev.status, 200, JSON.stringify(rev.body));
    assert.equal((await hr.get('/api/inbox/pending')).body.management, base.management);

    const d = await e.post('/api/documents', { employeeId: ids.finEmp, category: 'residence', title: "Yashash joyidan ma'lumotnoma" });
    assert.equal((await hr.get('/api/inbox/pending')).body.documents, base.documents + 1);
    await hr.post(`/api/documents/${d.body.id}/review`, { status: 'rejected', comment: "O'qib bo'lmaydi" });
    assert.equal((await hr.get('/api/inbox/pending')).body.documents, base.documents);
  });
});

describe('own name', () => {
  test('an employee corrects their last, first and middle name; HR is told; work details stay with HR', async () => {
    const e = await login('finemp', PW);
    const before = (await e.get(`/api/employees/${ids.finEmp}`)).body;
    const r = await e.patch(`/api/employees/${ids.finEmp}`, { lastName: 'Xodimova', firstName: 'Nodira', middleName: 'Karimovna' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.lastName, 'Xodimova');
    assert.equal(r.body.middleName, 'Karimovna');
    const n = await pool.query("SELECT body FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = 'hradmin' AND n.title = $1",
      ["Xodim ism-familiyasini o'zgartirdi: Xodimova Nodira Karimovna"]);
    assert.equal(n.rows.length, 1);
    // Work details are ignored for the employee.
    await e.patch(`/api/employees/${ids.finEmp}`, { hireDate: '2001-01-01' });
    assert.equal((await e.get(`/api/employees/${ids.finEmp}`)).body.hireDate, before.hireDate);
    const back = await e.patch(`/api/employees/${ids.finEmp}`, { lastName: before.lastName, firstName: before.firstName, middleName: before.middleName });
    assert.equal(back.status, 200);
  });
});

describe('templates', () => {
  /** A form with text fields first, then the file. */
  const send = async (c: Client, url: string, fields: Record<string, string>, filename: string, content: Buffer) => {
    const boundary = '----tpl' + Math.random().toString(16).slice(2);
    const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    const body = Buffer.concat([
      ...parts,
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST', url, payload: body,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, cookie: c.cookie },
    });
    return { status: res.statusCode, body: res.json() };
  };
  const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('....word/document.xml....')]);

  test('HR publishes for everyone, a head for their department; staff see theirs and download; Word is allowed', async () => {
    const hr = await login('hradmin', PW);
    const head = await login('finhead', PW);
    const fin = await login('finemp', PW);
    const it = await login('manager', PW);

    const all = await send(hr, '/api/templates', { title: 'Oltin qoida', description: 'Hamma uchun' }, 'oltin.pdf', PDF);
    assert.equal(all.status, 201, JSON.stringify(all.body));
    assert.equal((await send(head, '/api/templates', { title: 'Umumiy' }, 'a.pdf', PDF)).status, 403, 'a head cannot publish for everyone');
    assert.equal((await send(head, '/api/templates', { title: 'IT', departmentId: String(ids.it) }, 'a.pdf', PDF)).status, 403);
    assert.equal((await send(fin, '/api/templates', { title: 'Meniki', departmentId: String(ids.finance) }, 'a.pdf', PDF)).status, 403);
    const dep = await send(head, '/api/templates', { title: 'Moliya reglamenti', departmentId: String(ids.finance) }, 'reglament.docx', DOCX);
    assert.equal(dep.status, 201, JSON.stringify(dep.body));
    assert.equal(dep.body.fileType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal((await send(hr, '/api/templates', { title: 'Dastur' }, 'x.exe', Buffer.from('MZ....'))).status, 415);

    const titles = async (c: Client) => (await c.get('/api/templates')).body.map((x: { title: string }) => x.title).sort();
    assert.deepEqual(await titles(fin), ['Moliya reglamenti', 'Oltin qoida']);
    assert.deepEqual(await titles(it), ['Oltin qoida']);
    assert.equal((await it.raw(`/api/templates/${dep.body.id}/file`)).statusCode, 404, 'another department cannot open it');
    const dl = await fin.raw(`/api/templates/${dep.body.id}/file`);
    assert.equal(dl.statusCode, 200);
    assert.match(String(dl.headers['content-disposition']), /attachment/);
    assert.match(String((await fin.raw(`/api/templates/${all.body.id}/file?inline=1`)).headers['content-disposition']), /inline/);
    assert.ok((await fin.get('/api/templates')).body.every((x: { canManage: boolean }) => !x.canManage));

    // The head renames theirs; not HR's. Staff got a notification.
    assert.equal((await head.patch(`/api/templates/${dep.body.id}`, { title: 'Moliya reglamenti 2027', departmentId: ids.finance })).status, 200);
    assert.equal((await head.patch(`/api/templates/${all.body.id}`, { title: 'X', departmentId: null })).status, 403);
    const n = await pool.query("SELECT 1 FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = 'finemp' AND n.title = 'Yangi shablon: Moliya reglamenti'");
    assert.equal(n.rows.length, 1);

    assert.equal((await send(head, `/api/templates/${dep.body.id}/file`, {}, 'yangi.pdf', PDF)).status, 200);
    assert.equal((await head.req('DELETE', `/api/templates/${dep.body.id}`)).status, 200);
    assert.equal((await hr.req('DELETE', `/api/templates/${all.body.id}`)).status, 200);
    assert.equal((await hr.get('/api/templates')).body.length, 0);
  });
});

describe('employment contracts', () => {
  test('HR enters, renews and edits a contract; the employee sees their own; others do not; HR is reminded before it ends', async () => {
    const hr = await login('hradmin', PW);
    const e = await login('finemp', PW);
    const other = await login('manager', PW);
    const base = { employeeId: ids.finEmp, contractNumber: '12/2026', contractDate: '2026-01-10', startDate: '2026-01-10', probationMonths: 3, salary: 6500000, rate: 1 };

    assert.equal((await hr.post('/api/contracts', { ...base, kind: 'fixed' })).status, 400, 'a fixed-term contract needs its end');
    assert.equal((await e.post('/api/contracts', { ...base, kind: 'indefinite' })).status, 403);
    const first = await hr.post('/api/contracts', { ...base, kind: 'fixed', endDate: '2030-07-01' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.salary, 6500000);

    const mine = await e.get('/api/contracts');
    assert.equal(mine.status, 200);
    assert.equal(mine.body[0].contractNumber, '12/2026');
    assert.equal((await other.get(`/api/contracts?employeeId=${ids.finEmp}`)).status, 403);

    // Thirty days before the end HR is reminded.
    await hr.post('/api/notifications/run-reminders', { today: '2030-06-01' });
    const n = await pool.query("SELECT 1 FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = 'hradmin' AND n.title LIKE 'Mehnat shartnomasi tugashiga 30 kun%'");
    assert.equal(n.rows.length, 1);

    // A renewal is the contract in force; editing keeps one row.
    const renewal = await hr.post('/api/contracts', { ...base, contractNumber: '5/2027', contractDate: '2027-03-01', startDate: '2027-03-04', kind: 'indefinite', probationMonths: 0 });
    assert.equal(renewal.status, 201);
    const ed = await hr.put(`/api/contracts/${renewal.body.id}`, { ...base, contractNumber: '5/2027', contractDate: '2027-03-01', startDate: '2027-03-04', kind: 'indefinite', salary: 7000000 });
    assert.equal(ed.status, 200);
    const list = (await hr.get(`/api/contracts?employeeId=${ids.finEmp}`)).body;
    assert.deepEqual(list.map((c: { contractNumber: string }) => c.contractNumber), ['5/2027', '12/2026']);
    assert.equal(list[0].salary, 7000000);
    assert.equal(list[0].endDate, null);

    for (const c of list) assert.equal((await hr.req('DELETE', `/api/contracts/${c.id}`)).status, 200);
    assert.equal((await hr.get(`/api/contracts?employeeId=${ids.finEmp}`)).body.length, 0);
  });
});

describe('required hiring documents', () => {
  test('checklist, upload, HR "not needed", summary and reminders', async () => {
    const hr = await login('hradmin', PW);
    const e = await login('finemp', PW);
    const list = async () => (await e.get(`/api/required-docs?employeeId=${ids.finEmp}`)).body;
    const before = await list();
    const cats = before.items.map((i: { category: string }) => i.category);
    assert.ok(cats.includes('passport') && cats.includes('psychiatric') && cats.includes('mymehnat'));
    assert.ok(cats.includes('application') && cats.includes('contract') && cats.includes('hiring_order'), 'the hiring application, the signed contract and the hiring order');
    assert.ok(!cats.includes('military') && !cats.includes('medical') && !cats.includes('diploma'), 'not required (the diploma is optional)');
    // Someone else's checklist is HR's business only.
    assert.equal((await e.get(`/api/required-docs?employeeId=${ids.itEmp}`)).status, 403);

    // Uploading a scan moves it to "HR is checking"; a record without a scan does not count.
    const doc = await e.post('/api/documents', { employeeId: ids.finEmp, category: 'passport', title: 'Pasport nusxasi' });
    assert.equal(doc.status, 201, JSON.stringify(doc.body));
    const status = async (c: string) => (await list()).items.find((i: { category: string }) => i.category === c).status;
    assert.equal(await status('passport'), before.items.find((i: { category: string }) => i.category === 'passport').status);
    await e.upload(`/api/documents/${doc.body.id}/file`, 'pasport.pdf', PDF);
    assert.equal(await status('passport'), 'pending');

    // HR: not needed for this person.
    const ex = await hr.put('/api/required-docs/exempt', { employeeId: ids.finEmp, category: 'application', exempt: true });
    assert.equal(ex.status, 200);
    assert.equal(await status('application'), 'exempt');
    assert.equal((await e.put('/api/required-docs/exempt', { employeeId: ids.finEmp, category: 'passport', exempt: true })).status, 403);

    const summary = await hr.get('/api/required-docs/summary');
    const row = summary.body.find((r: { employeeId: number }) => r.employeeId === ids.finEmp);
    assert.ok(row && !row.missing.includes('passport') && !row.missing.includes('application'));

    const count = async (who: string) =>
      (await pool.query(`SELECT 1 FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = $1 AND n.kind = 'doc_required'`, [who])).rows.length;
    const [emp0, hr0] = [await count('finemp'), await count('hradmin')];
    await hr.post('/api/notifications/run-reminders', { today: '2027-02-01' });
    assert.equal(await count('finemp'), emp0 + 1);
    assert.equal(await count('hradmin'), hr0 + 1);
    // The same day again, and the next day: no duplicates (every 3 days for the employee).
    await hr.post('/api/notifications/run-reminders', { today: '2027-02-01' });
    assert.equal(await count('finemp'), emp0 + 1);
    const { rows } = await pool.query(
      `SELECT n.body FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = 'finemp' AND n.kind = 'doc_required' ORDER BY n.id DESC LIMIT 1`
    );
    assert.match(rows[0].body, /Psixonevrologik/);
    assert.doesNotMatch(rows[0].body, /Pasport/);
  });
});

describe('HR deletes a document an employee sent', () => {
  test('HR and the director may delete it with its scan; the employee may not', async () => {
    const e = await login('finemp', PW);
    const doc = await e.post('/api/documents', { employeeId: ids.finEmp, category: 'other', title: "Noto'g'ri yuklangan fayl" });
    assert.equal(doc.status, 201);
    await e.upload(`/api/documents/${doc.body.id}/file`, 'xato.pdf', PDF);
    assert.equal((await e.req('DELETE', `/api/documents/${doc.body.id}`)).status, 403);

    const hr = await login('hradmin', PW);
    assert.equal((await hr.req('DELETE', `/api/documents/${doc.body.id}`)).status, 200);
    const { rows } = await pool.query('SELECT 1 FROM hr_documents WHERE id = $1', [doc.body.id]);
    assert.equal(rows.length, 0);
    assert.equal((await hr.req('DELETE', `/api/documents/${doc.body.id}`)).status, 404);

    const doc2 = await e.post('/api/documents', { employeeId: ids.finEmp, category: 'other', title: 'Ikkinchi fayl' });
    const d = await login('director', PW);
    assert.equal((await d.req('DELETE', `/api/documents/${doc2.body.id}`)).status, 200);
  });
});

describe('branches and what a department head looks after', () => {
  test('HR gives a head a branch + department; the head sees, edits and approves only those', async () => {
    const hr = await login('hradmin', PW);
    const branches = (await hr.get('/api/branches')).body as { id: number; name: string }[];
    assert.deepEqual(branches.map((b) => b.name), ['Samarqand shahar', 'Urgut', "Pastdarg'om", "Ko'chmas mulk"]);
    const urgut = branches.find((b) => b.name === 'Urgut')!;
    // The employee: Urgut branch, IT department.
    assert.equal((await hr.patch(`/api/employees/${ids.manager}`, { branchId: urgut.id })).status, 200);
    assert.equal((await hr.get(`/api/employees/${ids.manager}`)).body.branchName, 'Urgut');

    const users = (await hr.get('/api/users')).body as { id: number; username: string; scopes: unknown[] }[];
    const head = users.find((u) => u.username === 'finhead')!;
    const emp = users.find((u) => u.username === 'finemp')!;
    assert.deepEqual(head.scopes, []);
    // Only HR assigns, and only to a department head.
    const fh = await login('finhead', PW);
    assert.equal((await fh.put(`/api/users/${head.id}/scopes`, { scopes: [{ branchId: urgut.id }] })).status, 403);
    assert.equal((await hr.put(`/api/users/${emp.id}/scopes`, { scopes: [{ branchId: urgut.id }] })).status, 400);
    assert.equal((await hr.put(`/api/users/${head.id}/scopes`, { scopes: [{}] })).status, 400);

    // Before: the head sees their own department only.
    const seen = async () => ((await fh.get('/api/employees')).body.items as { id: number }[]).map((e) => e.id);
    assert.ok(!(await seen()).includes(ids.manager));
    const set = await hr.put(`/api/users/${head.id}/scopes`, { scopes: [{ branchId: urgut.id, departmentId: ids.it }, { departmentId: ids.finance }] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.scopes.length, 2);
    const now = await seen();
    assert.ok(now.includes(ids.manager), 'Urgut → IT');
    assert.ok(now.includes(ids.finEmp), 'Moliya in every branch');
    assert.ok(!now.includes(ids.operator), 'IT outside Urgut is not theirs');

    // Edit and approve for that employee.
    assert.equal((await fh.patch(`/api/employees/${ids.manager}`, { vacationDaysLeft: 20 })).status, 200);
    const mgr = await login('manager', PW);
    const doc = await mgr.post('/api/documents', { employeeId: ids.manager, category: 'diploma', title: 'Diplom' });
    assert.equal(doc.status, 201);
    assert.equal((await fh.get('/api/inbox/pending')).body.documents >= 1, true);
    assert.equal((await fh.post(`/api/documents/${doc.body.id}/review`, { status: 'approved' })).status, 200);
    const req = await mgr.post('/api/leave-requests', { employeeId: ids.manager, leaveType: 'other', subject: 'Ariza', reason: "Ma'lumotnoma kerak" });
    assert.equal((await fh.post(`/api/leave-requests/${req.body.id}/review`, { status: 'approved' })).status, 200);
    // The head was told about the request.
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND link = 'management' AND kind = 'submission'`, [head.id]);
    assert.ok(rows.length >= 1);

    // Not their staff: no review.
    const op = await login('operator', PW);
    const opDoc = await op.post('/api/documents', { employeeId: ids.operator, category: 'diploma', title: 'Diplom' });
    assert.equal((await fh.post(`/api/documents/${opDoc.body.id}/review`, { status: 'approved' })).status, 403);
    // Their own: no review.
    const own = await fh.post('/api/documents', { employeeId: ids.finHead, category: 'diploma', title: 'Diplom' });
    assert.equal((await fh.post(`/api/documents/${own.body.id}/review`, { status: 'approved' })).status, 403);

    // A wrong document: the head deletes it with a reason, the employee is told to upload it again.
    const wrong = await mgr.post('/api/documents', { employeeId: ids.manager, category: 'passport', title: "Noto'g'ri pasport" });
    assert.equal((await fh.req('DELETE', `/api/documents/${wrong.body.id}?reason=${encodeURIComponent('Boshqa odamning pasporti')}`)).status, 200);
    const told = await pool.query(`SELECT body FROM notifications WHERE dedupe_key = $1`, [`del-doc:${wrong.body.id}`]);
    assert.equal(told.rows.length, 1);
    assert.match(told.rows[0].body, /Boshqa odamning pasporti.*qayta yuklang/);
    assert.equal((await fh.req('DELETE', `/api/documents/${opDoc.body.id}`)).status, 403, 'not their staff');
    assert.equal((await fh.req('DELETE', `/api/documents/${own.body.id}`)).status, 403, 'not their own');

    // Back to "own department".
    assert.equal((await hr.put(`/api/users/${head.id}/scopes`, { scopes: [] })).status, 200);
    assert.ok(!(await seen()).includes(ids.manager));

    // Nothing assigned: the head's own card decides. A branch alone means the whole branch.
    assert.equal((await hr.patch(`/api/employees/${ids.finHead}`, { branchId: urgut.id, departmentId: null })).status, 200);
    const byCard = await seen();
    assert.ok(byCard.includes(ids.manager), 'everyone in Urgut');
    assert.ok(!byCard.includes(ids.finEmp), 'not outside Urgut');
    // The director in the same branch is not in a head's care.
    assert.equal((await hr.patch(`/api/employees/${ids.director}`, { branchId: urgut.id })).status, 200);
    assert.ok(!(await seen()).includes(ids.director));
    await hr.patch(`/api/employees/${ids.director}`, { branchId: null });
    // The head sees the hiring checklist of their staff, not of others.
    assert.equal((await fh.get(`/api/required-docs?employeeId=${ids.manager}`)).status, 200);
    assert.equal((await fh.get(`/api/required-docs?employeeId=${ids.finEmp}`)).status, 403);
    const summary = (await fh.get('/api/required-docs/summary')).body as { employeeId: number }[];
    assert.ok(summary.every((r) => byCard.includes(r.employeeId)));
    assert.equal((await fh.put('/api/required-docs/exempt', { employeeId: ids.manager, category: 'application', exempt: true })).status, 403);
    // Branch and department on the card: that department in that branch.
    assert.equal((await hr.patch(`/api/employees/${ids.finHead}`, { branchId: urgut.id, departmentId: ids.it })).status, 200);
    assert.ok((await seen()).includes(ids.manager));
    assert.equal((await hr.patch(`/api/employees/${ids.finHead}`, { branchId: urgut.id, departmentId: ids.finance })).status, 200);
    assert.ok(!(await seen()).includes(ids.manager));
    await hr.patch(`/api/employees/${ids.finHead}`, { branchId: null, departmentId: ids.finance });

    // Several departments at once, read back for the employee form.
    await hr.put(`/api/users/${head.id}/scopes`, { scopes: [{ departmentId: ids.finance }, { departmentId: ids.it }] });
    assert.equal((await hr.get(`/api/users/${head.id}/scopes`)).body.scopes.length, 2);
    assert.equal((await fh.get(`/api/users/${head.id}/scopes`)).status, 403);
    const visible = new Set(await seen());
    // Management leaderboard of a head: only their staff; the company-wide one stays open.
    const lbMine = (await fh.get('/api/rating/leaderboard?mine=1')).body;
    assert.ok(lbMine.rows.length > 0 && lbMine.rows.every((r: { employeeId: number }) => visible.has(r.employeeId)));
    assert.ok((await fh.get('/api/rating/leaderboard')).body.rows.length >= lbMine.rows.length);
    // Course assignees: only people the viewer may see.
    const course = await hr.post('/api/courses', { title: 'Excel asoslari', category: 'IT', instructor: 'HR', durationHours: 4, status: 'active' });
    assert.equal(course.status, 201, JSON.stringify(course.body));
    await hr.put(`/api/courses/${course.body.id}/assignees`, { employeeIds: [ids.finEmp, ids.director] });
    const seenCourse = ((await fh.get('/api/courses')).body as { id: number; assignees: { employeeId: number }[] }[]).find((c) => c.id === course.body.id)!;
    assert.deepEqual(seenCourse.assignees.map((x) => x.employeeId), [ids.finEmp]);
    assert.equal(((await hr.get('/api/courses')).body as { id: number; assignees: unknown[] }[]).find((c) => c.id === course.body.id)!.assignees.length, 2);
    await hr.put(`/api/users/${head.id}/scopes`, { scopes: [] });
  });
});

describe('document thumbnails', () => {
  test('a small JPEG of the scan, kept by the browser; hidden from others like the scan', async () => {
    const { deflateSync, crc32 } = await import('node:zlib');
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])) >>> 0);
      return Buffer.concat([len, Buffer.from(type), data, crc]);
    };
    const w = 800, h = 1000;
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 120)])));
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);

    const e = await login('finemp', PW);
    const doc = await e.post('/api/documents', { employeeId: ids.finEmp, category: 'diploma', title: 'Diplom skani' });
    assert.equal((await e.upload(`/api/documents/${doc.body.id}/file`, 'diplom.png', png)).status, 200);
    const r = await e.raw(`/api/documents/${doc.body.id}/thumb`);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.headers['content-type'], 'image/jpeg');
    assert.match(String(r.headers['cache-control']), /max-age/);
    assert.ok(r.rawPayload.length < png.length, 'the thumbnail is smaller than the scan');
    assert.equal(r.rawPayload.subarray(0, 2).toString('hex'), 'ffd8');
    assert.equal((await e.raw(`/api/documents/${doc.body.id}/thumb`)).statusCode, 200, 'served again from disk');

    const other = await login('manager', PW);
    assert.equal((await other.raw(`/api/documents/${doc.body.id}/thumb`)).statusCode, 404);
  });
});

describe('saving the card keeps a role set by hand', () => {
  test('the role follows the position only when the position changes', async () => {
    const hr = await login('hradmin', PW);
    const users = (await hr.get('/api/users')).body as { id: number; username: string; role: string }[];
    const op = users.find((u) => u.username === 'operator')!;
    assert.equal((await hr.patch(`/api/users/${op.id}`, { role: 'dept_head' })).status, 200);
    const card = (await hr.get(`/api/employees/${ids.operator}`)).body;
    // The whole form is sent again, the same position included.
    assert.equal((await hr.patch(`/api/employees/${ids.operator}`, { positionId: card.positionId, vacationDaysLeft: 20 })).status, 200);
    const { rows } = await pool.query(`SELECT role FROM users WHERE id = $1`, [op.id]);
    assert.equal(rows[0].role, 'dept_head');
    await hr.patch(`/api/users/${op.id}`, { role: 'employee' });
  });
});

describe('intern (Stajyor) role', () => {
  test("an intern has an employee's access; an intern-level position gives the role", async () => {
    const hr = await login('hradmin', PW);
    const r = await hr.post('/api/employees', { ...emp('Stajyorov', ids.finance), account: { username: 'stajyor1', password: PW, role: 'intern' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    await pool.query(`UPDATE users SET must_change_password = false WHERE username = 'stajyor1'`);
    const s = await login('stajyor1', PW);
    assert.equal((await s.get('/api/auth/me')).body.user.role, 'intern');
    const mine = await s.get('/api/employees');
    assert.equal(mine.body.total, 1);
    assert.equal((await s.post('/api/employees', {})).status, 403);
    assert.equal((await s.get('/api/users')).status, 403);

    // A new intern-level position turns an employee's login into an intern's.
    const pos = await hr.post('/api/positions', { title: 'Amaliyotchi', level: 'intern', departmentId: null });
    assert.equal(pos.status, 201, JSON.stringify(pos.body));
    assert.equal((await hr.patch(`/api/employees/${ids.operator}`, { positionId: pos.body.id })).status, 200);
    const { rows } = await pool.query(`SELECT role FROM users WHERE username = 'operator'`);
    assert.equal(rows[0].role, 'intern');
  });
});

describe('org chart heads', () => {
  test('a head given several departments heads each of them', async () => {
    const hr = await login('hradmin', PW);
    const users = (await hr.get('/api/users')).body as { id: number; username: string }[];
    const head = users.find((u) => u.username === 'finhead')!;
    await hr.put(`/api/users/${head.id}/scopes`, { scopes: [{ departmentId: ids.finance }, { departmentId: ids.it }] });
    const emp = await login('finemp', PW);
    const heads = (await emp.get('/api/org/heads')).body as { departmentId: number; employeeId: number }[];
    const of = (d: number) => heads.filter((h) => h.departmentId === d).map((h) => h.employeeId);
    assert.ok(of(ids.finance).includes(ids.finHead));
    assert.ok(of(ids.it).includes(ids.finHead));
    await hr.put(`/api/users/${head.id}/scopes`, { scopes: [] });
    const after = (await emp.get('/api/org/heads')).body as { departmentId: number; employeeId: number }[];
    assert.ok(!after.some((h) => h.departmentId === ids.it && h.employeeId === ids.finHead), 'IT no longer theirs');
  });
});

describe('certificate points', () => {
  test('an approved certificate earns 2-5 points and everyone hears; rejecting takes them back', async () => {
    const hr = await login('hradmin', PW);
    const e = await login('finemp', PW);
    const total = async () => {
      const rows = (await hr.get('/api/rating/leaderboard')).body.rows as { employeeId: number; totalPoints: number }[];
      return rows.find((r) => r.employeeId === ids.finEmp)!.totalPoints;
    };
    const before = await total();
    const c = await e.post('/api/certificates', { employeeId: ids.finEmp, title: 'Excel Expert', provider: 'Microsoft', issuedDate: '2026-10-01', scorePoints: 100 });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal(await total(), before, 'nothing before approval');
    // Out of range
    assert.equal((await hr.post(`/api/certificates/${c.body.id}/review`, { status: 'approved', points: 6 })).status, 400);
    assert.equal((await hr.post(`/api/certificates/${c.body.id}/review`, { status: 'approved', points: 3 })).status, 200);
    assert.equal(await total(), before + 3);
    const card = (await e.get('/api/certificates')).body.find((x: { id: number }) => x.id === c.body.id);
    assert.equal(card.scorePoints, 3);
    // Everyone else is told, with the name.
    const news = await pool.query(`SELECT title FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = 'itemp' OR u.username = 'hradmin'`);
    assert.ok(news.rows.some((r) => /Xodimov Test \+3 ball oldi: Sertifikat: Excel Expert/.test(r.title)), JSON.stringify(news.rows.slice(-3)));
    // Approving again with another value changes it, never doubles it.
    await hr.post(`/api/certificates/${c.body.id}/review`, { status: 'approved', points: 5 });
    assert.equal(await total(), before + 5);
    await hr.post(`/api/certificates/${c.body.id}/review`, { status: 'rejected', comment: 'Soxta' });
    assert.equal(await total(), before);
    // HR adds one already approved: points at once.
    const h = await hr.post('/api/certificates', { employeeId: ids.finEmp, title: 'IELTS', provider: 'British Council', issuedDate: '2026-09-01', scorePoints: 4 });
    assert.equal(h.status, 201);
    assert.equal(await total(), before + 4);
    // Nobody types this criterion by hand.
    assert.equal((await hr.post('/api/rating/entries', { employeeId: ids.finEmp, criterion: 'certificate', points: 5, comment: 'x' })).status, 400);
  });
});

describe('live updates', () => {
  test('open pages hear about a new request at once; HR hears about the notification too', async () => {
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const hr = await login('hradmin', PW);
    const ctrl = new AbortController();
    const res = await fetch(`${address}/api/events`, { headers: { cookie: hr.cookie }, signal: ctrl.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = res.body!.getReader();
    const seen: string[] = [];
    const reading = (async () => {
      const dec = new TextDecoder();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const m of dec.decode(value).matchAll(/event: (\w+)/g)) seen.push(m[1]);
        }
      } catch {
        /* aborted */
      }
    })();
    const e = await login('finemp', PW);
    const r = await e.post('/api/leave-requests', { employeeId: ids.finEmp, leaveType: 'other', subject: 'Jonli', reason: 'Sinov uchun ariza' });
    assert.equal(r.status, 201);
    for (let i = 0; i < 40 && !(seen.includes('changed') && seen.includes('notify')); i++) await new Promise((ok) => setTimeout(ok, 100));
    ctrl.abort();
    await reading;
    assert.ok(seen.includes('changed'), JSON.stringify(seen));
    assert.ok(seen.includes('notify'), 'HR gets the new-request notification at once');
    // Unauthenticated: no stream.
    assert.equal((await fetch(`${address}/api/events`)).status, 401);
  });
});
