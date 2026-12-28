/**
 * In-process sliding-window limiter. The web app runs as a single process, so a Map is enough; if it
 * is ever scaled out, move this to Postgres or Redis.
 */
const WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();
let lastSweep = 0;

export function allowAttempt(key: string, limitPerMinute: number, now: number = Date.now()): boolean {
  if (now - lastSweep > WINDOW_MS) {
    lastSweep = now;
    for (const [k, times] of hits) {
      if (times.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    }
  }
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limitPerMinute) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

/** Right-most `X-Forwarded-For` entry: the address our own reverse proxy saw. */
export function clientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'unknown';
}
