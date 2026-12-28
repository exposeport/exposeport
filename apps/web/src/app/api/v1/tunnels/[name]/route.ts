import { NextResponse } from 'next/server';
import { fail, identify, ok } from '@/lib/http';
import { releaseTunnel } from '@/lib/tunnels';

export async function DELETE(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const caller = await identify(request, { allowSession: true });
  if (caller instanceof NextResponse) return caller;
  const { name } = await params;
  const result = await releaseTunnel(caller.userId, name);
  // Same answer for "does not exist" and "belongs to someone else".
  if (!result.released) return fail('not_found', 'You have no tunnel by that name.', 404);
  return ok(result);
}
