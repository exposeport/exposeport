import type { Metadata } from 'next';
import Link from 'next/link';
import { Footer, Header } from '@/components/site';

export const metadata: Metadata = {
  title: 'Report abuse',
  description: 'Report phishing, malware, fraud, or unlawful use of an exposeport.com tunnel address to the ExposePort abuse team.',
  alternates: { canonical: '/abuse' },
};

const HOST_RE = /^[a-z0-9.-]{1,120}$/i;

export default async function AbusePage({ searchParams }: { searchParams: Promise<{ host?: string | string[] }> }) {
  const raw = (await searchParams).host;
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  // Reflected into a mailto link only after a strict character check.
  const host = candidate && HOST_RE.test(candidate) ? candidate : null;
  const mailto = `mailto:abuse@exposeport.com?subject=${encodeURIComponent(`Abuse report${host ? `: ${host}` : ''}`)}`;

  return (
    <>
      <Header><Link className="text-muted-foreground hover:text-foreground" href="/">Home</Link></Header>
      <main className="mx-auto w-full max-w-2xl space-y-4 px-5 py-14">
        <h1 className="text-2xl font-semibold tracking-tight">Report abuse</h1>
        <p className="text-muted-foreground">
          Addresses ending in <code className="font-mono">.exposeport.com</code> are served from a developer&apos;s own
          computer. ExposePort does not host or control that content, but we act on reports of phishing, malware,
          fraud and other unlawful use, and suspend the accounts behind it.
        </p>
        {host && (
          <p>
            You are reporting: <strong className="font-mono">{host}</strong>
          </p>
        )}
        <p>
          Email <a className="underline underline-offset-2" href={mailto}>abuse@exposeport.com</a> with the full
          address, what you saw, and when. Screenshots help.
        </p>
      </main>
      <Footer />
    </>
  );
}
