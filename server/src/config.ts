import { existsSync } from 'node:fs';
import path from 'node:path';

const envPath = path.resolve(process.cwd(), '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Muhit o'zgaruvchisi topilmadi: ${name}`);
  return v;
}

const isProduction = process.env.NODE_ENV === 'production';

export const config = {
  isProduction,
  databaseUrl: required('DATABASE_URL'),
  port: Number(process.env.PORT || 3001),
  host: process.env.HOST || '127.0.0.1',
  /** Session lifetime in hours (sliding: renewed while the user is active). */
  sessionHours: Number(process.env.SESSION_HOURS || 12),
  /** A session not used for this long is closed (the browser also signs out after it). */
  sessionIdleMinutes: Math.max(5, Number(process.env.SESSION_IDLE_MINUTES || 30)),
  /** Failed+successful login attempts allowed per IP+username per 5 minutes. */
  loginRateLimit: Number(process.env.LOGIN_RATE_LIMIT || 10),
  /** Allowed browser origins for state-changing requests (comma separated). */
  allowedOrigins: (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  /** Directory for uploaded files (keep it outside the web root and include it in backups). */
  uploadDir: path.resolve(process.env.UPLOAD_DIR || 'storage/uploads'),
  /** Optional SMTP for e-mail copies of notifications (disabled when SMTP_HOST is empty). */
  smtp: process.env.SMTP_HOST
    ? {
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        user: process.env.SMTP_USER || '',
        pass: process.env.SMTP_PASS || '',
        from: process.env.SMTP_FROM || process.env.SMTP_USER || 'hr@localhost',
      }
    : null,
  /** Gemini for AI tests. Without a key the tests still run, and open answers wait for HR. */
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    baseUrl: process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
    /** Tried in order when a model is unavailable. */
    models: (process.env.GEMINI_MODELS || 'gemini-flash-latest,gemini-flash-lite-latest')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  },
  /**
   * Face ID attendance system database (read-only login). Empty: no live sync,
   * check-ins come only from Excel uploads and HR entries.
   */
  davomatDatabaseUrl: process.env.DAVOMAT_DATABASE_URL || '',
  /** Shared with the Face ID system's Telegram bot (its "Davomatni boshqarish" button). Empty: off. */
  davomatBotToken: process.env.DAVOMAT_BOT_TOKEN || '',
  /** Seconds between syncs. */
  davomatSyncSeconds: Math.max(15, Number(process.env.DAVOMAT_SYNC_SECONDS || 60)),
  /** Company Telegram group (forum) that gets attendance, rating and recruiting posts. */
  telegramGroup: {
    token: process.env.TELEGRAM_GROUP_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_GROUP_CHAT_ID || '',
    topics: {
      davomat: Number(process.env.TELEGRAM_TOPIC_DAVOMAT || 0) || null,
      reyting: Number(process.env.TELEGRAM_TOPIC_REYTING || 0) || null,
      nomzodlar: Number(process.env.TELEGRAM_TOPIC_NOMZODLAR || 0) || null,
    },
    /** Late and absent people by name in the attendance summary (false: numbers only). */
    attendanceNames: process.env.TELEGRAM_ATTENDANCE_NAMES !== 'false',
  },
  /**
   * Telegram HR bot (/opt/21asr_hr_bot). dir: its folder mounted into the app (data/candidates.db
   * and the files next to it); token: the same bot token, used only to send messages.
   */
  hrbot: {
    dir: process.env.HRBOT_DIR || '',
    token: process.env.HRBOT_TOKEN || '',
    company: process.env.HRBOT_COMPANY || '21-ASR Xizmatlar Markazi',
    telegramApi: process.env.TELEGRAM_API_BASE || 'https://api.telegram.org',
  },
  /**
   * Built frontend (vite build output) served by the API in production, so one
   * process serves both. Set SERVE_STATIC=false when nginx/Caddy serves dist/.
   */
  staticDir: process.env.SERVE_STATIC === 'false' ? null : path.resolve(process.env.STATIC_DIR || 'dist'),
  /** Serve cookies with the Secure flag (must be true behind HTTPS in production). */
  secureCookies: process.env.SECURE_COOKIES ? process.env.SECURE_COOKIES === 'true' : isProduction,
};
