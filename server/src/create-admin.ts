/**
 * Creates the first HR admin account (or resets its password).
 *
 *   npm run create-admin -- <username>
 *
 * The password is read from the ADMIN_PASSWORD environment variable or typed
 * interactively. The admin must change it at first login.
 */
import { createInterface } from 'node:readline/promises';
import { assertPasswordPolicy, hashPassword, USERNAME_RE } from './auth.ts';
import { pool, queryOne } from './db.ts';
import { migrate } from './migrate.ts';

async function main() {
  const username = (process.argv[2] || 'admin').trim().toLowerCase();
  if (!USERNAME_RE.test(username)) throw new Error('Login 3–32 ta belgi: a-z, 0-9, . _ -');

  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = await rl.question(`"${username}" uchun parol: `);
    rl.close();
  }
  assertPasswordPolicy(password);

  await migrate();
  const hash = await hashPassword(password);
  const row = await queryOne<{ id: number; inserted: boolean }>(
    `INSERT INTO users (username, password_hash, role, must_change_password)
     VALUES ($1, $2, 'hr_admin', true)
     ON CONFLICT (username) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, role = 'hr_admin', is_blocked = false,
           must_change_password = true, updated_at = now()
     RETURNING id, (xmax = 0) AS inserted`,
    [username, hash]
  );
  await pool.query('DELETE FROM sessions WHERE user_id = $1', [row!.id]);
  console.log(
    row!.inserted
      ? `HR admin yaratildi: ${username}`
      : `"${username}" akkaunti HR admin qilib, paroli yangilandi.`
  );
  console.log("Birinchi kirishda parolni o'zgartirish so'raladi.");
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
