/** Receives browser errors (src/lib/errorReport.ts) and writes them to the server log. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const body = z.object({
  kind: z.string().max(40),
  message: z.string().max(500),
  stack: z.string().max(4000).optional(),
  url: z.string().max(200).optional(),
  section: z.string().max(100).optional(),
  extra: z.string().max(2000).optional(),
});

export async function clientErrorRoutes(app: FastifyInstance) {
  app.post(
    '/api/client-errors',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const b = body.safeParse(req.body);
      if (b.success) {
        req.log.warn(
          { clientError: b.data, user: req.user?.username ?? null, role: req.user?.role ?? null, ua: String(req.headers['user-agent'] ?? '').slice(0, 200) },
          'client error'
        );
      }
      return reply.code(204).send();
    }
  );
}
