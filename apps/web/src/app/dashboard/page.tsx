import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Card, Code, Footer, Header } from '@/components/site';
import { env } from '@/env';
import { getSessionUser } from '@/lib/auth';
import { listApiTokens } from '@/lib/tokens';
import { listTunnelViews } from '@/lib/tunnels';
import { getUsageSummary } from '@/lib/usage';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { isActiveAdmin } from '@/lib/admin/guard';
import { listDomainViews } from '@/lib/domains';
import {
  AddDomainForm, CreateTokenForm, ReleaseTunnelButton, RemoveDomainButton, ReserveNameForm, RevokeTokenButton, SignOutButton, VerifyDomainButton,
} from './actions';
import { AgentSetup } from './agents';

export const metadata: Metadata = {
  title: 'Dashboard',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

const formatDate = (iso: string | Date | null): string =>
  iso ? new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC' : 'never';

export default async function DashboardPage() {
  const user = await getSessionUser();
  if (!user) redirect('/sign-in?next=/dashboard');

  const [{ tunnels, relayReachable }, tokens, usage, domains, admin] = await Promise.all([
    listTunnelViews(user.id),
    listApiTokens(user.id),
    getUsageSummary(user.id),
    listDomainViews(user.id),
    isActiveAdmin(user.id),
  ]);
  const reservedNames = tunnels.filter((t) => !t.ephemeral).map((t) => t.name);
  const online = tunnels.filter((t) => t.online).length;

  return (
    <>
      <Header>
        <Link className="text-muted-foreground hover:text-foreground" href="/docs">Docs</Link>
        {admin && <Link href="/admin" className="font-medium text-primary hover:underline">Admin</Link>}
        <span className="hidden text-muted-foreground sm:inline">{user.email}</span>
        <SignOutButton />
      </Header>
      <main className="mx-auto w-full max-w-5xl space-y-6 px-5 py-8">
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            ['Tunnels online', relayReachable ? `${online} of ${env.maxOnlineTunnels}` : 'unknown'],
            ['Requests, last 30 days', usage.requests.toLocaleString('en')],
            ['Data, last 30 days', formatBytes(usage.bytesIn + usage.bytesOut)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-border bg-card p-5">
              <p className="text-sm text-muted-foreground">{label}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
            </div>
          ))}
        </div>

        {!relayReachable && (
          <p role="alert" className="rounded-lg border border-amber-600/40 px-4 py-3 text-sm text-amber-600 dark:text-amber-500">
            The tunnel relay is not answering right now, so online status below is unknown. Your names and
            tokens are unaffected.
          </p>
        )}

        <div id="tunnels" className="scroll-mt-6">
        <Card title="Tunnels" aside={<span className="text-xs text-muted-foreground">{reservedNames.length} of {env.maxReservedNames} reserved names</span>}>
          <div className="mb-5 space-y-2 border-b border-border pb-5">
            <p className="text-sm text-muted-foreground">
              Reserve a name to keep its address. A reserved name stays yours until you release it, whether or not a tunnel is running.
            </p>
            <ReserveNameForm baseDomain={env.tunnelBaseDomain} />
          </div>
          {tunnels.length === 0 ? (
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">
              No tunnels yet. Sign in with the CLI or <Link href="#agents" className="underline underline-offset-2">let an AI agent start one</Link>:
            </p>
              <Code>npm install -g @exposeport/cli{'\n'}exposeport login{'\n'}exposeport http 3000 --name my-app</Code>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {tunnels.map((tunnel) => (
                <li key={tunnel.name} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-sm">{tunnel.url}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      <span className={tunnel.online ? 'text-green-600 dark:text-green-400' : ''}>
                        {tunnel.online === null ? 'status unknown' : tunnel.online ? 'online' : 'offline'}
                      </span>
                      {' · '}
                      {tunnel.ephemeral ? 'temporary name, removed after 24 hours offline' : 'reserved name'}
                      {' · last online '}
                      {formatDate(tunnel.lastOnlineAt)}
                    </p>
                    {tunnel.domains.length > 0 && (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">also at {tunnel.domains.join(', ')}</p>
                    )}
                  </div>
                  <ReleaseTunnelButton name={tunnel.name} online={tunnel.online === true} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        </div>

        <Card title="Custom domains" aside={<span className="text-xs text-muted-foreground">{domains.length} of {env.maxCustomDomains}</span>}>
          <p className="mb-4 text-sm text-muted-foreground">
            Serve a tunnel on your own domain. Add it here, create the two DNS records shown, then check DNS.
            If your DNS is on Cloudflare, set the CNAME to DNS only (grey cloud).
          </p>
          <AddDomainForm tunnels={reservedNames} />
          {domains.length > 0 && (
            <ul className="mt-5 divide-y divide-border border-t border-border">
              {domains.map((domain) => (
                <li key={domain.id} className="space-y-3 py-4 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 truncate font-mono text-sm">
                        {domain.hostname}
                        <Badge variant={domain.status === 'active' ? 'default' : domain.status === 'failed' ? 'destructive' : 'secondary'}>
                          {domain.status === 'active' ? 'active' : domain.status === 'failed' ? 'stopped' : 'waiting for DNS'}
                        </Badge>
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        to {domain.tunnelName}.{env.tunnelBaseDomain} · last checked {formatDate(domain.lastCheckAt)}
                      </p>
                    </div>
                    <span className="flex items-center gap-2">
                      <VerifyDomainButton id={domain.id} />
                      <RemoveDomainButton id={domain.id} hostname={domain.hostname} />
                    </span>
                  </div>
                  {domain.lastError && (
                    <p role="status" className="text-sm text-amber-600 dark:text-amber-500">{domain.lastError}</p>
                  )}
                  {domain.status !== 'active' && (
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-muted/40 text-muted-foreground">
                          <tr><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Value</th></tr>
                        </thead>
                        <tbody className="divide-y divide-border font-mono">
                          {domain.records.map((record) => (
                            <tr key={record.type}>
                              <td className="px-3 py-2">{record.type}</td>
                              <td className="px-3 py-2">{record.name}</td>
                              <td className="px-3 py-2 break-all">{record.value}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div id="agents" className="scroll-mt-6">
          <Card title="Use with AI agents (MCP and skills)">
            <AgentSetup />
          </Card>
        </div>

        <Card title="API tokens">
          <p className="mb-4 text-sm text-muted-foreground">
            Tokens sign in the CLI, the SDK and the MCP server. <code className="font-mono">exposeport login</code> creates
            one for you; create one here for CI or an agent and pass it as <code className="font-mono">EXPOSEPORT_TOKEN</code>.
          </p>
          <CreateTokenForm />
          {tokens.length > 0 && (
            <ul className="mt-5 divide-y divide-border border-t border-border">
              {tokens.map((token) => (
                <li key={token.id} className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0">
                  <div>
                    <p className="text-sm font-medium">{token.label}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      <span className="font-mono">xp_…{token.hint}</span> · created {formatDate(token.createdAt)} · last used{' '}
                      {formatDate(token.lastUsedAt)}
                    </p>
                  </div>
                  <RevokeTokenButton id={token.id} label={token.label} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </main>
      <Footer />
    </>
  );
}
