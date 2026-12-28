import { NextResponse, type NextRequest } from 'next/server';

/**
 * Sends `www.<app host>` to the canonical origin. Sign-in only trusts the exact APP_ORIGIN, so serving
 * the app on a second hostname would leave visitors there unable to sign in.
 */
export function proxy(request: NextRequest): NextResponse {
  const origin = process.env.APP_ORIGIN;
  const host = request.headers.get('host')?.toLowerCase();
  if (origin && host) {
    const canonical = new URL(origin);
    if (host === `www.${canonical.host}`) {
      return NextResponse.redirect(new URL(request.nextUrl.pathname + request.nextUrl.search, canonical), 308);
    }
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!_next/|favicon.ico).*)'] };
