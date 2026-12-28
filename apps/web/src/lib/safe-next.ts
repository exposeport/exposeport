/** Only same-site relative paths are accepted as post-sign-in destinations (no open redirect). */
export function safeNext(value: string | string[] | undefined, fallback = '/dashboard'): string {
  const next = Array.isArray(value) ? value[0] : value;
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return fallback;
  return next;
}
