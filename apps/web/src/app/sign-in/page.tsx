import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Footer, Header } from '@/components/site';
import { emailSignInEnabled, enabledSocialProviders, getSessionUser } from '@/lib/auth';
import { safeNext } from '@/lib/safe-next';
import { SignInForm } from './form';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to ExposePort to create API tokens, manage tunnel names, reserve custom domains, and get your localhost tunnel dashboard.',
  alternates: { canonical: '/sign-in' },
  robots: { index: true, follow: true },
};
export const dynamic = 'force-dynamic';

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNext((await searchParams).next);
  if (await getSessionUser()) redirect(next);
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-sm px-5 py-14">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in to ExposePort</h1>
        <p className="mt-2 text-sm text-muted-foreground">New here? Signing in creates your free account.</p>
        <SignInForm next={next} providers={enabledSocialProviders()} emailEnabled={emailSignInEnabled()} />
      </main>
      <Footer />
    </>
  );
}
