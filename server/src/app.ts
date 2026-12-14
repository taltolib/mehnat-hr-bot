import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError } from 'fastify';
import { ZodError } from 'zod';
import { loadSession, SESSION_COOKIE } from './auth.ts';
import { config } from './config.ts';
import { HttpError } from './errors.ts';
import { attendanceRoutes } from './routes/attendance.ts';
import { authRoutes } from './routes/auth.ts';
import { employeeRoutes } from './routes/employees.ts';
import { educationRoutes } from './routes/education.ts';
import { contractRoutes } from './routes/contracts.ts';
import { templateRoutes } from './routes/templates.ts';
import { davomatBotRoutes } from './routes/davomatBot.ts';
import { faceAliasRoutes } from './routes/faceAliases.ts';
import { fileRoutes } from './routes/files.ts';
import { notificationRoutes } from './routes/notifications.ts';
import { MAX_UPLOAD_BYTES } from './files.ts';
import { orgRoutes } from './routes/org.ts';
import { ratingRoutes } from './routes/rating.ts';
import { recordRoutes } from './routes/records.ts';
import { reportRoutes } from './routes/reports.ts';
import { testRoutes } from './routes/tests.ts';
import { attendanceSyncRoutes } from './routes/attendanceSync.ts';
import { recruitingRoutes } from './routes/recruiting.ts';
import { clientErrorRoutes } from './routes/clientErrors.ts';
import { userRoutes } from './routes/users.ts';
import { inboxRoutes } from './routes/inbox.ts';
import { installLive } from './live.ts';
import { requiredDocRoutes } from './routes/requiredDocs.ts';
import { dailyRoutes } from './routes/daily.ts';
import { taskRoutes } from './routes/tasks.ts';

export async function buildApp(opts: { logger?: boolean; loginRateLimit?: number } = {}) {
  const app = Fastify({
    logger: opts.logger ?? true,
    // Exactly one proxy (cloudflared or Caddy) sits in front in production. `true` would
    // take the left end of X-Forwarded-For, which the client controls.
    trustProxy: config.isProduction ? (_address: string, hop: number) => hop < 1 : false,
    bodyLimit: 1_000_000,
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, parts: 6 } });
  // Global limit is generous; the login route sets a strict per-route limit.
  // Per signed-in session, not per IP: a whole office shares one public address, and every
  // open page re-reads its data when something changes (live updates).
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: '1 minute',
    keyGenerator: (req) => {
      const sid = req.cookies?.[SESSION_COOKIE];
      return sid ? `s:${sid.slice(0, 64)}` : `ip:${req.ip}`;
    },
  });

  app.decorateRequest('user', null);
  app.decorateRequest('sessionId', null);

  // CSRF defence in depth (cookies are already SameSite=Strict): state-changing
  // requests must come from an allowed origin.
  app.addHook('onRequest', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const origin = req.headers.origin;
    if (origin && !config.allowedOrigins.includes(origin)) {
      throw new HttpError(403, "Ruxsat etilmagan manba (origin).");
    }
  });

  // Plain HTTP reaching the proxy would carry passwords unencrypted to its edge.
  app.addHook('onRequest', async (req, reply) => {
    if (config.secureCookies && req.headers['x-forwarded-proto'] === 'http') {
      return reply.redirect(`${config.allowedOrigins[0]}${req.url}`, 301);
    }
  });

  app.addHook('onRequest', loadSession);
  installLive(app);

  app.setErrorHandler((err: FastifyError | HttpError | ZodError, req, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.code(400).send({
        error: first ? `${first.path.join('.') || 'body'}: ${first.message}` : "Noto'g'ri ma'lumot",
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.message, code: err.code });
    }
    const status = (err as FastifyError).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({
      error: status === 429 ? "Juda ko'p urinish. Birozdan keyin qayta urinib ko'ring." : status >= 500 ? 'Serverda xatolik yuz berdi.' : err.message,
    });
  });

  app.get('/api/health', async () => ({ ok: true }));

  await app.register(authRoutes, { loginRateLimit: opts.loginRateLimit });
  await app.register(employeeRoutes);
  await app.register(orgRoutes);
  await app.register(userRoutes);
  await app.register(recordRoutes);
  await app.register(fileRoutes);
  await app.register(attendanceRoutes);
  await app.register(notificationRoutes);
  await app.register(reportRoutes);
  await app.register(educationRoutes);
  await app.register(contractRoutes);
  await app.register(templateRoutes);
  await app.register(davomatBotRoutes);
  await app.register(faceAliasRoutes);
  await app.register(ratingRoutes);
  await app.register(testRoutes);
  await app.register(attendanceSyncRoutes);
  await app.register(recruitingRoutes);
  await app.register(clientErrorRoutes);
  await app.register(inboxRoutes);
  await app.register(requiredDocRoutes);
  await app.register(dailyRoutes);
  await app.register(taskRoutes);

  // Production: serve the built SPA from the same origin; unknown non-API GETs get index.html.
  if (config.staticDir && existsSync(path.join(config.staticDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: config.staticDir,
      wildcard: false,
      maxAge: '7d',
      immutable: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) res.header('Cache-Control', 'no-cache');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      // A missing build file (an old tab asking for a file the last deploy replaced) is a
      // real 404: answering it with index.html breaks the page instead of letting it reload.
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/assets/')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Topilmadi.' });
    });
  }

  // Basic hardening headers for every response.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'same-origin');
    if (config.secureCookies) reply.header('Strict-Transport-Security', 'max-age=31536000');
  });

  return app;
}
