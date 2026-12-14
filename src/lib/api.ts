import { reportClientError } from './errorReport';
/** Thin fetch wrapper for the Fastify API. Cookies carry the session. */

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Listener = (err: ApiError) => void;
const authListeners = new Set<Listener>();

/** Notified on 401 (session expired) and PASSWORD_CHANGE_REQUIRED. */
export function onAuthError(fn: Listener): () => void {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Server bilan aloqa yo'q. Internet aloqasini tekshiring.");
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; code?: string };
    const err = new ApiError(res.status, d.error || `Xatolik (${res.status})`, d.code);
    // Visible in F12; server-side failures are also reported to the server log.
    console.warn(`[Mehnat] ${method} ${url} → ${res.status}: ${err.message}`);
    if (res.status >= 500 && url !== '/api/client-errors') reportClientError('api', err, { method, url, status: res.status });
    if (res.status === 401 || d.code === 'PASSWORD_CHANGE_REQUIRED') {
      if (!url.startsWith('/api/auth/')) authListeners.forEach((fn) => fn(err));
    }
    throw err;
  }
  return data as T;
}

/** Uploads one file as multipart/form-data (field "file"). */
async function upload<T>(url: string, file: File): Promise<T> {
  const form = new FormData();
  form.append('file', file, file.name);
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', credentials: 'same-origin', body: form });
  } catch {
    throw new ApiError(0, "Server bilan aloqa yo'q. Internet aloqasini tekshiring.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    const err = new ApiError(res.status, data.error || `Xatolik (${res.status})`, data.code);
    if (res.status === 401) authListeners.forEach((fn) => fn(err));
    throw err;
  }
  return data as T;
}

/** A file with text fields (sent before the file, which the server reads first). */
export async function uploadForm<T>(url: string, fields: Record<string, string>, file: File): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', file, file.name);
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', credentials: 'same-origin', body: form });
  } catch {
    throw new ApiError(0, "Server bilan aloqa yo'q. Internet aloqasini tekshiring.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    const err = new ApiError(res.status, data.error || `Xatolik (${res.status})`, data.code);
    if (res.status === 401) authListeners.forEach((fn) => fn(err));
    throw err;
  }
  return data as T;
}

export const MAX_UPLOAD_MB = 10;
export const ACCEPT_SCANS = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
export const ACCEPT_PHOTO = '.jpg,.jpeg,.png,image/jpeg,image/png';

/** Client-side pre-check (the server re-validates the actual bytes). */
export function checkUploadFile(file: File, photoOnly = false): string | null {
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return `Fayl hajmi ${MAX_UPLOAD_MB} MB dan oshmasligi kerak.`;
  const ok = photoOnly ? /\.(jpe?g|png)$/i : /\.(pdf|jpe?g|png)$/i;
  if (!ok.test(file.name)) return photoOnly ? 'Faqat JPG yoki PNG rasm.' : 'Faqat PDF, JPG yoki PNG fayl.';
  return null;
}

export const api = {
  upload,
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  patch: <T>(url: string, body: unknown) => request<T>('PATCH', url, body),
  put: <T>(url: string, body: unknown) => request<T>('PUT', url, body),
  del: <T>(url: string) => request<T>('DELETE', url),
};

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
