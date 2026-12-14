/**
 * In-app notifications (spec §8). Rows are deduplicated per user by
 * `dedupeKey`, so scheduled reminders can run repeatedly without spamming.
 * Optional e-mail copies are sent later by `sendPendingEmails` (outside any
 * transaction), only when SMTP is configured.
 */
import nodemailer from 'nodemailer';
import { config } from './config.ts';
import { query, type Db } from './db.ts';
import { nudgeUsers } from './live.ts';

export type NotificationKind =
  | 'birthday'
  | 'doc_expiry'
  | 'cert_expiry'
  | 'new_employee'
  | 'position_change'
  | 'announcement'
  | 'review'
  | 'submission'
  | 'rating'
  | 'test'
  | 'doc_required'
  | 'daily'
  | 'task';

export interface NotificationInput {
  kind: NotificationKind;
  title: string;
  body?: string | null;
  /** UI section to open, e.g. 'documents'. */
  link?: string | null;
  dedupeKey?: string | null;
}

export async function notifyUsers(userIds: Iterable<number>, n: NotificationInput, db?: Db): Promise<number> {
  const ids = [...new Set(userIds)].filter((x) => Number.isInteger(x));
  if (!ids.length) return 0;
  const rows = await query(
    `INSERT INTO notifications (user_id, kind, title, body, link, dedupe_key)
     SELECT u, $2, $3, $4, $5, $6 FROM unnest($1::int[]) AS u
     ON CONFLICT (user_id, dedupe_key) DO NOTHING
     RETURNING id`,
    [ids, n.kind, n.title.slice(0, 200), n.body?.slice(0, 1000) ?? null, n.link ?? null, n.dedupeKey ?? null],
    db
  );
  // Their open pages re-read the bell; a short delay lets a surrounding transaction commit.
  if (rows.length) setTimeout(() => nudgeUsers(ids), 700);
  return rows.length;
}

// ---- Recipients ----------------------------------------------------------------------

export async function usersWithRole(roles: string[], db?: Db): Promise<number[]> {
  const rows = await query<{ id: number }>(
    `SELECT id FROM users WHERE role = ANY($1::user_role[]) AND NOT is_blocked`,
    [roles],
    db
  );
  return rows.map((r) => r.id);
}

export async function userOfEmployee(employeeId: number, db?: Db): Promise<number[]> {
  const rows = await query<{ id: number }>('SELECT id FROM users WHERE employee_id = $1 AND NOT is_blocked', [employeeId], db);
  return rows.map((r) => r.id);
}

export async function allActiveUsers(db?: Db): Promise<number[]> {
  const rows = await query<{ id: number }>('SELECT id FROM users WHERE NOT is_blocked', [], db);
  return rows.map((r) => r.id);
}

export const without = (ids: number[], exclude: number | null | undefined) => ids.filter((x) => x !== exclude);

// ---- E-mail (optional) ------------------------------------------------------------------

let transport: nodemailer.Transporter | null | undefined;

function mailer(): nodemailer.Transporter | null {
  if (transport !== undefined) return transport;
  transport = config.smtp
    ? nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.secure,
        auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
      })
    : null;
  return transport;
}

/** E-mails notifications created in the last day to users whose employee card has an e-mail. */
export async function sendPendingEmails(log: (msg: string) => void = () => {}): Promise<number> {
  const t = mailer();
  if (!t || !config.smtp) return 0;
  const pending = await query<{ id: number; email: string; title: string; body: string | null }>(
    `SELECT n.id, e.email, n.title, n.body
       FROM notifications n
       JOIN users u ON u.id = n.user_id AND NOT u.is_blocked
       JOIN employees e ON e.id = u.employee_id
      WHERE n.emailed_at IS NULL AND n.created_at > now() - interval '1 day'
        AND e.email IS NOT NULL AND e.email <> ''
      ORDER BY n.id LIMIT 200`
  );
  let sent = 0;
  for (const p of pending) {
    try {
      await t.sendMail({
        from: config.smtp.from,
        to: p.email,
        subject: `Mehnat HR: ${p.title}`,
        text: `${p.title}\n\n${p.body ?? ''}\n\n— Mehnat HR Portal`,
      });
      sent++;
    } catch (err) {
      log(`Email yuborilmadi (${p.email}): ${err instanceof Error ? err.message : err}`);
    }
    // Mark even on failure so a broken address is not retried forever.
    await query('UPDATE notifications SET emailed_at = now() WHERE id = $1', [p.id]);
  }
  return sent;
}
