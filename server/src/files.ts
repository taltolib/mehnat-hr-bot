/**
 * Storage for uploaded scans. Files live on the server's disk under a random
 * name; the original name is kept only in the database. Content type is
 * determined from the file's bytes, never from the client.
 */
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MultipartFile } from '@fastify/multipart';
import type { FastifyReply } from 'fastify';
import { config } from './config.ts';
import { query, queryOne, transaction, type Db } from './db.ts';
import { HttpError } from './errors.ts';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const DOC = 'application/msword';
export const XLS = 'application/vnd.ms-excel';

export const MP4 = 'video/mp4';
export const MOV = 'video/quicktime';
export const WEBM = 'video/webm';
export const HEIC = 'image/heic';
export const WEBP = 'image/webp';

export type AllowedMime =
  | 'application/pdf' | 'image/jpeg' | 'image/png'
  | typeof DOCX | typeof XLSX | typeof DOC | typeof XLS
  | typeof MP4 | typeof MOV | typeof WEBM | typeof HEIC | typeof WEBP;

const EXT: Record<AllowedMime, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  [DOCX]: '.docx',
  [XLSX]: '.xlsx',
  [DOC]: '.doc',
  [XLS]: '.xls',
  [MP4]: '.mp4',
  [MOV]: '.mov',
  [WEBM]: '.webm',
  [HEIC]: '.heic',
  [WEBP]: '.webp',
};

/** Word and Excel besides scans (templates only). */
export const OFFICE_TYPES: AllowedMime[] = ['application/pdf', 'image/jpeg', 'image/png', DOCX, XLSX, DOC, XLS];

/** Evidence for tasks: photos and videos from a phone, scans and office files. */
export const EVIDENCE_TYPES: AllowedMime[] = [...OFFICE_TYPES, MP4, MOV, WEBM, HEIC, WEBP];
export const EVIDENCE_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Identifies the file by its bytes. Word/Excel: an OOXML zip with its own part folder
 * (word/, xl/), or a legacy OLE file named .doc/.xls.
 */
export function detectMime(buf: Buffer, filename = ''): AllowedMime | null {
  const ext = path.extname(filename).toLowerCase();
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x504b0304) {
    const s = buf.toString('latin1');
    if (ext === '.docx' && s.includes('word/')) return DOCX;
    if (ext === '.xlsx' && s.includes('xl/')) return XLSX;
    return null;
  }
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    return ext === '.doc' ? DOC : ext === '.xls' ? XLS : null;
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  // ISO media (MP4, MOV, HEIC): a box of type 'ftyp' first, then the brand.
  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('latin1');
    if (['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return HEIC;
    if (brand === 'qt  ') return MOV;
    return MP4;
  }
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return WEBM;
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return WEBP;
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  return null;
}

function storagePath(key: string): string {
  // Keys are generated here (hex), so this cannot escape the upload directory.
  return path.join(config.uploadDir, key.slice(0, 2), key);
}

function cleanName(name: string, mime: AllowedMime): string {
  const base = path
    .basename(name || 'fayl')
    .replace(/[\u0000-\u001f\u007f"\\/]/g, '_')
    .trim()
    .slice(0, 200);
  const withExt = base || 'fayl';
  return path.extname(withExt) ? withExt : withExt + EXT[mime];
}

export interface StoredFile {
  id: number;
  storageKey: string;
}

const ALL_TYPES: AllowedMime[] = ['application/pdf', 'image/jpeg', 'image/png'];

/**
 * Reads one uploaded part, validates it, writes it to disk and records it in `files`.
 * If the surrounding transaction fails, call `removeFromDisk(result.storageKey)`.
 */
export async function storeUpload(
  part: MultipartFile,
  uploadedBy: number,
  db: Db,
  allowed: AllowedMime[] = ALL_TYPES,
  maxBytes: number = MAX_UPLOAD_BYTES
): Promise<StoredFile> {
  const tooLarge = () => new HttpError(413, `Fayl hajmi ${maxBytes / 1024 / 1024} MB dan oshmasligi kerak.`);
  const buf = await part.toBuffer().catch((err: { code?: string }) => {
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw tooLarge();
    throw err;
  });
  if (part.file.truncated || buf.length > maxBytes) throw tooLarge();
  if (buf.length === 0) throw new HttpError(400, "Fayl bo'sh.");
  const mime = detectMime(buf, part.filename);
  const office = allowed.includes(DOCX);
  const video = allowed.includes(MP4);
  if (!mime || (!office && !allowed.includes(mime))) {
    throw new HttpError(
      415,
      video
        ? 'Faqat rasm, video, PDF, Word yoki Excel fayl yuklash mumkin.'
        : office
          ? 'Faqat PDF, JPG, PNG, Word yoki Excel fayl yuklash mumkin.'
          : 'Faqat PDF, JPG yoki PNG fayl yuklash mumkin.'
    );
  }
  if (!allowed.includes(mime)) {
    throw new HttpError(415, allowed.includes('application/pdf') ? "Fayl turi qo'llab-quvvatlanmaydi." : "Faqat JPG yoki PNG rasm yuklash mumkin.");
  }

  const key = randomBytes(16).toString('hex');
  const target = storagePath(key);
  await mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.part`;
  await writeFile(tmp, buf, { flag: 'wx' });
  await rename(tmp, target);

  try {
    const row = await queryOne<{ id: number }>(
      `INSERT INTO files (storage_key, original_name, mime_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [key, cleanName(part.filename, mime), mime, buf.length, createHash('sha256').update(buf).digest('hex'), uploadedBy],
      db
    );
    return { id: row!.id, storageKey: key };
  } catch (err) {
    await rm(target, { force: true });
    throw err;
  }
}

/** Deletes the `files` row inside a transaction; returns the disk key to remove after commit. */
export async function deleteFileRow(fileId: number | null, db: Db): Promise<string | null> {
  if (!fileId) return null;
  const row = await queryOne<{ storage_key: string }>('DELETE FROM files WHERE id = $1 RETURNING storage_key', [fileId], db);
  return row?.storage_key ?? null;
}

/** Best-effort removal from disk (the DB row is the source of truth). */
export async function removeFromDisk(key: string | null | undefined): Promise<void> {
  if (key) {
    await rm(storagePath(key), { force: true }).catch(() => undefined);
    await rm(thumbPath(key), { force: true }).catch(() => undefined);
  }
}

/**
 * Runs `fn` in a transaction with a freshly stored upload. On failure the new
 * file is removed from disk; on success any key returned in `obsolete` is removed.
 */
export async function withUpload<T>(
  part: MultipartFile,
  uploadedBy: number,
  allowed: AllowedMime[] | undefined,
  fn: (stored: StoredFile, db: Db) => Promise<{ result: T; obsolete: string | null }>,
  maxBytes?: number
): Promise<T> {
  let newKey: string | null = null;
  try {
    const { result, obsolete } = await transaction(async (db) => {
      const stored = await storeUpload(part, uploadedBy, db, allowed, maxBytes);
      newKey = stored.storageKey;
      return fn(stored, db);
    });
    await removeFromDisk(obsolete);
    return result;
  } catch (err) {
    await removeFromDisk(newKey);
    throw err;
  }
}

export async function sendStoredFile(reply: FastifyReply, fileId: number, inline: boolean, range?: string) {
  const f = await queryOne<{ storage_key: string; original_name: string; mime_type: string; size_bytes: number }>(
    'SELECT storage_key, original_name, mime_type, size_bytes FROM files WHERE id = $1',
    [fileId]
  );
  if (!f) throw new HttpError(404, 'Fayl topilmadi.');
  const p = storagePath(f.storage_key);
  await stat(p).catch(() => {
    throw new HttpError(404, 'Fayl serverda topilmadi.');
  });
  const ascii = f.original_name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  reply
    .header('Content-Type', f.mime_type)
    .header('Content-Length', f.size_bytes)
    .header(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.original_name)}`
    )
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'none'; img-src 'self'; plugin-types application/pdf; sandbox")
    .header('Cache-Control', 'private, no-store')
    .header('Accept-Ranges', 'bytes');
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
  if (m && (m[1] || m[2])) {
    const size = f.size_bytes;
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    }
    start = Math.max(0, start);
    end = Math.max(start, end);
    return reply
      .code(206)
      .header('Content-Range', `bytes ${start}-${end}/${size}`)
      .header('Content-Length', end - start + 1)
      .send(createReadStream(p, { start, end }));
  }
  return reply.send(createReadStream(p));
}

// ---- Thumbnails ------------------------------------------------------------------
// A small JPEG of the scan (the first page of a PDF) for the document cards, made once
// with libvips and kept next to the file. Cards load ~30 KB instead of the whole scan.

const thumbPath = (key: string) => `${storagePath(key)}.thumb.jpg`;
const THUMB_SIZE = '360x480';
let running = 0;
const waiting: (() => void)[] = [];
/** At most two conversions at a time: a page full of cards must not flood the server. */
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** Path of the file's thumbnail, made on first use. Throws 404 when it cannot be made. */
export async function thumbnailFor(fileId: number): Promise<string> {
  const f = await queryOne<{ storage_key: string }>('SELECT storage_key FROM files WHERE id = $1', [fileId]);
  if (!f) throw new HttpError(404, 'Fayl topilmadi.');
  const out = thumbPath(f.storage_key);
  if (await stat(out).then(() => true, () => false)) return out;
  const src = storagePath(f.storage_key);
  const tmp = `${out}.${randomBytes(4).toString('hex')}.jpg`;
  try {
    await limited(
      () =>
        new Promise<void>((resolve, reject) =>
          execFile('vipsthumbnail', [src, '--size', THUMB_SIZE, '-o', `${tmp}[Q=72,strip]`], { timeout: 30_000 }, (err) =>
            err ? reject(err) : resolve()
          )
        )
    );
    await rename(tmp, out);
  } catch {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw new HttpError(404, "Kichik rasmni tayyorlab bo'lmadi.");
  }
  return out;
}

export function sendThumbnail(reply: FastifyReply, file: string) {
  return reply
    .header('Content-Type', 'image/jpeg')
    .header('X-Content-Type-Options', 'nosniff')
    // The URL names the file id, and a replaced scan gets a new id: safe to keep.
    .header('Cache-Control', 'private, max-age=2592000, immutable')
    .send(createReadStream(file));
}

/** Makes the missing thumbnails of documents in the background, newest documents first. */
export async function warmThumbnails(): Promise<number> {
  const rows = await query<{ file_id: number }>(
    'SELECT file_id FROM hr_documents WHERE file_id IS NOT NULL ORDER BY created_at DESC'
  );
  let made = 0;
  for (const r of rows) {
    const ok = await thumbnailFor(r.file_id).then(() => true, () => false);
    if (ok) made++;
  }
  return made;
}

/** Used by tests to clean up. */
export async function purgeAllFiles(): Promise<void> {
  await query('DELETE FROM files');
  await rm(config.uploadDir, { recursive: true, force: true });
}
