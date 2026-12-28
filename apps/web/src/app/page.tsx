import Link from 'next/link';
import { buttonClass, Code, FASTHOTSPOT_URL, Footer, ghostButtonClass, Header } from '@/components/site';

const FEATURES = [
  ['Webhooks that reach your laptop', 'Point Stripe, Paystack, GitHub or any provider at a stable HTTPS URL and debug the handler on localhost.'],
  ['Names you keep', 'Pick a name once and it stays yours between sessions, so you never re-register a webhook URL.'],
  ['Built for agents', 'An MCP server and an agent skill let coding agents open tunnels, run webhook tests and close them again.'],
  ['Reconnects by itself', 'Wi-Fi drops and laptop sleeps are handled. The tunnel comes back at the same address.'],
  ['Embeddable', 'A typed JavaScript SDK today. The wire protocol is documented so other languages can follow.'],
  ['Clear failures', 'Every error has a code and a plain explanation, in the CLI and on the public URL.'],
] as const;

export default function Home() {
  return (
    <>
      <Header>
        <Link className="text-muted-foreground hover:text-foreground" href="/#limits">Limits</Link>
        <Link className={ghostButtonClass} href="/sign-in">Sign in</Link>
      </Header>

      <main className="mx-auto w-full max-w-5xl px-5">
        <section className="grid gap-10 py-16 md:grid-cols-[1.1fr_1fr] md:items-center md:py-24">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">Free developer tunnels</p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight md:text-5xl">
              Put localhost on a public HTTPS URL
            </h1>
            <p className="mt-5 max-w-xl text-lg text-muted-foreground">
              ExposePort gives a local web server a public address in one command. Use it to test webhooks,
              share work in progress, or let an AI agent receive callbacks.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link className={buttonClass} href="/sign-in">Create a free account</Link>
              <a className={ghostButtonClass} href="#quickstart">See how it works</a>
            </div>
          </div>
          <div id="quickstart" className="space-y-3">
            <Code>
              <span className="text-muted-foreground">$</span> npm install -g @exposeport/cli{'\n'}
              <span className="text-muted-foreground">$</span> exposeport login{'\n'}
              <span className="text-muted-foreground">$</span> exposeport http 3000 --name my-app{'\n\n'}
              <span className="text-green-600 dark:text-green-400">Tunnel online</span>   https://my-app.exposeport.com{'\n'}
              {'             '}-&gt;  http://127.0.0.1:3000
            </Code>
            <p className="text-sm text-muted-foreground">Works with any HTTP server on your machine. No config file.</p>
          </div>
        </section>

        <section className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(([title, body]) => (
            <div key={title} className="bg-card p-5">
              <h3 className="font-medium">{title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{body}</p>
            </div>
          ))}
        </section>

        <section className="py-16">
          <h2 className="text-2xl font-semibold tracking-tight">In your code</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">The same client the CLI uses, as a library.</p>
          <div className="mt-5 max-w-2xl">
            <Code>
              {`import { connect } from '@exposeport/cli';

const tunnel = await connect({ port: 3000, name: 'my-app' });
console.log(tunnel.url); // https://my-app.exposeport.com

tunnel.on('request', (r) => console.log(r.method, r.path, r.status));
await tunnel.close();`}
            </Code>
          </div>
        </section>

        <section className="pb-16">
          <h2 className="text-2xl font-semibold tracking-tight">With AI agents</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Connect ExposePort as an MCP server, or install the agent skill so your agent already knows the
            tools, CLI and error codes. Config snippets for Claude Code, Codex, Cursor, VS Code and OpenCode are
            on the dashboard.
          </p>
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <h3 className="text-sm font-medium">MCP server (<code className="font-mono">@exposeport/mcp</code>)</h3>
              <Code>{`{ "mcpServers": { "exposeport": { "command": "npx", "args": ["-y", "@exposeport/mcp"] } } }`}</Code>
              <p className="text-xs text-muted-foreground">
                Sign in once with <code className="font-mono">npx -y @exposeport/cli login</code> (or set{' '}
                <code className="font-mono">EXPOSEPORT_TOKEN</code>). Needs Node.js 22+.
              </p>
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Agent skill (<code className="font-mono">@exposeport/skill</code>)</h3>
              <Code>npx skills add exposeport.com</Code>
              <p className="text-xs text-muted-foreground">
                Works with Claude Code, Codex, Cursor, OpenCode and more via{' '}
                <a className="underline underline-offset-2 hover:text-foreground" href="https://github.com/vercel-labs/skills" target="_blank" rel="noreferrer">skills</a>.
                Or keep it in dependencies: <code className="font-mono">npm install -D @exposeport/skill</code>.
              </p>
            </div>
          </div>
        </section>

        <section id="limits" className="scroll-mt-8 pb-16">
          <h2 className="text-2xl font-semibold tracking-tight">What the free plan includes</h2>
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-5">
              <h3 className="font-medium">Plan limits</h3>
              <ul className="mt-3 space-y-2 text-sm">
                <li><strong>5 tunnels online at once</strong> per account</li>
                <li><strong>No session time limit</strong>: a tunnel stays up as long as your client runs</li>
                <li><strong>No monthly bandwidth or request quota</strong></li>
                <li><strong>Your own tunnel names</strong>, kept between sessions</li>
              </ul>
            </div>
            <div className="rounded-xl border border-border bg-card p-5">
              <h3 className="font-medium">Fair use</h3>
              <p className="mt-3 text-sm text-muted-foreground">
                ExposePort is free, not infinite. To keep it fast for everyone and to stop abuse, the relay
                applies protective ceilings that normal development never reaches: a per-tunnel request rate,
                a cap on requests in flight, a maximum request body size, and idle timeouts. Tunnels are for
                development and testing, not for hosting production sites. Phishing, malware and other
                unlawful use get the account suspended.
              </p>
            </div>
          </div>

          <div className="mt-5 overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">Free plan</th>
                  <th className="px-5 py-3 font-medium">ExposePort</th>
                  <th className="px-5 py-3 font-medium">ngrok</th>
                </tr>
              </thead>
              <tbody className="[&_td]:px-5 [&_td]:py-3 [&_tr]:border-b [&_tr]:border-border last:[&_tr]:border-0">
                <tr><td>Tunnels online at once</td><td>5</td><td>3</td></tr>
                <tr><td>Monthly data transfer</td><td>No quota</td><td>1 GB</td></tr>
                <tr><td>Monthly HTTP requests</td><td>No quota</td><td>20,000</td></tr>
                <tr><td>Address</td><td>Names you choose</td><td>1 assigned dev domain</td></tr>
              </tbody>
            </table>
            <p className="border-t border-border px-5 py-3 text-sm">
              Also on the free plan: reserve a name and it stays yours until you release it, and serve a tunnel on
              your own domain (up to 3 custom domains per account).
            </p>
            <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
              ngrok figures from ngrok.com/docs/pricing-limits/free-plan-limits, checked 20 December 2026. Both
              services apply their own rate limits and fair-use rules.
            </p>
          </div>
        </section>

        <section className="mb-16 rounded-xl border border-border bg-card p-6 md:p-8">
          <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">From the makers</p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight">Run a Wi-Fi hotspot business? Meet Fasthotspot</h2>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            ExposePort is free because it is built and run by the team behind Fasthotspot: captive portals,
            plans and online payments for MikroTik hotspots, managed from one dashboard.
          </p>
          <a className={`${ghostButtonClass} mt-4`} href={FASTHOTSPOT_URL}>Learn about Fasthotspot</a>
        </section>
      </main>
      <Footer />
    </>
  );
}
