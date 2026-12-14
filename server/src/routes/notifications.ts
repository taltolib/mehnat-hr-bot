import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireRole, requireUser } from '../auth.ts';
import { query, queryOne } from '../db.ts';
import { runReminders } from '../reminders.ts';

export async function notificationRoutes(app: FastifyInstance) {
  app.get('/api/notifications', async (req) => {
    const user = requireUser(req);
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const [items, unread] = await Promise.all([
      query(
        `SELECT id, kind, title, body, link, read_at AS "readAt", created_at AS "createdAt"
           FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
        [user.id, limit]
      ),
      queryOne<{ n: number }>('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [user.id]),
    ]);
    return { unread: unread?.n ?? 0, items };
  });

  app.post<{ Params: { id: string } }>('/api/notifications/:id/read', async (req) => {
    const user = requireUser(req);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    await query('UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL', [id, user.id]);
    return { ok: true };
  });

  app.post('/api/notifications/read-all', async (req) => {
    const user = requireUser(req);
    await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [user.id]);
    return { ok: true };
  });

  /** HR can trigger the reminder check manually (it also runs hourly). */
  app.post('/api/notifications/run-reminders', async (req) => {
    requireRole(req, 'hr_admin');
    const body = z.object({ today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body ?? {});
    return { created: await runReminders(body.today) };
  });
}
