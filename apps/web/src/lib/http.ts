import { NextResponse } from 'next/server';
import type { ErrorCode } from '@exposeport/protocol';
import { env } from '@/env';
import { getSessionUser } from './auth';
import { allowAttempt, clientIp } from './rate-limit';
import { authenticateToken } from './tokens';
import { TunnelError } from './tunnels';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export const ok = (body: unknown, status = 200): NextResponse => NextResponse.json(body, { status, headers: NO_STORE });

/** Every API failure is `{ error, message }` with a real status code. */
export const fail = (error: ErrorCode | string, message: string, status: number, headers?: Record<string, string>): NextResponse =>
  NextResponse.json({ error, message }, { status, headers: { ...NO_STORE, ...headers } });

export const unauthorized = (): NextResponse =>
  fail('unauthorized', 'Missing, invalid or revoked credentials.', 401);

export const rateLimited = (): NextResponse =>
  fail('rate_limited', 'Too many requests. Wait a minute and try again.', 429, { 'retry-after': '60' });

export function failFrom(error: unknown): NextResponse {
  if (error instanceof TunnelError) return fail(error.code, error.message, error.status);
  throw error;
}

/**
 * Cookie-authenticated, state-changing requests must come from the dashboard's exact origin.
 * Tunnel pages on sibling subdomains are same-site, so SameSite cookies alone would not stop them.
 */
export function isSameOrigin(request: Request): boolean {
  return request.headers.get('origin') === env.appOrigin;
}

export interface Caller {
  userId: string;
  /** Set when the caller used an API token. */
  tokenId: string | null;
}

/**
 * Identifies the caller by API token, or by dashboard session. Session callers making a
 * state-changing request must pass the origin check. Returns a response to send when not allowed.
 */
export async function identify(request: Request, options: { allowSession: boolean }): Promise<Caller | NextResponse> {
  if (request.headers.has('authorization')) {
    const identity = await authenticateToken(request);
    return identity ? { userId: identity.userId, tokenId: identity.tokenId } : unauthorized();
  }
  if (!options.allowSession) return unauthorized();
  const mutating = !['GET', 'HEAD'].includes(request.method);
  if (mutating && !isSameOrigin(request)) return fail('forbidden', 'Cross-origin request refused.', 403);
  const user = await getSessionUser();
  return user ? { userId: user.id, tokenId: null } : unauthorized();
}

/** Session only (dashboard actions such as creating a token). */
export async function requireSession(request: Request): Promise<Caller | NextResponse> {
  const mutating = !['GET', 'HEAD'].includes(request.method);
  if (mutating && !isSameOrigin(request)) return fail('forbidden', 'Cross-origin request refused.', 403);
  const user = await getSessionUser();
  return user ? { userId: user.id, tokenId: null } : unauthorized();
}

export const limitByIp = (request: Request, bucket: string, perMinute: number): boolean =>
  allowAttempt(`${bucket}:${clientIp(request)}`, perMinute);

export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > 4096) return null;
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
