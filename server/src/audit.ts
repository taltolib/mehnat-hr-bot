import type { FastifyRequest } from 'fastify';
import { query, type Db } from './db.ts';

export async function audit(
  req: FastifyRequest,
  action: string,
  entity: string,
  entityId: string | number | null,
  details?: Record<string, unknown>,
  db?: Db
): Promise<void> {
  await query(
    `INSERT INTO audit_log (user_id, username, action, entity, entity_id, details, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      req.user?.id ?? null,
      req.user?.username ?? null,
      action,
      entity,
      entityId === null ? null : String(entityId),
      details ? JSON.stringify(details) : null,
      req.ip,
    ],
    db
  );
}

/** Returns only the keys whose values differ, as { key: { from, to } }. */
export function diff(
  before: Record<string, unknown>,
  after: Record<string, unknown>
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(after)) {
    if (after[key] === undefined) continue;
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) {
      out[key] = { from: before[key] ?? null, to: after[key] ?? null };
    }
  }
  return out;
}
