import { and, eq, isNotNull } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import { accountFlags, admins } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { fail, isSameOrigin } from '@/lib/http';

export interface AdminActor {
  id: string;
  email: string;
}

/** True when the account is an administrator and not suspended. Read from the database every time. */
export async function isActiveAdmin(userId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db.select({ userId: admins.userId }).from(admins).where(eq(admins.userId, userId));
  if (!row) return false;
  const [banned] = await db.select({ userId: accountFlags.userId }).from(accountFlags)
    .where(and(eq(accountFlags.userId, userId), isNotNull(accountFlags.bannedAt)));
  return !banned;
}

const hidden = (): NextResponse => fail('not_found', 'Not found.', 404);

/**
 * Guard for every `/api/admin/*` route handler.
 *
 * - Dashboard session only: a request carrying an `Authorization` header (API token) is refused, so a
 *   leaked `xp_` token of an administrator never reaches admin functions.
 * - State-changing requests must come from the app's exact origin.
 * - Everyone who is not an active administrator gets 404, the same answer as a route that does not exist.
 */
export async function requireAdmin(request: Request): Promise<AdminActor | NextResponse> {
  if (request.headers.has('authorization')) return hidden();
  const user = await getSessionUser();
  if (!user || !(await isActiveAdmin(user.id))) return hidden();
  const mutating = !['GET', 'HEAD'].includes(request.method);
  if (mutating && !isSameOrigin(request)) return fail('forbidden', 'Cross-origin request refused.', 403);
  return { id: user.id, email: user.email };
}

/** Guard for `/admin` pages and the layout: renders the 404 page for anyone else. */
export async function requireAdminPage(): Promise<AdminActor> {
  const user = await getSessionUser();
  if (!user || !(await isActiveAdmin(user.id))) notFound();
  return { id: user.id, email: user.email };
}
