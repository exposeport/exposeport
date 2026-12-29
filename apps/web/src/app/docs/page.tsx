import type { Metadata } from 'next';
import Link from 'next/link';
import { Footer, Header, buttonClass, ghostButtonClass } from '@/components/site';
import { DOCS } from '@/lib/docs';
import { SITE_NAME, SITE_URL } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Documentation',
  description:
    'ExposePort documentation for localhost tunnels, webhook testing, CLI commands, MCP server setup, custom domains, and the JavaScript SDK.',
  alternates: { canonical: '/docs' },
  keywords: [
    'ExposePort documentation',
    'localhost tunnel docs',
    'webhook testing docs',
    'ExposePort CLI reference',
    'ExposePort MCP server',
  ],
  openGraph: {
    title: `ExposePort documentation | ${SITE_NAME}`,
    description:
      'Guides for exposing localhost over HTTPS, testing webhooks, using the ExposePort CLI, connecting AI agents with MCP, and managing custom domains.',
    url: '/docs',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: `ExposePort documentation | ${SITE_NAME}`,
    description:
      'Guides for localhost tunnels, webhook testing, MCP setup, custom domains, and the ExposePort SDK.',
  },
};

export default function DocsPage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'ExposePort documentation',
    description:
      'Documentation for ExposePort developer tunnels, webhook testing, CLI, MCP server, custom domains, and SDK.',
    url: `${SITE_URL}/docs`,
    hasPart: DOCS.map((doc) => ({
      '@type': 'TechArticle',
      headline: doc.title,
      description: doc.description,
      url: `${SITE_URL}/docs/${doc.slug}`,
    })),
  };

  return (
    <>
      <Header>
        <Link className="text-muted-foreground hover:text-foreground" href="/#limits">Limits</Link>
        <Link className={ghostButtonClass} href="/sign-in">Sign in</Link>
      </Header>
      <main className="mx-auto w-full max-w-5xl px-5 py-14">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">Documentation</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight">ExposePort docs</h1>
        <p className="mt-4 max-w-3xl text-lg text-muted-foreground">
          Learn how to expose localhost on a public HTTPS URL, test webhooks, use the ExposePort CLI, connect AI
          agents with MCP, and manage custom domains.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link className={buttonClass} href="/docs/getting-started">Get started</Link>
          <Link className={ghostButtonClass} href="https://github.com/exposeport/exposeport" target="_blank" rel="noreferrer">
            View source on GitHub
          </Link>
        </div>

        <section className="mt-12 grid gap-4 md:grid-cols-2">
          {DOCS.map((doc) => (
            <Link
              key={doc.slug}
              href={`/docs/${doc.slug}`}
              className="group rounded-xl border border-border bg-card p-6 transition-colors hover:border-foreground/20"
            >
              <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">Guide</p>
              <h2 className="mt-2 text-xl font-semibold tracking-tight group-hover:text-primary">{doc.title}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{doc.description}</p>
              <p className="mt-4 text-sm font-medium">Read guide →</p>
            </Link>
          ))}
        </section>
      </main>
      <Footer />
    </>
  );
}
