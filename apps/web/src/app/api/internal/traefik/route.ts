import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { env } from '@/env';
import { traefikDynamicConfig } from '@/lib/domains';

export const dynamic = 'force-dynamic';

/**
 * Traefik HTTP-provider endpoint: the routers for active custom domains. Traefik polls it from inside
 * the Docker network with a bearer token. Without the right token (or when none is configured) it
 * answers 404, the same as a path that does not exist.
 */
export async function GET(request: Request) {
  const expected = env.traefikProviderToken;
  const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const a = Buffer.from(given);
  const b = Buffer.from(expected ?? '');
  if (!expected || expected.length < 32 || a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: 'not_found', message: 'Not found.' }, { status: 404 });
  }
  return NextResponse.json(await traefikDynamicConfig(), { headers: { 'cache-control': 'no-store' } });
}
