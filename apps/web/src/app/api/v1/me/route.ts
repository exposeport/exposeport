import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { user } from '@/db/schema';
import { identify, ok, unauthorized } from '@/lib/http';
import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const caller = await identify(request, { allowSession: true });
  if (caller instanceof NextResponse) return caller;
  const [row] = await getDb().select({ email: user.email, name: user.name }).from(user).where(eq(user.id, caller.userId));
  return row ? ok(row) : unauthorized();
}
