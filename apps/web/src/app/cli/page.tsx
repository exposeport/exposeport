import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Footer, Header } from '@/components/site';
import { getSessionUser } from '@/lib/auth';
import { findPendingDeviceLogin, normalizeUserCode } from '@/lib/device-login';
import { ApproveForm } from './approve';

export const metadata: Metadata = {
  title: 'Sign in the CLI',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function CliLoginPage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  const raw = (await searchParams).code;
  const code = normalizeUserCode(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '')).slice(0, 8);
  const pretty = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;

  const user = await getSessionUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/cli${pretty ? `?code=${pretty}` : ''}`)}`);

  const pending = code.length === 8 ? await findPendingDeviceLogin(code) : null;

  return (
    <>
      <Header><span className="text-muted-foreground">{user.email}</span></Header>
      <main className="mx-auto w-full max-w-md px-5 py-14">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in the ExposePort CLI</h1>
        <ApproveForm initialCode={pretty} machine={pending?.label ?? null} email={user.email} />
      </main>
      <Footer />
    </>
  );
}
