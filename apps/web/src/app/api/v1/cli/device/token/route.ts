import { claimDeviceLogin } from '@/lib/device-login';
import { fail, limitByIp, ok, rateLimited, readJsonBody } from '@/lib/http';

/** Polled by the CLI. Returns the API token exactly once, after a signed-in user approved the code. */
export async function POST(request: Request) {
  if (!limitByIp(request, 'device-poll', 60)) return rateLimited();
  const body = await readJsonBody(request);
  const deviceCode = body?.deviceCode;
  if (typeof deviceCode !== 'string' || deviceCode.length < 20 || deviceCode.length > 100) {
    return fail('bad_request', '"deviceCode" is required.', 400);
  }
  const result = await claimDeviceLogin(deviceCode);
  if (result.status === 'expired') {
    return fail('login_expired', 'This sign-in code expired or was already used. Run `exposeport login` again.', 410);
  }
  if (result.status === 'token_limit') return fail('token_limit', result.message, 409);
  return ok(result);
}
