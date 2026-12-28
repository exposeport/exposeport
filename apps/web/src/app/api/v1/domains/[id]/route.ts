import { removeDomain } from '@/lib/domains';
import { fail, identify, ok } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await identify(request, { allowSession: true });
  if (caller instanceof Response) return caller;
  const result = await removeDomain(caller.userId, (await params).id);
  // Same answer for "not yours" and "does not exist".
  if (!result.removed) return fail('not_found', 'No such domain.', 404);
  return ok(result);
}
