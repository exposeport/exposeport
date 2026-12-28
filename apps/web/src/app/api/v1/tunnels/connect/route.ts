import { NextResponse } from 'next/server';
import { fail, failFrom, identify, ok, rateLimited, readJsonBody } from '@/lib/http';
import { allowAttempt } from '@/lib/rate-limit';
import { grantTunnel } from '@/lib/tunnels';

/**
 * Issues a relay ticket for a tunnel. API tokens only: a browser session can never open a tunnel,
 * so a page on a tunnel subdomain has nothing to gain from forging this request.
 * Also called every ten minutes by connected clients to refresh their ticket.
 */
export async function POST(request: Request) {
  const caller = await identify(request, { allowSession: false });
  if (caller instanceof NextResponse) return caller;
  if (!caller.tokenId) return fail('unauthorized', 'An API token is required.', 401);
  // Five tunnels refreshing plus reconnect bursts stay far below this.
  if (!allowAttempt(`connect:${caller.userId}`, 120)) return rateLimited();

  const body = await readJsonBody(request);
  if (!body) return fail('bad_request', 'Body must be a small JSON object.', 400);
  if (body.name !== undefined && typeof body.name !== 'string') {
    return fail('bad_request', '"name" must be a string.', 400);
  }
  try {
    return ok(await grantTunnel({ userId: caller.userId, tokenId: caller.tokenId, requestedName: body.name }));
  } catch (error) {
    return failFrom(error);
  }
}
