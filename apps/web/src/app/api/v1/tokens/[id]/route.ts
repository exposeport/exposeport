import { NextResponse } from 'next/server';
import { fail, ok, requireSession } from '@/lib/http';
import { revokeApiToken } from '@/lib/tokens';

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await requireSession(request);
  if (caller instanceof NextResponse) return caller;
  const { id } = await params;
  const result = await revokeApiToken(caller.userId, id);
  if (!result.revoked) return fail('not_found', 'You have no active token with that id.', 404);
  return ok(result);
}
