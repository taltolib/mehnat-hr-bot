import pg from 'pg';
import { config } from './config.ts';

// Return DATE columns as 'YYYY-MM-DD' strings instead of JS Dates (avoids timezone shifts).
pg.types.setTypeParser(1082, (v) => v);
// bigint (bigserial ids, count(*)) as numbers — safe for our ranges.
pg.types.setTypeParser(20, (v) => Number(v));

// Run every session in the app's time zone so current_date / ::date match local "today"
// (PostgreSQL containers default to UTC). Uses TZ when set, otherwise the OS zone.
const timeZone = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tashkent';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10, options: `-c timezone=${timeZone}` });

export type Db = Pick<pg.PoolClient, 'query'>;

export async function query<T extends pg.QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
  db: Db = pool
): Promise<T[]> {
  const res = await db.query<T>(text, params);
  return res.rows;
}

export async function queryOne<T extends pg.QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
  db: Db = pool
): Promise<T | null> {
  const rows = await query<T>(text, params, db);
  return rows[0] ?? null;
}

export async function transaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
