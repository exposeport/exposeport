import { NextResponse } from 'next/server';
import { fail, ok, rateLimited, readJsonBody, requireSession } from '@/lib/http';
import { allowAttempt } from '@/lib/rate-limit';
import { createApiToken, listApiTokens, TokenLimitError } from '@/lib/tokens';

// Token management is dashboard-only: a leaked API token cannot mint more tokens.
export async function GET(request: Request) {
  const caller = await requireSession(request);
  if (caller instanceof NextResponse) return caller;
  return ok({ tokens: await listApiTokens(caller.userId) });
}

export async function POST(request: Request) {
  const caller = await requireSession(request);
  if (caller instanceof NextResponse) return caller;
  if (!allowAttempt(`token-create:${caller.userId}`, 10)) return rateLimited();
  const body = await readJsonBody(request);
  if (!body) return fail('bad_request', 'Body must be a small JSON object.', 400);
  const label = typeof body.label === 'string' ? body.label : '';
  try {
    // The plaintext token is returned here once and never again.
    return ok(await createApiToken(caller.userId, label), 201);
  } catch (error) {
    if (error instanceof TokenLimitError) return fail('token_limit', error.message, 409);
    throw error;
  }
}
