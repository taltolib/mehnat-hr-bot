import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { audit } from '../audit.ts';
import { requireUser, type SessionUser, isHr } from '../auth.ts';
import { query, queryOne, transaction, type Db } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { enqueue, rankPost } from '../telegramGroup.ts';
import { allActiveUsers, notifyUsers, userOfEmployee, usersWithRole, without } from '../notify.ts';
import { CRITERIA, criterionByKey, NOMINATIONS, nextRankFor, pointsAllowed, RANKS, rankFor, starsFor } from '../rating.ts';

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Davr YYYY-MM formatida');
const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

const entryBody = z.object({
  employeeId: z.number().int().positive(),
  period: periodSchema,
  criterion: z.string().max(40),
  points: z.number().int().optional(),
  comment: optionalText(1000),
});
const reviewBody = z.object({ note: optionalText(500) });
const profileBody = z.object({
  basePoints: z.number().int().min(0).max(1_000_000),
  /** Kept for old clients: the office is now the employee's branch, set on the employee. */
  office: z.string().max(80).nullable().optional(),
  /** Rank set by HR (1..5), or null to follow points. Absent: left as it is. */
  assignedRank: z.number().int().min(1).max(5).nullable().optional(),
});

const ENTRY_COLUMNS = `r.id, r.employee_id AS "employeeId", concat_ws(' ', e.last_name, e.first_name) AS "employeeName",
  r.period, r.criterion, r.points, r.comment, r.status, r.submitted_by_name AS "submittedByName",
  r.review_note AS "reviewNote", r.reviewed_at AS "reviewedAt", r.created_at AS "createdAt"`;

function summary(total: number, assignedRank: number | null = null) {
  return { totalPoints: total, rank: rankFor(total, assignedRank), stars: starsFor(total), assignedRank };
}

async function nameOf(user: SessionUser, db: Db): Promise<string> {
  const row = await queryOne<{ name: string }>(
    `SELECT COALESCE(NULLIF(concat_ws(' ', e.last_name, e.first_name), ''), u.username) AS name
       FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE u.id = $1`,
    [user.id],
    db
  );
  return row?.name ?? user.username;
}

/** Announces a newly reached rank to everyone, once. Falling and climbing back stays silent. */
export async function announceRank(employeeId: number, db: Db): Promise<void> {
  await query('INSERT INTO rating_profiles (employee_id) VALUES ($1) ON CONFLICT DO NOTHING', [employeeId], db);
  const row = await queryOne<{ total: number; announced: number; assigned: number | null; name: string }>(
    `SELECT p.base_points + COALESCE((SELECT SUM(points) FROM rating_entries
              WHERE employee_id = p.employee_id AND status = 'approved'), 0)::int AS total,
            p.announced_rank AS announced, p.assigned_rank AS assigned, concat_ws(' ', e.first_name, e.last_name) AS name
       FROM rating_profiles p JOIN employees e ON e.id = p.employee_id
      WHERE p.employee_id = $1 FOR UPDATE OF p`,
    [employeeId],
    db
  );
  if (!row) return;
  const rank = rankFor(row.total, row.assigned);
  if (rank.level <= row.announced) return;
  await query('UPDATE rating_profiles SET announced_rank = $2, updated_at = now() WHERE employee_id = $1', [employeeId, rank.level], db);
  await notifyUsers(
    await allActiveUsers(db),
    {
      kind: 'rating',
      title: `Tabriklaymiz! ${row.name} ${rank.title} unvonini qo'lga kiritdi! 🎖`,
      link: 'points',
      dedupeKey: `rank:${employeeId}:${rank.level}`,
    },
    db
  );  // And to the company Telegram group, in the same transaction.
  await enqueue(`rank:${employeeId}:${rank.level}`, 'reyting', rankPost(row.name, rank), db);
}

async function notifyPoints(employeeId: number, points: number, label: string, entryId: number, db: Db) {
  await notifyUsers(
    await userOfEmployee(employeeId, db),
    {
      kind: 'rating',
      title: `${points > 0 ? '+' : ''}${points} ball: ${label}`,
      link: 'points',
      dedupeKey: `rating-entry:${entryId}`,
    },
    db
  );
  // Good news goes to everyone, to spur the rest on. Penalties stay between the employee and HR;
  // the daily +1 for coming on time does not come through here, so nobody gets flooded.
  if (points > 0) {
    const who = await queryOne<{ name: string }>(
      `SELECT concat_ws(' ', NULLIF(last_name, '—'), first_name) AS name FROM employees WHERE id = $1`,
      [employeeId],
      db
    );
    await notifyUsers(
      without(await allActiveUsers(db), (await userOfEmployee(employeeId, db))[0]),
      {
        kind: 'rating',
        title: `🎉 ${who?.name ?? 'Hamkasbingiz'} +${points} ball oldi: ${label}`,
        link: 'points',
        dedupeKey: `rating-news:${entryId}`,
      },
      db
    );
  }
}

async function currentPeriods(db?: Db) {
  return (await queryOne<{ current: string; previous: string }>(
    `SELECT to_char(current_date, 'YYYY-MM') AS current,
            to_char(current_date - interval '1 month', 'YYYY-MM') AS previous`,
    [],
    db
  ))!;
}

export const TEST_PASS_POINTS = 10;

/** Points an approved certificate may earn; whoever approves it picks the value. */
export const CERTIFICATE_POINTS = { min: 2, max: 5 } as const;

/**
 * An approved certificate's points: one entry per certificate (approving again only changes
 * the value). The employee and everyone else are told, like any other good news.
 */
export async function awardCertificatePoints(
  certificateId: number,
  points: number,
  reviewer: SessionUser,
  db: Db
): Promise<void> {
  const cert = await queryOne<{ employee_id: number; title: string }>(
    'SELECT employee_id, title FROM certificates WHERE id = $1',
    [certificateId],
    db
  );
  if (!cert) return;
  const { current } = await currentPeriods(db);
  const before = await queryOne<{ id: number; status: string; points: number }>(
    'SELECT id, status, points FROM rating_entries WHERE certificate_id = $1',
    [certificateId],
    db
  );
  const label = `Sertifikat: ${cert.title}`.slice(0, 200);
  let entryId: number;
  if (before) {
    if (before.status === 'approved' && before.points === points) return;
    await query(
      `UPDATE rating_entries SET points = $2, status = 'approved', comment = $3, reviewed_by = $4, reviewed_at = now()
        WHERE id = $1`,
      [before.id, points, label, reviewer.id],
      db
    );
    entryId = before.id;
  } else {
    const row = await queryOne<{ id: number }>(
      `INSERT INTO rating_entries (employee_id, period, criterion, points, comment, status,
                                   submitted_by, submitted_by_name, reviewed_by, reviewed_at, certificate_id)
       VALUES ($1, $2, 'certificate', $3, $4, 'approved', $5, $6, $5, now(), $7) RETURNING id`,
      [cert.employee_id, current, points, label, reviewer.id, await nameOf(reviewer, db), certificateId],
      db
    );
    entryId = row!.id;
  }
  await notifyPoints(cert.employee_id, points, label, entryId, db);
  await announceRank(cert.employee_id, db);
}

/** A certificate no longer approved gives its points back. */
export async function revokeCertificatePoints(certificateId: number, db: Db): Promise<void> {
  await query(
    `UPDATE rating_entries SET status = 'revoked', reviewed_at = now() WHERE certificate_id = $1 AND status = 'approved'`,
    [certificateId],
    db
  );
}

/** Points for a passed knowledge test, at most once a month. Returns whether they were awarded. */
export async function awardTestPoints(employeeId: number, period: string, percentage: number, db: Db): Promise<boolean> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO rating_entries (employee_id, period, criterion, points, comment, status, submitted_by_name, reviewed_at)
     SELECT $1, $2, 'knowledge_test', $3, $4, 'approved', 'AI test', now()
       FROM employees WHERE id = $1 AND status <> 'dismissed'
     ON CONFLICT (employee_id, period, criterion)
       WHERE criterion IN ('revenue', 'rules', 'knowledge_test', 'work_quality', 'manager_score') AND status IN ('pending', 'approved')
       DO NOTHING
     RETURNING id`,
    [employeeId, period, TEST_PASS_POINTS, `Bilim testi natijasi: ${percentage}%`],
    db
  );
  if (!row) return false;
  await notifyPoints(employeeId, TEST_PASS_POINTS, criterionByKey('knowledge_test')!.label, row.id, db);
  await announceRank(employeeId, db);
  return true;
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string }).code === '23505';
}

/** Non-HR callers and HR's own entries wait for HR; HR's entries for others count at once. */
async function createEntry(req: FastifyRequest, user: SessionUser) {
  const body = entryBody.parse(req.body);
  const criterion = criterionByKey(body.criterion);
  if (!criterion || criterion.auto) throw new HttpError(400, "Noma'lum mezon.");
  const points = body.points ?? criterion.defaultPoints;
  if (!pointsAllowed(criterion, points)) throw new HttpError(400, "Bu mezon uchun ball qiymati noto'g'ri.");
  if (criterion.key === 'penalty' && !body.comment) throw new HttpError(400, "Jarima sababini yozing.");

  const isSelf = user.employeeId === body.employeeId;
  const { current, previous } = await currentPeriods();
  if (body.period > current) throw new HttpError(400, 'Kelgusi oy uchun ball yozib bo\'lmaydi.');

  if (isSelf) {
    if (!criterion.selfSubmit) throw new HttpError(403, "Bu mezon bo'yicha o'zingizga ariza yubora olmaysiz.");
    if (!body.comment) throw new HttpError(400, "Nima qilganingizni qisqacha yozing.");
    if (body.period !== current && body.period !== previous) {
      throw new HttpError(400, 'Ariza faqat joriy yoki o\'tgan oy uchun yuboriladi.');
    }
  }

  return transaction(async (db) => {
    const scope = employeeScope(user, 2);
    const emp = await queryOne<{ status: string; manager_id: number | null }>(
      `SELECT e.status, e.manager_id FROM employees e WHERE e.id = $1 AND ${scope.sql}`,
      [body.employeeId, ...scope.params],
      db
    );
    if (!emp) throw notFound('Xodim');
    if (emp.status === 'dismissed') throw new HttpError(400, "Arxivdagi xodimga ball yozib bo'lmaydi.");

    const isManager = user.role === 'dept_head' || (user.employeeId !== null && emp.manager_id === user.employeeId);
    if (!isSelf && !isHr(user) && !isManager) {
      throw new HttpError(403, "Bu xodimga ball yozish huquqingiz yo'q.");
    }
    const approved = isHr(user) && !isSelf;

    let row: { id: number };
    try {
      await db.query('SAVEPOINT rating_entry');
      row = (await queryOne<{ id: number }>(
        `INSERT INTO rating_entries (employee_id, period, criterion, points, comment, status,
                                     submitted_by, submitted_by_name, reviewed_by, reviewed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          body.employeeId, body.period, criterion.key, points, body.comment,
          approved ? 'approved' : 'pending',
          user.id, await nameOf(user, db),
          approved ? user.id : null, approved ? new Date() : null,
        ],
        db
      ))!;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      await db.query('ROLLBACK TO SAVEPOINT rating_entry');
      throw new HttpError(409, "Bu mezon bo'yicha shu oy uchun ball allaqachon yozilgan.");
    }

    await audit(req, 'create', 'rating_entry', row.id, { employeeId: body.employeeId, criterion: criterion.key, points, period: body.period, approved }, db);
    if (approved) {
      await notifyPoints(body.employeeId, points, criterion.label, row.id, db);
      await announceRank(body.employeeId, db);
    } else {
      await notifyUsers(
        without(await usersWithRole(['hr_admin'], db), user.id),
        { kind: 'rating', title: `Ball arizasi: ${criterion.label}`, link: 'points', dedupeKey: `rating-pending:${row.id}` },
        db
      );
    }
    return { id: row.id, status: approved ? 'approved' : 'pending' };
  });
}

/** Month table and nomination winners; used by the page and the Telegram group posts. */
export async function computeLeaderboard(period: string, office?: string) {
  const rows = await query<{
    employeeId: number; fullName: string; departmentName: string | null; positionTitle: string | null;
    office: string | null; assignedRank: number | null; basePoints: number; monthPoints: number; totalPoints: number;
    revenue: number; ideas: number; learning: number; reading: number; testPoints: number; testPercent: number | null; clients: number; penalties: number; entries: number;
  }>(
    `SELECT e.id AS "employeeId", concat_ws(' ', NULLIF(e.last_name, '—'), e.first_name) AS "fullName",
            d.name AS "departmentName", ps.title AS "positionTitle", br.name AS office, p.assigned_rank AS "assignedRank",
            COALESCE(p.base_points, 0) AS "basePoints",
            COALESCE(SUM(r.points) FILTER (WHERE r.period = $1), 0)::int AS "monthPoints",
            COALESCE(p.base_points, 0) + COALESCE(SUM(r.points), 0)::int AS "totalPoints",
            COALESCE(SUM(r.points) FILTER (WHERE r.period = $1 AND r.criterion = 'revenue'), 0)::int AS revenue,
            COALESCE(SUM(r.points) FILTER (WHERE r.period = $1 AND r.criterion = 'crm_idea'), 0)::int AS ideas,
            COALESCE(SUM(r.points) FILTER (WHERE r.period = $1 AND r.criterion IN ('book', 'development', 'certificate', 'knowledge_test')), 0)::int AS learning,
            COALESCE(SUM(r.points) FILTER (WHERE r.period = $1 AND r.criterion IN ('book', 'development', 'certificate')), 0)::int AS reading,
            COALESCE(SUM(r.points) FILTER (WHERE r.period = $1 AND r.criterion = 'knowledge_test'), 0)::int AS "testPoints",
            (SELECT max(t.percentage) FROM test_sessions t
              WHERE t.employee_id = e.id AND t.period = $1 AND t.status = 'completed' AND t.voided_at IS NULL) AS "testPercent",
            COALESCE(SUM(r.points) FILTER (WHERE r.period = $1 AND r.criterion = 'client_recognition'), 0)::int AS clients,
            COUNT(*) FILTER (WHERE r.period = $1 AND r.points < 0)::int AS penalties,
            COUNT(*) FILTER (WHERE r.period = $1)::int AS entries
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions ps ON ps.id = e.position_id
       LEFT JOIN branches br ON br.id = e.branch_id
       LEFT JOIN rating_profiles p ON p.employee_id = e.id
       LEFT JOIN rating_entries r ON r.employee_id = e.id AND r.status = 'approved'
      WHERE e.status <> 'dismissed'
      GROUP BY e.id, d.name, ps.title, br.name, p.base_points, p.assigned_rank`,
    [period]
  );

  const best = (metric: (r: (typeof rows)[number]) => number, tie?: (r: (typeof rows)[number]) => number) => {
    const top = Math.max(0, ...rows.map(metric));
    if (top <= 0) return [];
    let winners = rows.filter((r) => metric(r) === top);
    if (tie) {
      const topTie = Math.max(...winners.map(tie));
      winners = winners.filter((r) => tie(r) === topTie);
    }
    return winners;
  };
  const winners: Record<string, typeof rows> = {
    general: best((r) => r.monthPoints, (r) => r.revenue),
    innovator: best((r) => r.ideas),
    // Book, development and knowledge test points; a tie goes to the better test result.
    reader: best((r) => r.learning, (r) => r.testPercent ?? -1),
    discipline: rows.filter((r) => r.entries > 0 && r.penalties === 0).sort((a, b) => b.monthPoints - a.monthPoints),
    clients: best((r) => r.clients),
  };

  const visible = office ? rows.filter((r) => r.office === office) : rows;
  // Bilim Sherifi table: everyone with learning points or a test result this month.
  const knowledgeRows = visible
    .filter((r) => r.learning > 0 || r.testPercent !== null)
    .sort((a, b) => b.learning - a.learning || (b.testPercent ?? -1) - (a.testPercent ?? -1) || a.fullName.localeCompare(b.fullName));
  let kPlace = 0;
  let kPrev = '';
  const knowledge = knowledgeRows.map((r, i) => {
    const key = `${r.learning}|${r.testPercent}`;
    if (key !== kPrev) kPlace = i + 1;
    kPrev = key;
    return {
      place: kPlace,
      employeeId: r.employeeId,
      fullName: r.fullName,
      departmentName: r.departmentName,
      readingPoints: r.reading,
      testPoints: r.testPoints,
      testPercent: r.testPercent,
      points: r.learning,
    };
  });
  const sorted = [...visible].sort(
    (a, b) => b.monthPoints - a.monthPoints || b.totalPoints - a.totalPoints || a.fullName.localeCompare(b.fullName)
  );
  return {
    period,
    rows: sorted.map((r, i) => ({
      place: i + 1,
      employeeId: r.employeeId,
      fullName: r.fullName,
      departmentName: r.departmentName,
      positionTitle: r.positionTitle,
      office: r.office,
      basePoints: r.basePoints,
      monthPoints: r.monthPoints,
      ...summary(r.totalPoints, r.assignedRank),
    })),
    knowledge,
    nominations: NOMINATIONS.map((n) => ({
      ...n,
      winners: winners[n.key].map((w) => ({ employeeId: w.employeeId, fullName: w.fullName })),
    })),
  };
}

export async function ratingRoutes(app: FastifyInstance) {
  app.get('/api/rating/meta', async (req) => {
    requireUser(req);
    const { current } = await currentPeriods();
    const offices = (await query<{ name: string }>('SELECT name FROM branches ORDER BY sort_order, name')).map((b) => b.name);
    return { criteria: CRITERIA, ranks: RANKS, offices, nominations: NOMINATIONS, currentPeriod: current };
  });

  /**
   * Points standings over today, this month or this year (the home page chart). Each starts
   * from 0 when its day, month or year begins; today's points are part of the month's, the
   * month's of the year's, and all of them of the total. Like the directory, the director
   * and the founder are not in it. Open to everyone signed in, as the leaderboard is.
   */
  app.get('/api/rating/standings', async (req) => {
    requireUser(req);
    const { range } = z.object({ range: z.enum(['day', 'month', 'year', 'total']).default('month') }).parse(req.query);
    const { current } = await currentPeriods();
    const dayOf = `COALESCE(r.ref_date, COALESCE(r.reviewed_at, r.created_at)::date)`;
    let where: string;
    let param: string;
    if (range === 'total') {
      param = 'total';
      where = `$1 = 'total'`;
    } else if (range === 'day') {
      param = (await queryOne<{ d: string }>(`SELECT current_date::text AS d`))!.d;
      where = `${dayOf} = $1::date`;
    } else if (range === 'year') {
      param = current.slice(0, 4);
      where = `r.period LIKE $1 || '-%'`;
    } else {
      param = current;
      where = `r.period = $1`;
    }
    // The total: all points ever, with the starting points (as the rank counts them).
    const points =
      range === 'total'
        ? `(COALESCE(p.base_points, 0) + COALESCE(SUM(r.points) FILTER (WHERE ${where}), 0))`
        : `COALESCE(SUM(r.points) FILTER (WHERE ${where}), 0)`;
    const rows = await query<{
      employeeId: number; fullName: string; departmentName: string | null; positionTitle: string | null;
      photo: boolean; updatedAt: string; assignedRank: number | null; points: number; totalPoints: number;
    }>(
      `SELECT e.id AS "employeeId", concat_ws(' ', NULLIF(e.last_name, '—'), e.first_name) AS "fullName",
              d.name AS "departmentName", ps.title AS "positionTitle",
              e.photo_file_id IS NOT NULL AS photo, e.updated_at::text AS "updatedAt", p.assigned_rank AS "assignedRank",
              ${points}::int AS points,
              COALESCE(p.base_points, 0) + COALESCE(SUM(r.points), 0)::int AS "totalPoints"
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN positions ps ON ps.id = e.position_id
         LEFT JOIN rating_profiles p ON p.employee_id = e.id
         LEFT JOIN rating_entries r ON r.employee_id = e.id AND r.status = 'approved'
        WHERE e.status <> 'dismissed'
          AND ps.level IS DISTINCT FROM 'director'
          AND NOT EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id AND u.role IN ('director', 'founder'))
        GROUP BY e.id, d.name, ps.title, p.base_points, p.assigned_rank
       HAVING ${points} <> 0
        ORDER BY points DESC, "totalPoints" DESC, "fullName"
        LIMIT 50`,
      [param]
    );
    return {
      range,
      /** YYYY-MM-DD, YYYY-MM, YYYY or 'total'. */
      period: param,
      rows: rows.map((r, i) => ({
        place: i + 1,
        employeeId: r.employeeId,
        fullName: r.fullName,
        departmentName: r.departmentName,
        positionTitle: r.positionTitle,
        points: r.points,
        photoUrl: r.photo ? `/api/employees/${r.employeeId}/photo?v=${encodeURIComponent(r.updatedAt)}` : null,
        ...summary(r.totalPoints, r.assignedRank),
      })),
    };
  });

  /**
   * Staff directory for everyone signed in: name, photo, department, position, rank and points.
   * No personal data (contacts, passport, birth date) is in it.
   */
  app.get('/api/directory', async (req) => {
    requireUser(req);
    const { current } = await currentPeriods();
    const lb = await computeLeaderboard(current);
    const photos = await query<{ id: number; photo: boolean; updated_at: string }>(
      `SELECT id, photo_file_id IS NOT NULL AS photo, updated_at::text FROM employees WHERE status <> 'dismissed'`
    );
    const photoOf = new Map(photos.map((p) => [p.id, p]));
    // A points ranking of the staff: the director and the founder are not in it.
    const leaders = new Set(
      (
        await query<{ id: number }>(
          `SELECT e.id FROM employees e
             LEFT JOIN positions p ON p.id = e.position_id
             LEFT JOIN users u ON u.employee_id = e.id
            WHERE p.level = 'director' OR u.role IN ('director', 'founder')`
        )
      ).map((r) => r.id)
    );
    const list = lb.rows
      .filter((r) => !leaders.has(r.employeeId))
      .map((r) => {
        const p = photoOf.get(r.employeeId);
        return {
          employeeId: r.employeeId,
          fullName: r.fullName.replace(/^—\s*/, ''),
          departmentName: r.departmentName,
          positionTitle: r.positionTitle,
          office: r.office,
          monthPoints: r.monthPoints,
          totalPoints: r.totalPoints,
          rank: r.rank,
          photoUrl: p?.photo ? `/api/employees/${r.employeeId}/photo?v=${encodeURIComponent(p.updated_at)}` : null,
          place: 0,
        };
      })
      .sort((a, b) => b.totalPoints - a.totalPoints || a.fullName.localeCompare(b.fullName));
    // Every person gets their own place (equal points: by name).
    list.forEach((r, i) => {
      r.place = i + 1;
    });
    return list;
  });

  /**
   * Open to every signed-in user by design: an internal leaderboard. Entry details stay private.
   * `mine=1` (the management view of a department head): only the staff they look after;
   * places stay the company-wide ones.
   */
  app.get('/api/rating/leaderboard', async (req) => {
    const user = requireUser(req);
    const f = z
      .object({ period: periodSchema.optional(), office: z.string().max(80).optional(), mine: z.literal('1').optional() })
      .parse(req.query);
    const board = await computeLeaderboard(f.period ?? (await currentPeriods()).current, f.office);
    if (!f.mine || isHr(user)) return board;
    const scope = employeeScope(user, 1);
    const ids = new Set(
      (await query<{ id: number }>(`SELECT e.id FROM employees e WHERE ${scope.sql}`, scope.params)).map((r) => r.id)
    );
    return {
      ...board,
      rows: board.rows.filter((r) => ids.has(r.employeeId)),
      knowledge: board.knowledge.filter((r) => ids.has(r.employeeId)),
      nominations: board.nominations.map((n) => ({ ...n, winners: n.winners.filter((w) => ids.has(w.employeeId)) })),
    };
  });

  /** One employee's card and full history: themselves, their managers, HR and the director. */
  app.get('/api/rating/employees/:id', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const scope = employeeScope(user, 2);
    const emp = await queryOne<{ fullName: string; basePoints: number; office: string | null; assignedRank: number | null }>(
      `SELECT concat_ws(' ', e.last_name, e.first_name) AS "fullName",
              COALESCE(p.base_points, 0) AS "basePoints", br.name AS office, p.assigned_rank AS "assignedRank"
         FROM employees e LEFT JOIN rating_profiles p ON p.employee_id = e.id LEFT JOIN branches br ON br.id = e.branch_id
        WHERE e.id = $1 AND ${scope.sql}`,
      [id, ...scope.params]
    );
    if (!emp) throw notFound('Xodim');
    const entries = await query<{ status: string; points: number; period: string }>(
      `SELECT ${ENTRY_COLUMNS} FROM rating_entries r JOIN employees e ON e.id = r.employee_id
        WHERE r.employee_id = $1 ORDER BY r.period DESC, r.created_at DESC LIMIT 300`,
      [id]
    );
    const earned = await queryOne<{ sum: number }>(
      `SELECT COALESCE(SUM(points), 0)::int AS sum FROM rating_entries WHERE employee_id = $1 AND status = 'approved'`,
      [id]
    );
    const total = emp.basePoints + earned!.sum;
    const { current } = await currentPeriods();
    const monthPoints = entries
      .filter((x) => x.status === 'approved' && x.period === current)
      .reduce((s, x) => s + x.points, 0);
    return {
      employeeId: id,
      ...emp,
      monthPoints,
      ...summary(total, emp.assignedRank),
      nextRank: nextRankFor(total, emp.assignedRank),
      entries,
    };
  });

  /** Entries waiting for review, within what the caller may see. */
  app.get('/api/rating/entries/pending', async (req) => {
    const user = requireUser(req);
    const scope = employeeScope(user, 1);
    return query(
      `SELECT ${ENTRY_COLUMNS} FROM rating_entries r JOIN employees e ON e.id = r.employee_id
        WHERE r.status = 'pending' AND ${scope.sql} ORDER BY r.created_at LIMIT 200`,
      scope.params
    );
  });

  app.post('/api/rating/entries', async (req, reply) => {
    const user = requireUser(req);
    return reply.code(201).send(await createEntry(req, user));
  });

  const review = (to: 'approved' | 'rejected' | 'revoked', from: 'pending' | 'approved') =>
    async (req: FastifyRequest) => {
      const user = requireUser(req);
      if (!isHr(user)) throw new HttpError(403, 'Faqat HR administrator tasdiqlaydi.');
      const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
      const { note } = reviewBody.parse(req.body ?? {});
      return transaction(async (db) => {
        const entry = await queryOne<{ employee_id: number; status: string; criterion: string; points: number }>(
          'SELECT employee_id, status, criterion, points FROM rating_entries WHERE id = $1 FOR UPDATE',
          [id],
          db
        );
        if (!entry) throw notFound('Ariza');
        if (entry.status !== from) throw new HttpError(409, 'Bu ariza holati allaqachon o\'zgargan.');
        if (entry.employee_id === user.employeeId) throw new HttpError(403, "O'zingizning arizangizni ko'rib chiqa olmaysiz.");
        await query(
          `UPDATE rating_entries SET status = $2, reviewed_by = $3, reviewed_at = now(), review_note = $4 WHERE id = $1`,
          [id, to, user.id, note],
          db
        );
        await audit(req, to, 'rating_entry', id, { employeeId: entry.employee_id, points: entry.points, note }, db);
        const label = criterionByKey(entry.criterion)?.label ?? entry.criterion;
        if (to === 'approved') {
          await notifyPoints(entry.employee_id, entry.points, label, id, db);
          await announceRank(entry.employee_id, db);
        } else {
          await notifyUsers(
            await userOfEmployee(entry.employee_id, db),
            {
              kind: 'rating',
              title: `${to === 'rejected' ? 'Rad etildi' : 'Bekor qilindi'}: ${label}`,
              body: note,
              link: 'points',
              dedupeKey: `rating-${to}:${id}`,
            },
            db
          );
        }
        return { id, status: to };
      });
    };
  app.post('/api/rating/entries/:id/approve', review('approved', 'pending'));
  app.post('/api/rating/entries/:id/reject', review('rejected', 'pending'));
  app.post('/api/rating/entries/:id/revoke', review('revoked', 'approved'));

  /** Starting points and office. Raising the start does not announce a rank to the whole company. */
  app.put('/api/rating/profiles/:employeeId', async (req) => {
    const user = requireUser(req);
    if (!isHr(user)) throw new HttpError(403, 'Faqat HR administrator.');
    const { employeeId } = z.object({ employeeId: z.coerce.number().int().positive() }).parse(req.params);
    const body = profileBody.parse(req.body);
    return transaction(async (db) => {
      const emp = await queryOne('SELECT id FROM employees WHERE id = $1', [employeeId], db);
      if (!emp) throw notFound('Xodim');
      await query(
        `INSERT INTO rating_profiles (employee_id, base_points) VALUES ($1, $2)
         ON CONFLICT (employee_id) DO UPDATE SET base_points = $2, updated_at = now()`,
        [employeeId, body.basePoints],
        db
      );
      if (body.assignedRank !== undefined) {
        await query('UPDATE rating_profiles SET assigned_rank = $2 WHERE employee_id = $1', [employeeId, body.assignedRank], db);
      }
      const row = await queryOne<{ total: number; assigned: number | null }>(
        `SELECT $2::int + COALESCE((SELECT SUM(points) FROM rating_entries
                  WHERE employee_id = $1 AND status = 'approved'), 0)::int AS total,
                (SELECT assigned_rank FROM rating_profiles WHERE employee_id = $1) AS assigned`,
        [employeeId, body.basePoints],
        db
      );
      // Ranks HR sets (and starting points) are not celebrated; ranks earned later are.
      await query(
        'UPDATE rating_profiles SET announced_rank = GREATEST(announced_rank, $2) WHERE employee_id = $1',
        [employeeId, rankFor(row!.total, row!.assigned).level],
        db
      );
      await audit(req, 'update', 'rating_profile', employeeId, body, db);
      return { employeeId, ...body };
    });
  });
}
