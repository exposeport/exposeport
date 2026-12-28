import { NextResponse } from 'next/server';
import { fail, identify, ok } from '@/lib/http';
import { revokeApiToken } from '@/lib/tokens';

/** `exposeport logout`: a token may revoke itself (and nothing else). */
export async function POST(request: Request) {
  const caller = await identify(request, { allowSession: false });
  if (caller instanceof NextResponse) return caller;
  if (!caller.tokenId) return fail('unauthorized', 'An API token is required.', 401);
  return ok(await revokeApiToken(caller.userId, caller.tokenId));
}
