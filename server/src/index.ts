import { buildApp } from './app.ts';
import { config } from './config.ts';
import { pool } from './db.ts';
import { migrate } from './migrate.ts';
import { sendPendingEmails } from './notify.ts';
import { runReminders } from './reminders.ts';
import { resetStaleGeneration, sweepTests } from './testGrading.ts';
import { closeDavomat, syncDavomat } from './davomat.ts';
import { closeDavomatNotes } from './davomatNotes.ts';
import { awardPunctuality } from './autoPoints.ts';
import { flushOutbox, tickGroup } from './telegramGroup.ts';
import { warmThumbnails } from './files.ts';
import { tickDaily } from './routes/daily.ts';

const app = await buildApp();
await migrate((msg) => app.log.info(msg));

// Reminders (birthdays, expiring documents) hourly; e-mail copies every 5 minutes.
const safely = (name: string, fn: () => Promise<unknown>) => () =>
  fn().catch((err) => app.log.error({ err }, `${name} failed`));
const remind = safely('reminders', async () => {
  const n = await runReminders();
  if (n) app.log.info(`Eslatmalar yaratildi: ${n}`);
});
const mail = safely('email', () => sendPendingEmails((m) => app.log.warn(m)));
void remind();
await resetStaleGeneration();
const sweep = safely('tests', sweepTests);
void sweep();
const timers = [setInterval(remind, 60 * 60_000), setInterval(mail, 5 * 60_000), setInterval(sweep, 60_000)];
// +1 rating point per working day on time; re-checks the last week every hour.
const punctuality = safely('punctuality points', async () => {
  const r = await awardPunctuality();
  if (r.awarded || r.revoked) app.log.info(`Vaqtida kelish ballari: +${r.awarded}, bekor ${r.revoked}`);
});
void punctuality();
// Card thumbnails of documents uploaded before thumbnails existed (once, in the background).
void safely('thumbnails', async () => {
  const n = await warmThumbnails();
  if (n) app.log.info(`Hujjat kichik rasmlari tayyor: ${n}`);
})();
timers.push(setInterval(punctuality, 60 * 60_000));
// Company Telegram group: reports at 09:00 and 19:00, queued posts sent every 20 seconds.
const group = safely('telegram group', tickGroup);
const outbox = safely('telegram outbox', flushOutbox);
void group();
timers.push(setInterval(group, 60_000), setInterval(outbox, 20_000));
// Daily task sheets go to HR at 16:00 on working days.
const daily = safely('daily sheets', tickDaily);
void daily();
timers.push(setInterval(daily, 60_000));
// Live check-ins from the Face ID attendance system (only when DAVOMAT_DATABASE_URL is set).
if (config.davomatDatabaseUrl) {
  const davomat = safely('davomat sync', syncDavomat);
  void davomat();
  timers.push(setInterval(davomat, config.davomatSyncSeconds * 1000));
}

const shutdown = async () => {
  timers.forEach(clearInterval);
  await app.close();
  await closeDavomat();
  await closeDavomatNotes();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.port, host: config.host });
