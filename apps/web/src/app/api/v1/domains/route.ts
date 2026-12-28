import { addDomain, listDomainViews } from '@/lib/domains';
import { env } from '@/env';
import { fail, failFrom, identify, ok, readJsonBody } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const caller = await identify(request, { allowSession: true });
  if (caller instanceof Response) return caller;
  return ok({ domains: await listDomainViews(caller.userId), maxDomains: env.maxCustomDomains });
}

/** Starts attaching a custom domain to a reserved tunnel name. Body: `{ hostname, tunnel }`. */
export async function POST(request: Request) {
  const caller = await identify(request, { allowSession: true });
  if (caller instanceof Response) return caller;
  const body = await readJsonBody(request);
  if (!body || typeof body.hostname !== 'string' || typeof body.tunnel !== 'string') {
    return fail('bad_request', 'Send { "hostname": "...", "tunnel": "<reserved name>" }.', 400);
  }
  try {
    return ok({ domain: await addDomain(caller.userId, body.hostname, body.tunnel) }, 201);
  } catch (error) {
    return failFrom(error);
  }
}
