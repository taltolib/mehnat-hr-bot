/**
 * Parses check-in exports from Hikvision terminal software (iVMS-4200 /
 * HikCentral "Original records" / access-control events) in .xlsx or .csv.
 * Column names differ between versions and languages, so columns are found
 * by keywords. Each row yields: person id (optional), name, event time.
 */
import ExcelJS from 'exceljs';
import { HttpError } from './errors.ts';

export interface ParsedEvent {
  personId: string | null;
  name: string;
  /** Local wall-clock time 'YYYY-MM-DD HH:MM:SS'. */
  eventAt: string;
}

export interface ParseResult {
  events: ParsedEvent[];
  skipped: number;
}

type Cell = string | Date | number | null;

// ---- Name normalisation ------------------------------------------------------

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh',
  щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: "o'", қ: 'q', ғ: "g'", ҳ: 'h',
};

/** Lower-cased Latin tokens: handles Cyrillic, apostrophe variants and punctuation. */
export function nameTokens(name: string): string[] {
  const latin = name
    .toLowerCase()
    .split('')
    .map((ch) => CYR[ch] ?? ch)
    .join('')
    .replace(/[ʻʼ‘’`´]/g, "'")
    .replace(/[^a-z0-9' -]+/g, ' ');
  return latin
    .split(/[\s-]+/)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

/** Order-independent key, e.g. "Azizbek KARIMOV" and "Karimov Azizbek" → "azizbek karimov". */
export function nameKey(name: string): string {
  return [...nameTokens(name)].sort().join(' ');
}

// ---- Reading files -------------------------------------------------------------

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v === 'number') return v;
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
  }
  return String(v);
}

async function readXlsx(buf: Buffer): Promise<Cell[][]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new HttpError(400, "Excel faylni o'qib bo'lmadi. Faylni .xlsx yoki .csv formatida saqlab qayta yuklang.");
  }
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows: Cell[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const out: Cell[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      out[col - 1] = cellValue(cell.value);
    });
    rows.push(out);
  });
  return rows;
}

function readCsv(buf: Buffer): Cell[][] {
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [';', '\t', ','].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: Cell[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

// ---- Column detection ----------------------------------------------------------

const norm = (s: Cell) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

const NAME_KEYS = ['name', 'person name', 'full name', 'employee name', 'ism', 'f.i.sh', 'fish', 'имя', 'фио', 'сотрудник', 'ф.и.о'];
const ID_KEYS = ['person id', 'employee id', 'employee no', 'employee no.', 'person no', 'id', 'user id', 'card no', 'табельный', 'идентификатор', 'id сотрудника', 'raqam'];
const DATETIME_KEYS = ['time', 'event time', 'authentication time', 'date and time', 'datetime', 'access time', 'check time', 'время', 'дата и время', 'vaqt', 'sana va vaqt'];
const DATE_KEYS = ['date', 'дата', 'sana'];
const TIME_ONLY_KEYS = ['time', 'время', 'vaqt'];

function findCol(header: string[], keys: string[], exclude: number[] = []): number {
  for (const k of keys) {
    const i = header.findIndex((h, idx) => !exclude.includes(idx) && h === k);
    if (i >= 0) return i;
  }
  for (const k of keys) {
    if (k.length < 4) continue; // avoid fuzzy-matching short keys like "id"
    const i = header.findIndex((h, idx) => !exclude.includes(idx) && h.includes(k));
    if (i >= 0) return i;
  }
  return -1;
}

// ---- Date/time parsing ---------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0');

function fromParts(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): string | null {
  if (!(y > 1990 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h < 24 && mi < 60 && s < 60)) return null;
  return `${y}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}:${pad(s)}`;
}

/** Excel dates come as UTC-based Dates that hold the sheet's wall-clock value. */
function fromDate(d: Date): string | null {
  return fromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
}

function fromExcelSerial(n: number): string | null {
  return fromDate(new Date(Math.round((n - 25569) * 86_400_000)));
}

export function parseDateTime(v: Cell): string | null {
  if (v === null) return null;
  if (v instanceof Date) return fromDate(v);
  if (typeof v === 'number') return fromExcelSerial(v);
  const s = v.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return fromParts(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return fromParts(+m[3], +m[2], +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return null;
}

function parseTime(v: Cell): [number, number, number] | null {
  if (v === null) return null;
  if (v instanceof Date) return [v.getUTCHours(), v.getUTCMinutes(), v.getUTCSeconds()];
  if (typeof v === 'number') {
    const secs = Math.round((v % 1) * 86400);
    return [Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), secs % 60];
  }
  const m = v.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return m ? [+m[1], +m[2], +(m[3] ?? 0)] : null;
}

// ---- Main ------------------------------------------------------------------------

export async function parseAttendanceFile(buf: Buffer, filename: string): Promise<ParseResult> {
  const lower = filename.toLowerCase();
  let rows: Cell[][];
  if (lower.endsWith('.xlsx')) rows = await readXlsx(buf);
  else if (lower.endsWith('.csv') || lower.endsWith('.txt')) rows = readCsv(buf);
  else if (lower.endsWith('.xls')) {
    throw new HttpError(400, "Eski .xls format qo'llab-quvvatlanmaydi. Faylni Excel'da ochib .xlsx yoki .csv qilib saqlang.");
  } else throw new HttpError(400, 'Faqat .xlsx yoki .csv fayl yuklash mumkin.');

  // Header = first row (within the first 15) that has a name column and a time/date column.
  let headerIdx = -1;
  let cols = { name: -1, id: -1, dt: -1, date: -1, time: -1 };
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const header = rows[i].map(norm);
    const name = findCol(header, NAME_KEYS);
    if (name < 0) continue;
    const id = findCol(header, ID_KEYS, [name]);
    const date = findCol(header, DATE_KEYS, [name, id]);
    const timeOnly = date >= 0 ? findCol(header, TIME_ONLY_KEYS, [name, id, date]) : -1;
    const dt = date >= 0 && timeOnly >= 0 ? -1 : findCol(header, DATETIME_KEYS, [name, id]);
    if (dt >= 0 || date >= 0) {
      headerIdx = i;
      cols = { name, id, dt: dt >= 0 ? dt : date >= 0 && timeOnly < 0 ? date : -1, date, time: timeOnly };
      break;
    }
  }
  if (headerIdx < 0) {
    throw new HttpError(
      400,
      "Faylda ism va vaqt ustunlari topilmadi. Hisobotda kamida \"Name/Ism\" va \"Time/Vaqt\" (yoki \"Date\" + \"Time\") ustunlari bo'lishi kerak."
    );
  }

  const events: ParsedEvent[] = [];
  let skipped = 0;
  for (const row of rows.slice(headerIdx + 1)) {
    const rawName = row[cols.name];
    const name = typeof rawName === 'string' ? rawName.trim() : rawName == null ? '' : String(rawName);
    let eventAt: string | null = null;
    if (cols.dt >= 0) eventAt = parseDateTime(row[cols.dt] ?? null);
    else if (cols.date >= 0 && cols.time >= 0) {
      const d = parseDateTime(row[cols.date] ?? null);
      const t = parseTime(row[cols.time] ?? null);
      if (d && t) eventAt = `${d.slice(0, 10)} ${pad(t[0])}:${pad(t[1])}:${pad(t[2])}`;
    }
    if (!name || !eventAt || nameTokens(name).length === 0) {
      skipped++;
      continue;
    }
    const idRaw = cols.id >= 0 ? row[cols.id] : null;
    const personId = idRaw === null || idRaw === undefined || String(idRaw).trim() === '' ? null : String(idRaw).trim().slice(0, 64);
    events.push({ personId, name: name.slice(0, 120), eventAt });
  }
  return { events, skipped };
}
