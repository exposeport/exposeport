import { NextResponse } from 'next/server';
import { env } from '@/env';
import { fail, failFrom, identify, ok, readJsonBody } from '@/lib/http';
import { listTunnelViews, reserveTunnelName } from '@/lib/tunnels';

export async function GET(request: Request) {
  const caller = await identify(request, { allowSession: true });
  if (caller instanceof NextResponse) return caller;
  const { tunnels, relayReachable } = await listTunnelViews(caller.userId);
  return ok({ tunnels, relayReachable, maxOnline: env.maxOnlineTunnels });
}

/**
 * Reserves a tunnel name without starting a tunnel. Body: `{ name }`. The name stays with the account
 * until it is released; it does not expire.
 */
export async function POST(request: Request) {
  const caller = await identify(request, { allowSession: true });
  if (caller instanceof NextResponse) return caller;
  const body = await readJsonBody(request);
  if (!body || typeof body.name !== 'string') return fail('bad_request', 'Send { "name": "..." }.', 400);
  try {
    return ok(await reserveTunnelName(caller.userId, body.name), 201);
  } catch (error) {
    return failFrom(error);
  }
}
