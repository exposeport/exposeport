import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { magicLink } from 'better-auth/plugins';
import { headers } from 'next/headers';
import { getDb, schema } from '@/db';
import { env } from '@/env';
import { sendMail } from './email';

/** Cookie-name prefix. Kept in one place because tests assert on it. */
export const SECURE_COOKIE_PREFIX = '__Host-exposeport';

/**
 * Cookie settings.
 *
 * Tunnels live on sibling subdomains of the dashboard, so a tunnel page is same-site with it and could
 * otherwise plant or overwrite a `Domain=exposeport.com` cookie. The `__Host-` prefix makes browsers
 * refuse any cookie of that name that is not host-only, Secure and Path=/, which closes that door.
 *
 * Better Auth has no documented switch for `__Host-`. With `useSecureCookies: true` it prepends
 * `__Secure-` to every name (also custom ones), so we turn that off and supply the prefix and the
 * Secure attribute ourselves. `test/auth-cookies.test.ts` pins this behaviour; re-run it on upgrades.
 */
export function cookieOptions(appOrigin: string) {
  if (!appOrigin.startsWith('https://')) {
    // Plain-http local development: browsers reject __Host- cookies without TLS.
    return { useSecureCookies: false, cookiePrefix: 'exposeport-dev' } as const;
  }
  return {
    useSecureCookies: false,
    cookiePrefix: SECURE_COOKIE_PREFIX,
    defaultCookieAttributes: { secure: true, httpOnly: true, sameSite: 'lax', path: '/' },
  } as const;
}

/**
 * Email sign-in (password and magic link) needs a working sender. In production without
 * RESEND_API_KEY it is switched off entirely, rather than accepting sign-ups whose confirmation email
 * can never arrive. In development the links are printed to the server log instead.
 */
export const emailSignInEnabled = (): boolean => Boolean(env.resendApiKey) || process.env.NODE_ENV !== 'production';

function createAuth() {
  const emailEnabled = emailSignInEnabled();
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  for (const provider of ['github', 'google'] as const) {
    const clientId = process.env[`${provider.toUpperCase()}_CLIENT_ID`]?.trim();
    const clientSecret = process.env[`${provider.toUpperCase()}_CLIENT_SECRET`]?.trim();
    if (clientId && clientSecret) socialProviders[provider] = { clientId, clientSecret };
  }

  return betterAuth({
    // A fixed origin: the only trusted origin is this one. Never add wildcard trusted origins here,
    // `*.exposeport.com` is where untrusted tunnel content is served.
    baseURL: env.appOrigin,
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(), { provider: 'pg', schema }),
    socialProviders,
    emailAndPassword: {
      enabled: emailEnabled,
      requireEmailVerification: true,
      minPasswordLength: 10,
      sendResetPassword: async ({ user, url }) => {
        void sendMail({
          to: user.email,
          subject: 'Reset your ExposePort password',
          intro: 'Someone asked to reset the password for your ExposePort account.',
          actionLabel: 'Choose a new password',
          actionUrl: url,
        }).catch((error) => console.error('reset email failed', error));
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        // Not awaited on purpose: response time must not reveal whether the address exists.
        void sendMail({
          to: user.email,
          subject: 'Confirm your email for ExposePort',
          intro: 'Confirm this email address to finish creating your ExposePort account.',
          actionLabel: 'Confirm email',
          actionUrl: url,
        }).catch((error) => console.error('verification email failed', error));
      },
    },
    plugins: [
      ...(emailEnabled ? [magicLink({
        storeToken: 'hashed',
        sendMagicLink: async ({ email, url }) => {
          void sendMail({
            to: email,
            subject: 'Your ExposePort sign-in link',
            intro: 'Use this link to sign in to ExposePort. It works once and expires in five minutes.',
            actionLabel: 'Sign in',
            actionUrl: url,
          }).catch((error) => console.error('magic link email failed', error));
        },
      })] : []),
      nextCookies(), // must stay last
    ],
    advanced: cookieOptions(env.appOrigin),
    rateLimit: { enabled: true, storage: 'memory' },
  });
}

type Auth = ReturnType<typeof createAuth>;
const globalForAuth = globalThis as unknown as { __exposeportAuth?: Auth };

/** Built on first use so `next build` does not need secrets. */
export function getAuth(): Auth {
  return (globalForAuth.__exposeportAuth ??= createAuth());
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

/** The signed-in dashboard user, from the session cookie, or null. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  return { id: session.user.id, email: session.user.email, name: session.user.name };
}

export const enabledSocialProviders = (): ('github' | 'google')[] =>
  (['github', 'google'] as const).filter(
    (p) => process.env[`${p.toUpperCase()}_CLIENT_ID`]?.trim() && process.env[`${p.toUpperCase()}_CLIENT_SECRET`]?.trim(),
  );
