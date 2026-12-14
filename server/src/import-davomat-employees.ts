/**
 * One-off import of people from the Face ID attendance system as portal employees,
 * for when the live link is not set up yet. Reads a JSON array from stdin:
 *   [{ "empNo": "U-2", "name": "Amonov Jahongir", "workStart": "08:00", "workEnd": "18:00", "firstSeen": "2026-09-28" }]
 *
 *   docker compose exec -T app node server/src/import-davomat-employees.ts < people.json
 *
 * Re-running is safe: people whose terminal id is already on an employee are skipped.
 */
import { createEmployeesFromDavomat, type DavomatPersonInput } from './davomatEmployees.ts';
import { pool, transaction } from './db.ts';
import { migrate } from './migrate.ts';
import { localNow } from './routes/attendance.ts';

async function main() {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const people = JSON.parse(Buffer.concat(chunks).toString('utf8')) as DavomatPersonInput[];
  if (!Array.isArray(people)) throw new Error('JSON massiv kutilgan');
  await migrate(() => {});
  const r = await transaction((db) => createEmployeesFromDavomat(people, { userId: null, username: 'import-davomat' }, localNow().today, db));
  console.log(`Qo'shildi: ${r.created.length}, o'tkazib yuborildi: ${r.skipped.length}`);
  for (const s of r.skipped) console.log(`  - ${s.empNo} ${s.name}: ${s.reason}`);
  const unsure = r.created.filter((c) => c.lastName === '—').length;
  if (unsure) console.log(`Familiyasi yo'q: ${unsure} ta (kartada belgilangan)`);
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await pool.end();
    process.exit(1);
  });
