import { NextResponse } from 'next/server';
import { approveDeviceLogin } from '@/lib/device-login';
import { fail, ok, rateLimited, readJsonBody, requireSession } from '@/lib/http';
import { allowAttempt } from '@/lib/rate-limit';

/** Called from the /cli approval page by a signed-in user. */
export async function POST(request: Request) {
  const caller = await requireSession(request);
  if (caller instanceof NextResponse) return caller;
  // Bounds guessing of other people's pending codes.
  if (!allowAttempt(`device-approve:${caller.userId}`, 10)) return rateLimited();
  const body = await readJsonBody(request);
  const userCode = body?.userCode;
  if (typeof userCode !== 'string' || userCode.length > 20) return fail('bad_request', '"userCode" is required.', 400);
  if (!(await approveDeviceLogin(caller.userId, userCode))) {
    return fail('not_found', 'That code is not valid any more. Run `exposeport login` again.', 404);
  }
  return ok({ approved: true });
}
