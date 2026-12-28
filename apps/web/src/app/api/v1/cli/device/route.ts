import { fail, limitByIp, ok, rateLimited, readJsonBody } from '@/lib/http';
import { startDeviceLogin } from '@/lib/device-login';

/** Starts `exposeport login`. Unauthenticated by nature, so it is rate limited per address. */
export async function POST(request: Request) {
  if (!limitByIp(request, 'device-start', 10)) return rateLimited();
  const body = await readJsonBody(request);
  if (!body) return fail('bad_request', 'Body must be a small JSON object.', 400);
  return ok(await startDeviceLogin(typeof body.label === 'string' ? body.label : 'CLI'));
}
