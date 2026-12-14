/**
 * Reports (spec §9) as Excel or PDF. Every report is limited to the
 * employees the viewer may see; reports touching confidential documents
 * are for HR only.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { employeeScope } from '../access.ts';
import { audit } from '../audit.ts';
import { requireRole, type SessionUser, isHr } from '../auth.ts';
import { query } from '../db.ts';
import { HttpError } from '../errors.ts';
import { rankFor } from '../rating.ts';
import { renderPdf, renderXlsx, type Report } from '../report-render.ts';
import { classify, dayRows, loadSettings, localNow } from './attendance.ts';
import { CONFIDENTIAL_CATEGORIES, seesConfidential } from './records.ts';
import { REQUIRED_DOCS, isMissing, requiredDocStatus, type RequiredStatus } from '../requiredDocs.ts';

const STATUS: Record<string, string> = { active: 'Faol', on_leave: "Ta'tilda", probation: 'Sinov muddatida', dismissed: "Ishdan bo'shagan" };
const APPROVAL: Record<string, string> = { pending: 'Kutilmoqda', approved: 'Tasdiqlangan', rejected: 'Rad etilgan' };
const LEVEL: Record<string, string> = { director: 'Direktor', head: 'Boshliq', chief_specialist: 'Bosh mutaxassis', specialist: 'Mutaxassis', intern: 'Stajyor' };
const DOC_CAT: Record<string, string> = {
  diploma: 'Diplom', criminal_record: 'Sudlanmaganlik', narcology: 'Narkologiya', contract: 'Shartnoma', application: 'Ishga qabul arizasi', hiring_order: 'Ishga qabul buyrug\'i', dismissal_order: 'Ishdan bo\'shatish buyrug\'i', other: 'Boshqa',
  passport: 'Pasport', psychiatric: 'Ruhiy salomatlik', residence: 'Yashash joyi', mymehnat: 'my.mehnat', medical: 'Tibbiy', military: 'Harbiy',
};

const d = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

function tenure(from: string, to: string | null): string {
  const [fy, fm, fd] = from.split('-').map(Number);
  const end = (to ?? localNow().today).split('-').map(Number);
  let months = (end[0] - fy) * 12 + (end[1] - fm) - (end[2] < fd ? 1 : 0);
  if (months < 0) months = 0;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} yil` : '', m ? `${m} oy` : ''].filter(Boolean).join(' ') || '1 oydan kam';
}

const params = z.object({
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  days: z.coerce.number().int().min(1).max(730).default(30),
  status: z.enum(['active', 'all']).default('active'),
});
type Params = z.infer<typeof params>;

type Builder = (user: SessionUser, p: Params) => Promise<Report>;

/** Employees visible to the user (alias e), with department/position names. */
async function scopedEmployees(user: SessionUser, includeDismissed: boolean) {
  const scope = employeeScope(user, 1);
  return query<Record<string, any>>(
    `SELECT e.id, concat_ws(' ', e.last_name, e.first_name, e.middle_name) AS name, e.phone, e.birth_date, e.hire_date,
            e.dismissal_date, e.dismissal_reason, e.status, dep.name AS dept, p.title AS position, p.level,
            (SELECT count(*)::int FROM certificates c WHERE c.employee_id = e.id AND c.status = 'approved') AS certs,
            (SELECT COALESCE((SELECT base_points FROM rating_profiles rp WHERE rp.employee_id = e.id), 0)
                    + COALESCE((SELECT SUM(points) FROM rating_entries r WHERE r.employee_id = e.id AND r.status = 'approved'), 0))::int AS rating
       FROM employees e
       LEFT JOIN departments dep ON dep.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
      WHERE ${scope.sql} ${includeDismissed ? '' : "AND e.status <> 'dismissed'"}
      ORDER BY dep.name NULLS LAST, lower(e.last_name), lower(e.first_name)`,
    scope.params
  );
}

const REPORTS: Record<string, { title: string; hrOnly?: boolean; build: Builder }> = {
  employees: {
    title: 'Umumiy xodimlar hisoboti',
    build: async (user, p) => {
      const rows = await scopedEmployees(user, p.status === 'all');
      return {
        title: 'Umumiy xodimlar hisoboti',
        subtitle: `${p.status === 'all' ? 'Barcha xodimlar (arxiv bilan)' : 'Faol xodimlar'} · jami ${rows.length} nafar`,
        columns: [
          { key: 'n', header: 'T/r', width: 5, align: 'right' },
          { key: 'name', header: 'F.I.Sh.', width: 30 },
          { key: 'phone', header: 'Telefon', width: 16 },
          { key: 'birth', header: "Tug'ilgan sana", width: 12 },
          { key: 'position', header: 'Lavozimi', width: 20 },
          { key: 'dept', header: "Bo'limi", width: 20 },
          { key: 'hire', header: 'Ishga kirgan', width: 12 },
          { key: 'tenure', header: 'Ish staji', width: 13 },
          { key: 'certs', header: 'Sertifikatlar', width: 10, align: 'right' },
          { key: 'rating', header: 'Ball', width: 8, align: 'right' },
          { key: 'status', header: 'Holati', width: 14 },
        ],
        rows: rows.map((e, i) => ({
          n: i + 1,
          name: e.name,
          phone: e.phone ?? '',
          birth: d(e.birth_date),
          position: e.position ?? '',
          dept: e.dept ?? '',
          hire: d(e.hire_date),
          tenure: tenure(e.hire_date, e.dismissal_date),
          certs: e.certs,
          rating: e.rating ?? '',
          status: STATUS[e.status],
        })),
      };
    },
  },

  by_department: {
    title: "Bo'limlar va lavozimlar kesimida",
    build: async (user) => {
      const rows = await scopedEmployees(user, false);
      const groups = new Map<string, Record<string, number>>();
      for (const e of rows) {
        const g = groups.get(e.dept ?? "Bo'limsiz") ?? { total: 0, director: 0, head: 0, chief_specialist: 0, specialist: 0, intern: 0, none: 0 };
        g.total++;
        g[e.level ?? 'none']++;
        groups.set(e.dept ?? "Bo'limsiz", g);
      }
      const out: Record<string, string | number>[] = [...groups.entries()].map(([dept, g]) => ({ dept, ...g }));
      const sum = (k: string) => out.reduce((s, r) => s + Number(r[k] ?? 0), 0);
      out.push({ dept: 'JAMI', total: sum('total'), director: sum('director'), head: sum('head'), chief_specialist: sum('chief_specialist'), specialist: sum('specialist'), intern: sum('intern'), none: sum('none') });
      return {
        title: "Bo'limlar va lavozimlar kesimida xodimlar soni",
        columns: [
          { key: 'dept', header: "Bo'lim", width: 28 },
          { key: 'total', header: 'Jami', width: 8, align: 'right' },
          ...Object.entries(LEVEL).map(([k, v]) => ({ key: k, header: v, width: 12, align: 'right' as const })),
          { key: 'none', header: 'Lavozimsiz', width: 10, align: 'right' },
        ],
        rows: out,
      };
    },
  },

  hires_dismissals: {
    title: "Ishga qabul qilingan va ishdan bo'shaganlar",
    build: async (user, p) => {
      const { today } = localNow();
      const from = p.from ?? `${today.slice(0, 4)}-01-01`;
      const to = p.to ?? today;
      const rows = (await scopedEmployees(user, true)).flatMap((e) => {
        const out = [];
        if (e.hire_date >= from && e.hire_date <= to) out.push({ type: 'Qabul qilindi', date: e.hire_date, e, reason: '' });
        if (e.dismissal_date && e.dismissal_date >= from && e.dismissal_date <= to) out.push({ type: "Bo'shadi", date: e.dismissal_date, e, reason: e.dismissal_reason ?? '' });
        return out;
      });
      rows.sort((a, b) => (a.date < b.date ? -1 : 1));
      return {
        title: "Ishga qabul qilingan va ishdan bo'shaganlar",
        subtitle: `${d(from)} — ${d(to)} · qabul: ${rows.filter((r) => r.type === 'Qabul qilindi').length}, bo'shagan: ${rows.filter((r) => r.type !== 'Qabul qilindi').length}`,
        columns: [
          { key: 'date', header: 'Sana', width: 12 },
          { key: 'type', header: 'Turi', width: 14 },
          { key: 'name', header: 'F.I.Sh.', width: 30 },
          { key: 'position', header: 'Lavozimi', width: 20 },
          { key: 'dept', header: "Bo'limi", width: 20 },
          { key: 'reason', header: 'Sababi', width: 24 },
        ],
        rows: rows.map((r) => ({ date: d(r.date), type: r.type, name: r.e.name, position: r.e.position ?? '', dept: r.e.dept ?? '', reason: r.reason })),
      };
    },
  },

  ratings: {
    title: 'Xodimlar reytingi',
    build: async (user) => {
      const scope = employeeScope(user, 1);
      const rows = await query<Record<string, any>>(
        `SELECT concat_ws(' ', NULLIF(e.last_name, '—'), e.first_name) AS name, dep.name AS dept,
                rp.assigned_rank, to_char(current_date, 'YYYY-MM') AS period,
                (COALESCE(rp.base_points, 0) + COALESCE(SUM(r.points), 0))::int AS total,
                COALESCE(SUM(r.points) FILTER (WHERE r.period = to_char(current_date, 'YYYY-MM')), 0)::int AS month,
                COALESCE(SUM(r.points) FILTER (WHERE r.period = to_char(current_date, 'YYYY-MM') AND r.points < 0), 0)::int AS penalties
           FROM employees e
           LEFT JOIN departments dep ON dep.id = e.department_id
           LEFT JOIN rating_profiles rp ON rp.employee_id = e.id
           LEFT JOIN rating_entries r ON r.employee_id = e.id AND r.status = 'approved'
          WHERE ${scope.sql} AND e.status <> 'dismissed'
          GROUP BY e.id, dep.name, rp.base_points, rp.assigned_rank
          ORDER BY total DESC, month DESC, lower(e.last_name)`,
        scope.params
      );
      return {
        title: 'Xodimlar reytingi (ballar)',
        subtitle: rows.length ? `Joriy oy: ${rows[0].period}` : undefined,
        columns: [
          { key: 'n', header: "O'rin", width: 6, align: 'right' },
          { key: 'name', header: 'F.I.Sh.', width: 28 },
          { key: 'dept', header: "Bo'limi", width: 18 },
          { key: 'rank', header: 'Daraja', width: 12 },
          { key: 'month', header: 'Shu oy', width: 9, align: 'right' },
          { key: 'penalties', header: 'Jarima (oy)', width: 10, align: 'right' },
          { key: 'total', header: 'Jami ball', width: 10, align: 'right' },
        ],
        rows: rows.map((r, i) => ({ ...r, n: i + 1, rank: rankFor(r.total, r.assigned_rank).title })),
      };
    },
  },

  certificates: {
    title: 'Sertifikatlar hisoboti',
    build: async (user) => {
      const scope = employeeScope(user, 1);
      const rows = await query<Record<string, any>>(
        `SELECT concat_ws(' ', e.last_name, e.first_name) AS name, dep.name AS dept, c.title, c.provider,
                c.issued_date, c.expiry_date, c.status, c.score_points
           FROM certificates c JOIN employees e ON e.id = c.employee_id
           LEFT JOIN departments dep ON dep.id = e.department_id
          WHERE ${scope.sql}
          ORDER BY lower(e.last_name), c.issued_date DESC`,
        scope.params
      );
      return {
        title: 'Sertifikatlar hisoboti',
        subtitle: `Jami ${rows.length} ta, tasdiqlangan: ${rows.filter((r) => r.status === 'approved').length}`,
        columns: [
          { key: 'name', header: 'Xodim', width: 26 },
          { key: 'dept', header: "Bo'limi", width: 18 },
          { key: 'title', header: 'Sertifikat', width: 28 },
          { key: 'provider', header: 'Tashkilot', width: 20 },
          { key: 'issued', header: 'Berilgan', width: 11 },
          { key: 'expiry', header: 'Amal qiladi', width: 11 },
          { key: 'status', header: 'Holati', width: 12 },
        ],
        rows: rows.map((r) => ({ ...r, issued: d(r.issued_date), expiry: r.expiry_date ? d(r.expiry_date) : 'Muddatsiz', status: APPROVAL[r.status] })),
      };
    },
  },

  contracts: {
    title: 'Mehnat shartnomalari',
    hrOnly: true,
    build: async (user, p) => {
      void user;
      const rows = await query<Record<string, any>>(
        `SELECT concat_ws(' ', e.last_name, e.first_name, e.middle_name) AS name, dep.name AS dept, pos.title AS position,
                c.contract_number, c.contract_date::text, c.kind, c.start_date::text, c.end_date::text,
                c.probation_months, c.salary::float8 AS salary, c.rate::float8 AS rate, c.note
           FROM employees e
           LEFT JOIN departments dep ON dep.id = e.department_id
           LEFT JOIN positions pos ON pos.id = e.position_id
           LEFT JOIN LATERAL (SELECT * FROM employment_contracts c WHERE c.employee_id = e.id
                               ORDER BY c.start_date DESC, c.id DESC LIMIT 1) c ON true
          WHERE ${p.status === 'all' ? 'true' : "e.status <> 'dismissed'"}
          ORDER BY dep.name NULLS LAST, lower(e.last_name), lower(e.first_name)`
      );
      const missing = rows.filter((r) => !r.contract_number).length;
      return {
        title: 'Mehnat shartnomalari',
        subtitle: `Amaldagi shartnomalar · jami ${rows.length} nafar${missing ? `, ${missing} nafarda shartnoma kiritilmagan` : ''}`,
        columns: [
          { key: 'n', header: 'T/r', width: 5, align: 'right' },
          { key: 'name', header: 'F.I.Sh.', width: 30 },
          { key: 'position', header: 'Lavozimi', width: 20 },
          { key: 'dept', header: "Bo'limi", width: 20 },
          { key: 'number', header: 'Shartnoma №', width: 12 },
          { key: 'date', header: 'Tuzilgan sana', width: 12 },
          { key: 'kind', header: 'Turi', width: 12 },
          { key: 'start', header: 'Boshlanishi', width: 12 },
          { key: 'end', header: 'Tugashi', width: 12 },
          { key: 'probation', header: 'Sinov (oy)', width: 9, align: 'right' },
          { key: 'rate', header: 'Stavka', width: 8, align: 'right' },
          { key: 'salary', header: 'Maosh', width: 14, align: 'right' },
          { key: 'note', header: 'Izoh', width: 24 },
        ],
        rows: rows.map((r, i) => ({
          n: i + 1,
          name: r.name,
          position: r.position ?? '',
          dept: r.dept ?? '',
          number: r.contract_number ?? 'Kiritilmagan',
          date: d(r.contract_date),
          kind: r.kind === 'fixed' ? 'Muddatli' : r.kind === 'indefinite' ? 'Muddatsiz' : '',
          start: d(r.start_date),
          end: r.kind === 'fixed' ? d(r.end_date) : '',
          probation: r.contract_number ? r.probation_months || '' : '',
          rate: r.contract_number ? r.rate : '',
          salary: r.salary ?? '',
          note: r.note ?? '',
        })),
      };
    },
  },

  missing_documents: {
    title: 'Hujjatlari yetishmaydigan xodimlar',
    hrOnly: true,
    build: async (user) => {
      void user;
      const status = await requiredDocStatus(null);
      const rows = await query<{ id: number; name: string; dept: string | null; position: string | null }>(
        `SELECT e.id, concat_ws(' ', e.last_name, e.first_name) AS name, dep.name AS dept, p.title AS position
           FROM employees e
           LEFT JOIN departments dep ON dep.id = e.department_id
           LEFT JOIN positions p ON p.id = e.position_id
          WHERE e.status <> 'dismissed'
          ORDER BY lower(e.last_name)`
      );
      const MARK: Record<RequiredStatus, string> = { approved: 'bor', pending: 'tekshiruvda', exempt: 'kerak emas', missing: "YO'Q", rejected: 'rad etilgan' };
      const missing = rows.filter((r) => (status.get(r.id) ?? []).some(isMissing));
      return {
        title: 'Hujjatlari yetishmaydigan xodimlar',
        subtitle: `Majburiy hujjatlar ro'yxati bo'yicha · ${missing.length} nafar`,
        columns: [
          { key: 'name', header: 'Xodim', width: 26 },
          { key: 'position', header: 'Lavozimi', width: 16 },
          { key: 'dept', header: "Bo'limi", width: 16 },
          ...REQUIRED_DOCS.map((r) => ({ key: r.category, header: DOC_CAT[r.category] ?? r.category, width: 12, align: 'center' as const })),
        ],
        rows: missing.map((r) => {
          const items = new Map((status.get(r.id) ?? []).map((i) => [i.category, i.status]));
          return {
            name: r.name,
            position: r.position ?? '',
            dept: r.dept ?? '',
            ...Object.fromEntries(REQUIRED_DOCS.map((d) => [d.category, items.has(d.category) ? MARK[items.get(d.category)!] : '—'])),
          };
        }),
      };
    },
  },

  expiring: {
    title: 'Muddati tugayotgan hujjatlar va sertifikatlar',
    build: async (user, p) => {
      const scope = employeeScope(user, 2);
      const hr = seesConfidential(user);
      const rows = await query<Record<string, any>>(
        `SELECT * FROM (
           SELECT 'Hujjat' AS kind, d.category::text AS category, d.title, d.expiry_date, d.employee_id,
                  concat_ws(' ', e.last_name, e.first_name) AS name, dep.name AS dept
             FROM hr_documents d JOIN employees e ON e.id = d.employee_id LEFT JOIN departments dep ON dep.id = e.department_id
            WHERE ${scope.sql} AND d.status <> 'rejected' ${hr ? '' : `AND NOT (d.category = ANY($${scope.params.length + 2}::doc_category[]))`}
           UNION ALL
           SELECT 'Sertifikat', NULL, c.title, c.expiry_date, c.employee_id, concat_ws(' ', e.last_name, e.first_name), dep.name
             FROM certificates c JOIN employees e ON e.id = c.employee_id LEFT JOIN departments dep ON dep.id = e.department_id
            WHERE ${scope.sql} AND c.status <> 'rejected'
         ) x
         WHERE expiry_date IS NOT NULL AND expiry_date <= current_date + $1::int
         ORDER BY expiry_date`,
        [p.days, ...scope.params, ...(hr ? [] : [CONFIDENTIAL_CATEGORIES])]
      );
      const { today } = localNow();
      return {
        title: 'Muddati tugayotgan va o\'tgan hujjatlar va sertifikatlar',
        subtitle: `Keyingi ${p.days} kun ichida va muddati o'tganlar · ${rows.length} ta`,
        columns: [
          { key: 'expiry', header: 'Muddat', width: 11 },
          { key: 'left', header: 'Qoldi', width: 12 },
          { key: 'kind', header: 'Turi', width: 16 },
          { key: 'title', header: 'Nomi', width: 30 },
          { key: 'name', header: 'Xodim', width: 26 },
          { key: 'dept', header: "Bo'limi", width: 18 },
        ],
        rows: rows.map((r) => {
          const left = Math.round((Date.parse(`${r.expiry_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
          return {
            expiry: d(r.expiry_date),
            left: left < 0 ? `${-left} kun o'tdi` : left === 0 ? 'Bugun' : `${left} kun`,
            kind: r.category ? `Hujjat: ${DOC_CAT[r.category]}` : r.kind,
            title: r.title,
            name: r.name,
            dept: r.dept ?? '',
          };
        }),
      };
    },
  },

  timesheet: {
    title: 'Davomat tabeli',
    build: async (user, p) => {
      const { today } = localNow();
      const month = p.month ?? today.slice(0, 7);
      const [y, m] = month.split('-').map(Number);
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const settings = await loadSettings();
      const raw = await dayRows(user, `${month}-01`, `${month}-${String(last).padStart(2, '0')}`);
      const { minutes } = localNow();
      const CODE: Record<string, string> = { present: '+', late: 'K', absent: '—', excused: 'S', leave: 'T', weekend: 'D', not_yet: '', future: '' };
      type Row = { name: string; dept: string; days: Record<string, string>; present: number; late: number; absent: number; excused: number; leave: number; notes: string[] };
      const byEmp = new Map<number, Row>();
      for (const r of raw) {
        const c = classify(r, settings, today, minutes);
        const e: Row = byEmp.get(r.employee_id) ?? { name: r.full_name, dept: r.department_name ?? '', days: {}, present: 0, late: 0, absent: 0, excused: 0, leave: 0, notes: [] };
        e.days[`d${Number(r.day.slice(8))}`] = CODE[c.status];
        if (c.status === 'present') e.present++;
        if (c.status === 'late') e.late++;
        if (c.status === 'absent') e.absent++;
        if (c.status === 'excused') e.excused++;
        if (c.status === 'leave') e.leave++;
        if (c.note) e.notes.push(`${Number(r.day.slice(8))}: ${c.note}`);
        byEmp.set(r.employee_id, e);
      }
      return {
        title: `Davomat tabeli — ${String(m).padStart(2, '0')}.${y}`,
        subtitle: `Ish vaqti ${settings.workStart}–${settings.workEnd}`,
        columns: [
          { key: 'name', header: 'Xodim', width: 22 },
          ...Array.from({ length: last }, (_, i) => ({ key: `d${i + 1}`, header: String(i + 1), width: 3, align: 'center' as const })),
          { key: 'worked', header: 'Keldi', width: 5, align: 'right' },
          { key: 'late', header: 'Kech.', width: 5, align: 'right' },
          { key: 'absent', header: 'Kelm.', width: 5, align: 'right' },
          { key: 'excused', header: 'Sab.', width: 5, align: 'right' },
          { key: 'leave', header: "Ta'til", width: 5, align: 'right' },
          { key: 'notes', header: 'Izohlar', width: 30 },
        ],
        rows: [...byEmp.values()].map((e) => ({
          name: e.name,
          ...e.days,
          worked: e.present + e.late,
          late: e.late,
          absent: e.absent,
          excused: e.excused,
          leave: e.leave,
          notes: e.notes.join('; '),
        })),
        note: "Belgilar: + keldi, K kechikdi, — kelmadi, S sababli kelmadi, T ta'tilda, D dam olish kuni. Izohlar: kun raqami va HR izohi.",
      };
    },
  },
};

export const REPORT_TYPES = Object.keys(REPORTS);

export async function reportRoutes(app: FastifyInstance) {
  app.get('/api/reports', async (req) => {
    const user = requireRole(req, 'hr_admin', 'director');
    return Object.entries(REPORTS)
      .filter(([, r]) => !r.hrOnly || isHr(user))
      .map(([type, r]) => ({ type, title: r.title }));
  });

  app.get<{ Params: { type: string } }>('/api/reports/:type', async (req, reply) => {
    const user = requireRole(req, 'hr_admin', 'director');
    const def = REPORTS[req.params.type];
    if (!def) throw new HttpError(404, 'Hisobot topilmadi.');
    if (def.hrOnly && !isHr(user)) throw new HttpError(403, "Bu hisobot faqat HR bo'limi uchun.");
    const p = params.parse(req.query);
    const report = await def.build(user, p);
    const buf = p.format === 'pdf' ? await renderPdf(report) : await renderXlsx(report);
    await audit(req, 'export', 'report', req.params.type, { format: p.format, rows: report.rows.length });
    const name = `${req.params.type}_${localNow().today}.${p.format}`;
    return reply
      .header('Content-Type', p.format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${name}"`)
      .header('Cache-Control', 'private, no-store')
      .send(buf);
  });
}

