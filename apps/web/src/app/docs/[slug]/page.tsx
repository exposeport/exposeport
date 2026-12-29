import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Code, Footer, Header, buttonClass, ghostButtonClass } from '@/components/site';
import { DOCS, getDoc } from '@/lib/docs';
import { SITE_NAME, SITE_URL } from '@/lib/site';

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return DOCS.map((doc) => ({ slug: doc.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const doc = getDoc(slug);
  if (!doc) return { title: 'Documentation' };
  const url = `/docs/${doc.slug}`;
  return {
    title: doc.title,
    description: doc.description,
    alternates: { canonical: url },
    keywords: doc.keywords,
    openGraph: {
      title: `${doc.title} | ${SITE_NAME}`,
      description: doc.description,
      url,
      type: 'article',
    },
    twitter: {
      card: 'summary_large_image',
      title: `${doc.title} | ${SITE_NAME}`,
      description: doc.description,
    },
  };
}

export default async function DocPage({ params }: Props) {
  const { slug } = await params;
  const doc = getDoc(slug);
  if (!doc) notFound();

  const index = DOCS.findIndex((item) => item.slug === doc.slug);
  const prev = index > 0 ? DOCS[index - 1] : undefined;
  const next = index >= 0 && index < DOCS.length - 1 ? DOCS[index + 1] : undefined;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: doc.title,
    description: doc.description,
    url: `${SITE_URL}/docs/${doc.slug}`,
    author: { '@type': 'Organization', name: 'Fasthotspot', url: 'https://fasthotspot.net' },
    publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL },
    mainEntityOfPage: `${SITE_URL}/docs/${doc.slug}`,
    keywords: doc.keywords.join(', '),
  };

  return (
    <>
      <Header>
        <Link className="text-muted-foreground hover:text-foreground" href="/docs">Docs</Link>
        <Link className={ghostButtonClass} href="/sign-in">Sign in</Link>
      </Header>
      <main className="mx-auto w-full max-w-5xl px-5 py-14">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        <div className="grid gap-10 lg:grid-cols-[220px_minmax(0,1fr)]">
          <aside className="lg:sticky lg:top-8 lg:self-start">
            <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">Docs</p>
            <nav aria-label="Documentation" className="mt-4 space-y-1">
              {DOCS.map((item) => (
                <Link
                  key={item.slug}
                  href={`/docs/${item.slug}`}
                  aria-current={item.slug === doc.slug ? 'page' : undefined}
                  className={
                    item.slug === doc.slug
                      ? 'block rounded-md bg-muted px-3 py-2 text-sm font-medium text-foreground'
                      : 'block rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                  }
                >
                  {item.title.replace('ExposePort ', '').replace('Use ExposePort with ', '')}
                </Link>
              ))}
            </nav>
          </aside>

          <article className="min-w-0">
            <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">ExposePort guide</p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight">{doc.title}</h1>
            <p className="mt-4 max-w-3xl text-lg text-muted-foreground">{doc.description}</p>
            <p className="mt-6 max-w-3xl text-base leading-7 text-muted-foreground">{doc.intro}</p>

            {doc.steps && (
              <section className="mt-10 space-y-6">
                <h2 className="text-2xl font-semibold tracking-tight">Steps</h2>
                {doc.steps.map((step, i) => (
                  <div key={step.title} className="rounded-xl border border-border bg-card p-5">
                    <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">Step {i + 1}</p>
                    <h3 className="mt-2 text-lg font-medium">{step.title}</h3>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{step.body}</p>
                    {step.code && <Code className="mt-4">{step.code}</Code>}
                  </div>
                ))}
              </section>
            )}

            {doc.bullets && (
              <section className="mt-10">
                <h2 className="text-2xl font-semibold tracking-tight">What to know</h2>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  {doc.bullets.map((item) => (
                    <div key={item.title} className="rounded-xl border border-border bg-card p-5">
                      <h3 className="font-medium">{item.title}</h3>
                      <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.body}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {doc.options && (
              <section className="mt-10">
                <h2 className="text-2xl font-semibold tracking-tight">Options</h2>
                <div className="mt-5 overflow-x-auto rounded-xl border border-border bg-card">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="px-5 py-3 font-medium">Option</th>
                        <th className="px-5 py-3 font-medium">Type</th>
                        <th className="px-5 py-3 font-medium">Description</th>
                      </tr>
                    </thead>
                    <tbody className="[&_td]:px-5 [&_td]:py-3 [&_tr]:border-b [&_tr]:border-border last:[&_tr]:border-0">
                      {doc.options.map((option) => (
                        <tr key={option.name}>
                          <td className="whitespace-nowrap font-mono">{option.name}</td>
                          <td className="whitespace-nowrap font-mono text-xs text-muted-foreground">{option.type}</td>
                          <td className="text-muted-foreground">{option.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {doc.codeExamples?.map((example) => (
              <section key={example.title} className="mt-10">
                <h2 className="text-2xl font-semibold tracking-tight">{example.title}</h2>
                <Code className="mt-4">{example.code}</Code>
                {example.note && <p className="mt-3 text-sm text-muted-foreground">{example.note}</p>}
              </section>
            ))}

            <section className="mt-12 rounded-xl border border-border bg-card p-6">
              <h2 className="text-xl font-semibold tracking-tight">Need a public localhost URL now?</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Create a free ExposePort account, install the CLI, and start a secure HTTPS tunnel to your local app.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link className={buttonClass} href="/sign-in">Create a free account</Link>
                <Link className={ghostButtonClass} href="/docs">All docs</Link>
              </div>
            </section>

            <nav aria-label="Adjacent docs" className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
              {prev ? (
                <Link className="text-sm text-muted-foreground hover:text-foreground" href={`/docs/${prev.slug}`}>
                  ← {prev.title}
                </Link>
              ) : <span />}
              {next ? (
                <Link className="text-sm text-muted-foreground hover:text-foreground" href={`/docs/${next.slug}`}>
                  {next.title} →
                </Link>
              ) : <span />}
            </nav>
          </article>
        </div>
      </main>
      <Footer />
    </>
  );
}
