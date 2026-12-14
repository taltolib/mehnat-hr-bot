/**
 * Browser errors are written to the console (F12) with a [Mehnat] tag and sent to the
 * server log, so a problem a user meets can be found without asking for screenshots.
 */
let sent = 0;
const MAX_PER_PAGE = 20;

export function reportClientError(kind: string, err: unknown, extra?: Record<string, unknown>): void {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err ?? null));
  console.error(`[Mehnat] ${kind}:`, err, extra ?? '');
  if (sent >= MAX_PER_PAGE) return;
  sent++;
  try {
    void fetch('/api/client-errors', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      keepalive: true,
      body: JSON.stringify({
        kind,
        message: (e.message || String(err)).slice(0, 500),
        stack: (e.stack || '').slice(0, 4000),
        url: window.location.pathname.slice(0, 200),
        section: window.location.hash.slice(0, 100),
        extra: extra ? JSON.stringify(extra).slice(0, 2000) : undefined,
      }),
    }).catch(() => undefined);
  } catch {
    /* reporting must never break the page */
  }
}

export function installErrorReporting(): void {
  window.addEventListener('error', (ev) =>
    reportClientError('window.error', ev.error ?? ev.message, { source: ev.filename, line: ev.lineno, column: ev.colno })
  );
  window.addEventListener('unhandledrejection', (ev) => reportClientError('unhandledrejection', ev.reason));
}
