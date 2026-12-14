/**
 * Access to the Telegram HR bot (/opt/21asr_hr_bot), which keeps running on its own.
 * Its SQLite database is the single source of truth for candidates, interviews,
 * directions and locations, so the bot's Telegram panel and the portal always agree.
 * Writes mirror the bot's own statements (app/database.py) and are kept short:
 * the bot opens the file for every operation too.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { config } from './config.ts';
import { HttpError } from './errors.ts';

export type Row = Record<string, SQLOutputValue>;

export function hrbotConfigured(): boolean {
  return Boolean(config.hrbot.dir);
}

function dbPath() {
  return path.join(config.hrbot.dir, 'data', 'candidates.db');
}

function open(write: boolean): DatabaseSync {
  if (!hrbotConfigured()) throw new HttpError(503, 'HR bot portalga ulanmagan.');
  if (!existsSync(dbPath())) throw new HttpError(503, 'HR bot bazasi topilmadi.');
  const db = new DatabaseSync(dbPath(), { readOnly: !write });
  // The bot may hold the file for a moment; wait instead of failing.
  db.exec('PRAGMA busy_timeout = 3000');
  return db;
}

/** Reads: many statements on one short-lived connection. */
export function readBot<T>(fn: (db: DatabaseSync) => T): T {
  const db = open(false);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** Writes: one IMMEDIATE transaction, so the bot never sees half of a change. */
export function writeBot<T>(fn: (db: DatabaseSync) => T): T {
  const db = open(true);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn(db);
      db.exec('COMMIT');
      return r;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } finally {
    db.close();
  }
}

/** The bot's timestamp format: datetime.now().isoformat(timespec="seconds"), local time. */
export function botNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * A file the bot stored (paths like "data/photos/123.jpg", relative to its folder).
 * Anything that would leave its data folder is refused.
 */
export function botFile(rel: unknown): string | null {
  if (typeof rel !== 'string' || !rel || !hrbotConfigured()) return null;
  const root = path.resolve(config.hrbot.dir, 'data') + path.sep;
  const full = path.resolve(config.hrbot.dir, rel);
  if (!full.startsWith(root)) return null;
  return existsSync(full) ? full : null;
}

// ---- Telegram (sending only; the bot itself keeps receiving updates) -----------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export { esc as escapeHtml };

export interface SendResult {
  sent: boolean;
  reason: string | null;
}

async function telegram(method: string, payload: Record<string, unknown>): Promise<SendResult> {
  if (!config.hrbot.token) return { sent: false, reason: 'Telegram bot tokeni sozlanmagan' };
  let res: Response;
  try {
    res = await fetch(`${config.hrbot.telegramApi}/bot${config.hrbot.token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Never echo the error: it could contain the URL, and the URL holds the token.
    return { sent: false, reason: "Telegram bilan aloqa bo'lmadi" };
  }
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (res.ok && body.ok) return { sent: true, reason: null };
  const d = String(body.description ?? '').toLowerCase();
  // Same wording as the bot (_unreachable_reason_text).
  if (res.status === 403 && d.includes('deactivated')) return { sent: false, reason: "bu nomzodning Telegram hisobi o'chirilgan/faol emas" };
  if (res.status === 403) return { sent: false, reason: "nomzod botni bloklagan bo'lishi mumkin" };
  if (d.includes('chat not found')) return { sent: false, reason: 'nomzod bot bilan suhbatni topib bo\'lmadi' };
  return { sent: false, reason: 'Telegram xabarni qabul qilmadi' };
}

export const sendText = (chatId: number, html: string) =>
  telegram('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });

export const sendLocation = (chatId: number, latitude: number, longitude: number) =>
  telegram('sendLocation', { chat_id: chatId, latitude, longitude });

// ---- Texts, word for word as the bot sends them (app/handlers_admin.py) --------------

export function templates(fullName: string) {
  const name = esc(fullName);
  const company = esc(config.hrbot.company);
  return {
    invite:
      `Assalomu alaykum, ${name}!\n\n` +
      `Sizni ${company} jamoasi suhbatga taklif qilmoqchi. Suhbat sanasi va vaqtini ` +
      `aniqlashtirish uchun tez orada siz bilan telefon orqali bog'lanamiz.\n\n` +
      `Murojaatingiz uchun rahmat!`,
    accepted:
      `🎉 <b>Tabriklaymiz, ${name}!</b>\n\n` +
      `Siz ${company} jamoasiga <b>ishga qabul qilindingiz</b>. ` +
      `Keyingi qadamlar (hujjatlar, ish boshlash sanasi va h.k.) bo'yicha tez orada ` +
      `siz bilan bog'lanamiz.\n\nOmad tilaymiz! 🤝`,
    rejected:
      `Hurmatli ${name},\n\n` +
      `${company}ga qiziqish bildirganingiz uchun rahmat. Afsuski, bu safar sizning ` +
      `nomzodingiz tanlanmadi. Bu sizning qobiliyatingizga baho emas — shunchaki ` +
      `hozirgi o'rin uchun boshqa nomzod ko'proq mos keldi.\n\n` +
      `Kelgusidagi imkoniyatlarda yana ko'rishishni umid qilamiz. Sizga omad tilaymiz!`,
  };
}

export function locationInvite(fullName: string, loc: Row): string {
  const lines = [
    `Assalomu alaykum, ${esc(fullName)}!`,
    `Sizni ${esc(config.hrbot.company)} jamoasi <b>suhbatga taklif qiladi</b>. Quyidagi ma'lumotlar bilan tashrif buyuring:`,
    '',
  ];
  if (loc.title) lines.push(`🏢 Joy: ${esc(String(loc.title))}`);
  if (loc.address) lines.push(`📍 Manzil: ${esc(String(loc.address))}`);
  if (loc.phone) lines.push(`📞 Aloqa raqami: ${esc(String(loc.phone))}`);
  if (loc.interviewer) lines.push(`🧑‍💼 Kim bilan suhbat: ${esc(String(loc.interviewer))}`);
  lines.push(
    '',
    "Suhbat sanasi va vaqtini aniqlashtirish uchun tez orada siz bilan telefon orqali bog'lanamiz. Savollaringiz bo'lsa, shu yerga yozing."
  );
  return lines.join('\n');
}

export const inviteWrap = (text: string) => `📅 <b>Suhbatga taklif</b>\n\n${text}`;
export const messageWrap = (text: string) => `💬 <b>HR bo'limidan xabar:</b>\n\n${esc(text)}`;
