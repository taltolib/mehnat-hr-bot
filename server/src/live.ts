/**
 * Live updates: open pages keep one Server-Sent Events stream (/api/events). When someone
 * changes shared data (a request, document, certificate, announcement, points, an employee)
 * every open page is told "changed" and re-reads what it shows; when a notification is
 * created for someone, their pages are told "notify" so the bell updates at once.
 * Events carry no data, only a nudge: each page re-reads through the normal, scoped API.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireUser } from './auth.ts';

interface Client {
  userId: number;
  reply: FastifyReply;
}

const clients = new Set<Client>();

function send(c: Client, event: string) {
  try {
    c.reply.raw.write(`event: ${event}\ndata: {}\n\n`);
  } catch {
    clients.delete(c);
  }
}

/** Tell every open page that shared data changed. */
export function broadcastChanged() {
  for (const c of clients) send(c, 'changed');
}

/** Tell these users' open pages that they have a new notification. */
export function nudgeUsers(userIds: Iterable<number>) {
  const ids = new Set(userIds);
  if (!ids.size) return;
  for (const c of clients) if (ids.has(c.userId)) send(c, 'notify');
}

/** Writes that change what other people see. Test answers, reads of notifications etc. are left out. */
const SHARED = /^\/api\/(announcements|leave-requests|documents|certificates|employees|courses|rating|education|departments|branches|positions|users|required-docs)(\/|\?|$)/;

export function isSharedWrite(req: FastifyRequest, statusCode: number): boolean {
  return req.method !== 'GET' && req.method !== 'HEAD' && statusCode < 400 && SHARED.test(req.url);
}

/** Installed on the root instance (not as a plugin), so the hook sees every route. */
export function installLive(app: FastifyInstance) {
  // A burst of writes (a form with a file is two requests) becomes one nudge.
  let pending: NodeJS.Timeout | null = null;
  app.addHook('onResponse', async (req, reply) => {
    if (!isSharedWrite(req, reply.statusCode)) return;
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      broadcastChanged();
    }, 500);
  });

  app.get('/api/events', async (req, reply) => {
    const user = requireUser(req, { allowPasswordChangePending: true });
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Proxies must pass each event on at once instead of buffering the stream.
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write('retry: 5000\n\n');
    const client: Client = { userId: user.id, reply };
    clients.add(client);
    // Keeps the connection open through the tunnel's idle timeout.
    const beat = setInterval(() => {
      try {
        reply.raw.write(': ping\n\n');
      } catch {
        /* closed; the close handler cleans up */
      }
    }, 25_000);
    req.raw.on('close', () => {
      clearInterval(beat);
      clients.delete(client);
    });
  });
}

/** For tests and shutdown. */
export function closeLiveClients() {
  for (const c of clients) {
    try {
      c.reply.raw.end();
    } catch {
      /* already closed */
    }
  }
  clients.clear();
}
