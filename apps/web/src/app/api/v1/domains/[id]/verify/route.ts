import { verifyDomain } from '@/lib/domains';
import { fail, identify, ok, rateLimited } from '@/lib/http';
import { allowAttempt } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/** Checks the domain's DNS records now and activates it if they are in place. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await identify(request, { allowSession: true });
  if (caller instanceof Response) return caller;
  // Each call makes outbound DNS lookups.
  if (!allowAttempt(`domain-verify:${caller.userId}`, 20)) return rateLimited();
  const result = await verifyDomain(caller.userId, (await params).id);
  if (!result) return fail('not_found', 'No such domain.', 404);
  return ok(result);
}
