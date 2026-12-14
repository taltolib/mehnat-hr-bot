/**
 * Posts to the company Telegram group (a forum with topics Davomat, Reyting, Nomzodlar)
 * through its own bot, which only sends. Posts are queued in telegram_outbox, inside the
 * same transaction as what they report when there is one, and a loop sends them.
 *
 *   Every day at 09:00 and 19:00 a report goes to each topic:
 *   Davomat   — who came, who is late, who is absent (at that hour)
 *   Reyting   — the month's TOP-10
 *   Nomzodlar — applications since the last report; interviews (morning: today, evening: tomorrow)
 *   At once: a new rank. On the 1st, with the morning report: last month's nominations.
 */
import type { SessionUser } from './auth.ts';
import { config } from './config.ts';
import { query, queryOne, type Db } from './db.ts';
import { escapeHtml as esc, hrbotConfigured, readBot, type Row } from './hrbot.ts';
import { classify, dayRows, loadSettings, localNow } from './routes/attendance.ts';
import { computeLeaderboard } from './routes/rating.ts';

export type Topic = 'davomat' | 'reyting' | 'nomzodlar';

export const groupConfigured = () => Boolean(config.telegramGroup.token && config.telegramGroup.chatId);

const MAX = 4000; // Telegram allows 4096 characters

/** Queues a post once; the same key never posts twice. */
export async function enqueue(key: string, topic: Topic, body: string, db?: Db): Promise<void> {
  if (!groupConfigured()) return;
  const text = body.length > MAX ? `${body.slice(0, MAX - 20)}\n…(qisqartirildi)` : body;
  await query('INSERT INTO telegram_outbox (dedupe_key, topic, body) VALUES ($1, $2, $3) ON CONFLICT (dedupe_key) DO NOTHING', [key, topic, text], db);
}

/** Sends what is queued. A failed post is retried a few times, then left with its error. */
export async function flushOutbox(): Promise<number> {
  if (!groupConfigured()) return 0;
  const pending = await query<{ id: number; topic: Topic; body: string }>(
    'SELECT id, topic, body FROM telegram_outbox WHERE sent_at IS NULL AND attempts < 5 ORDER BY id LIMIT 20'
  );
  let sent = 0;
  for (const p of pending) {
    const thread = config.telegramGroup.topics[p.topic];
    let error: string | null = null;
    try {
      const res = await fetch(`${config.hrbot.telegramApi}/bot${config.telegramGroup.token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: config.telegramGroup.chatId,
          ...(thread ? { message_thread_id: thread } : {}),
          text: p.body,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!res.ok || !j.ok) error = `HTTP ${res.status}: ${String(j.description ?? '').slice(0, 200)}`;
    } catch {
      error = "Telegram bilan aloqa bo'lmadi"; // never echo: the URL holds the token
    }
    if (error) {
      await query('UPDATE telegram_outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1', [p.id, error]);
      if (error.startsWith('HTTP 429')) break; // flood limit: wait for the next round
    } else {
      await query('UPDATE telegram_outbox SET attempts = attempts + 1, sent_at = now(), last_error = NULL WHERE id = $1', [p.id]);
      sent++;
    }
  }
  return sent;
}

// ---- Texts ----------------------------------------------------------------------------------

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const DAYS = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];
const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}, ${DAYS[d.getUTCDay()]}`;
};
const monthLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const isoWeekday = (iso: string) => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = Monday

/** A name list that stays readable: the first few, then "and N more". */
function names(list: string[], limit = 25): string {
  const shown = list.slice(0, limit).map((n) => `• ${n}`);
  if (list.length > limit) shown.push(`… va yana ${list.length - limit} kishi`);
  return shown.join('\n');
}

const SYSTEM: SessionUser = { id: 0, username: 'system', role: 'hr_admin', employeeId: null, departmentId: null, mustChangePassword: false };

export async function attendancePost(date: string, minutes: number): Promise<string> {
  const settings = await loadSettings();
  const rows = await dayRows(SYSTEM, date, date);
  const items = rows.map((r) => ({ name: r.full_name, ...classify(r, settings, date, minutes) }));
  const of = (s: string) => items.filter((i) => i.status === s);
  const late = of('late').sort((a, b) => b.lateMinutes - a.lateMinutes);
  const absent = of('absent');
  const lines = [
    `🕘 <b>Davomat — ${dayLabel(date)}</b> (${hhmm(minutes)} holati)`,
    '',
    `✅ Keldi: <b>${of('present').length}</b>   ⏰ Kechikdi: <b>${late.length}</b>   ❌ Kelmadi: <b>${absent.length}</b>`,
    `🏖 Ta'tilda: ${of('leave').length}   📝 Sababli: ${of('excused').length}   ⏳ Ish vaqti hali boshlanmagan: ${of('not_yet').length}`,
  ];
  if (!settings.workDays.includes(isoWeekday(date))) lines.push('', 'ℹ️ Bugun dam olish kuni.');
  if (config.telegramGroup.attendanceNames) {
    if (late.length) lines.push('', '<b>Kechikkanlar:</b>', names(late.map((i) => `${esc(i.name)} — ${i.lateMinutes} daq.`)));
    if (absent.length) lines.push('', `<b>${minutes >= 12 * 60 ? 'Kelmaganlar' : 'Hali kelmaganlar'}:</b>`, names(absent.map((i) => esc(i.name))));
  }
  return lines.join('\n');
}

export async function weeklyRatingPost(period: string): Promise<string | null> {
  const lb = await computeLeaderboard(period);
  const top = lb.rows.filter((r) => r.monthPoints > 0).slice(0, 10);
  if (!top.length) return null;
  const medal = ['🥇', '🥈', '🥉'];
  return [
    `🏆 <b>Reyting: ${monthLabel(period)} TOP-${top.length}</b>`,
    '',
    ...top.map((r, i) => `${medal[i] ?? `${i + 1}.`} ${esc(r.fullName)} — <b>${r.monthPoints}</b> ball · ${esc(r.rank.title)}`),
  ].join('\n');
}

export async function nominationsPost(period: string): Promise<string | null> {
  const lb = await computeLeaderboard(period);
  const lines = lb.nominations
    .filter((n) => n.winners.length)
    .map((n) => {
      const w = n.winners.slice(0, 3).map((x) => esc(x.fullName)).join(', ');
      return `${n.icon} <b>${esc(n.title)}</b> — ${w}${n.winners.length > 3 ? ` va yana ${n.winners.length - 3} kishi` : ''}`;
    });
  if (!lines.length) return null;
  return [`🎖 <b>${monthLabel(period)} nominatsiyalari g'oliblari</b>`, '', ...lines, '', 'Tabriklaymiz! 👏'].join('\n');
}

export function rankPost(name: string, rank: { title: string; badge: string }): string {
  return `🎉 <b>Tabriklaymiz!</b> ${esc(name)} <b>${esc(rank.title)}</b> unvonini qo'lga kiritdi! ${rank.badge}`;
}

function candidatesPost(fresh: Row[], waiting: number, day: string, interviews: Row[], when: 'today' | 'tomorrow'): string {
  const lines = [`🧑‍💼 <b>Nomzodlar</b>`, ''];
  if (fresh.length) {
    lines.push(`🆕 Oxirgi hisobotdan beri yangi arizalar: <b>${fresh.length}</b>`);
    lines.push(
      names(
        fresh.map((c) => {
          const score = c.ai_score === null || c.ai_score === undefined ? '—' : `${c.ai_score}/100`;
          return `${esc(String(c.full_name ?? '—'))} — ${esc(String(c.desired_position ?? '—'))}, AI: ${score}`;
        }),
        20
      )
    );
  } else lines.push("🆕 Oxirgi hisobotdan beri yangi ariza yo'q.");
  lines.push('', `📥 Ko'rib chiqilmagan (yangi) arizalar jami: <b>${waiting}</b>`, '');
  const title = when === 'today' ? 'Bugungi suhbatlar' : 'Ertangi suhbatlar';
  if (interviews.length) {
    lines.push(`🗓 <b>${title} — ${dayLabel(day)}</b>`);
    lines.push(
      ...interviews.map((i) => {
        const time = i.interview_time ? String(i.interview_time) : 'vaqti belgilanmagan';
        return `• ${esc(time)} — ${esc(String(i.full_name ?? '—'))} (${esc(String(i.direction_name ?? '—'))})`;
      })
    );
  } else lines.push(`🗓 ${title}: yo'q.`);
  return lines.join('\n');
}

// ---- Schedule ---------------------------------------------------------------------------------

async function getState(key: string): Promise<string | null> {
  return (await queryOne<{ value: string }>('SELECT value FROM telegram_state WHERE key = $1', [key]))?.value ?? null;
}
async function setState(key: string, value: string) {
  await query('INSERT INTO telegram_state (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, value]);
}

const shiftDay = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Applications since the last report, waiting ones, and interviews of a day, from the HR bot. */
async function candidatesReport(day: string, when: 'today' | 'tomorrow'): Promise<string | null> {
  if (!hrbotConfigured()) return null;
  const last = Number((await getState('candidates:last_id')) ?? -1);
  const { fresh, waiting, interviews, max } = readBot((db) => {
    const max = Number((db.prepare('SELECT COALESCE(max(id), 0) AS m FROM candidates').get() as Row).m);
    return {
      max,
      // The very first report starts from the last 24 hours instead of the whole history.
      fresh: (last < 0
        ? db.prepare("SELECT * FROM candidates WHERE created_at >= ? ORDER BY id").all(`${shiftDay(day, -1)}T00:00:00`)
        : db.prepare('SELECT * FROM candidates WHERE id > ? ORDER BY id').all(last)) as Row[],
      waiting: Number((db.prepare("SELECT count(*) AS n FROM candidates WHERE status = 'new'").get() as Row).n),
      interviews: db
        .prepare(
          `SELECT i.*, c.full_name FROM interviews i LEFT JOIN candidates c ON c.id = i.candidate_id
            WHERE i.interview_date = ? ORDER BY COALESCE(i.interview_time, '99:99'), i.id`
        )
        .all(when === 'today' ? day : shiftDay(day, 1)) as Row[],
    };
  });
  await setState('candidates:last_id', String(max));
  return candidatesPost(fresh, waiting, when === 'today' ? day : shiftDay(day, 1), interviews, when);
}

/** One report to every topic. slot names it, so the same report is never posted twice. */
export async function postReports(slot: string, now = localNow()): Promise<void> {
  const { today, minutes } = now;
  await enqueue(`attendance:${today}:${slot}`, 'davomat', await attendancePost(today, minutes));
  const rating = await weeklyRatingPost(today.slice(0, 7));
  await enqueue(`rating:${today}:${slot}`, 'reyting', rating ?? `🏆 <b>Reyting: ${monthLabel(today.slice(0, 7))}</b>\n\nBu oy hali ball yozilmagan.`);
  const cand = await candidatesReport(today, minutes < 15 * 60 ? 'today' : 'tomorrow').catch((err) => {
    console.error('telegram candidates report', err);
    return null;
  });
  if (cand) await enqueue(`candidates:${today}:${slot}`, 'nomzodlar', cand);
}

const SLOTS = [
  { key: '0900', at: 9 * 60 },
  { key: '1900', at: 19 * 60 },
];

/** Checks what is due now. A slot missed while the app was down is caught up within 3 hours. */
export async function tickGroup(now = localNow()): Promise<void> {
  if (!groupConfigured()) return;
  const { today, minutes } = now;
  for (const slot of SLOTS) {
    if (minutes < slot.at || minutes >= slot.at + 180) continue;
    const done = `slot:${today}:${slot.key}`;
    if (await getState(done)) continue;
    await postReports(slot.key, now);
    if (slot.key === '0900' && today.endsWith('-01')) {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - 1);
      const prev = d.toISOString().slice(0, 7);
      const post = await nominationsPost(prev);
      if (post) await enqueue(`nominations:${prev}`, 'reyting', post);
    }
    await setState(done, new Date().toISOString());
  }
}
