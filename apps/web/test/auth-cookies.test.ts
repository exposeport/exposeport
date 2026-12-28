import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { describe, expect, it } from 'vitest';
import { cookieOptions, SECURE_COOKIE_PREFIX } from '@/lib/auth';

/**
 * Pins the undocumented Better Auth behaviour that `cookieOptions` relies on. If an upgrade changes
 * how cookie names are built, this fails before a release can ship cookies that a tunnel subdomain
 * could overwrite.
 */
function makeAuth(origin: string) {
  return betterAuth({
    baseURL: origin,
    secret: 'x'.repeat(40),
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    socialProviders: { github: { clientId: 'id', clientSecret: 'secret' } },
    advanced: cookieOptions(origin),
  });
}

async function post(auth: ReturnType<typeof makeAuth>, origin: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return auth.handler(
    new Request(`${origin}/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, ...headers },
      body: JSON.stringify(body),
    }),
  );
}

describe('auth cookies in production (https)', () => {
  const origin = 'https://exposeport.com';

  it('every cookie is __Host- prefixed, Secure, Path=/ and has no Domain', async () => {
    const auth = makeAuth(origin);
    const signUp = await post(auth, origin, '/sign-up/email', { email: 'a@example.test', password: 'correct-horse-battery', name: 'A' });
    const social = await post(auth, origin, '/sign-in/social', { provider: 'github', callbackURL: '/dashboard' });
    const cookies = [...signUp.headers.getSetCookie(), ...social.headers.getSetCookie()];

    expect(cookies.some((c) => c.startsWith(`${SECURE_COOKIE_PREFIX}.session_token=`))).toBe(true);
    expect(cookies.some((c) => c.startsWith(`${SECURE_COOKIE_PREFIX}.state=`) || c.startsWith(`${SECURE_COOKIE_PREFIX}.oauth_state=`))).toBe(true);
    for (const cookie of cookies) {
      expect(cookie.startsWith('__Host-'), cookie).toBe(true);
      expect(cookie).toMatch(/;\s*Secure/i);
      expect(cookie).toMatch(/;\s*Path=\/(;|$)/i);
      expect(cookie).toMatch(/;\s*HttpOnly/i);
      expect(cookie).not.toMatch(/;\s*Domain=/i);
    }
  });

  it('the session cookie it set is the one it reads back', async () => {
    const auth = makeAuth(origin);
    const signUp = await post(auth, origin, '/sign-up/email', { email: 'b@example.test', password: 'correct-horse-battery', name: 'B' });
    const cookie = signUp.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe('b@example.test');
  });

  it('trusts only its own exact origin', async () => {
    const auth = makeAuth(origin);
    const context = await auth.$context;
    expect(context.isTrustedOrigin('https://exposeport.com')).toBe(true);
    for (const other of ['https://evil.exposeport.com', 'https://my-app.exposeport.com', 'http://exposeport.com', 'https://exposeport.com.evil.net']) {
      expect(context.isTrustedOrigin(other), other).toBe(false);
    }
  });
});

describe('auth cookies in local development (http)', () => {
  it('does not use prefixes that browsers reject without TLS', async () => {
    const origin = 'http://localhost:3000';
    const auth = makeAuth(origin);
    const signUp = await post(auth, origin, '/sign-up/email', { email: 'c@example.test', password: 'correct-horse-battery', name: 'C' });
    const cookies = signUp.headers.getSetCookie();
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) expect(cookie.startsWith('exposeport-dev.')).toBe(true);
  });
});
