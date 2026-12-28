import Link from 'next/link';
import { getOverview } from '@/lib/admin/queries';
import { requireAdminPage } from '@/lib/admin/guard';
import { formatBytes, formatDate, PageTitle, RelayWarning } from './ui';

export const dynamic = 'force-dynamic';

const RELAY_LABELS: Record<string, string> = { ok: 'Status', sessions: 'Live tunnels', streams: 'Requests in flight', startedAt: 'Running since' };

function Stat({ label, value, hint, href }: { label: string; value: string; hint?: string; href?: string }) {
  const body = (
    <div className="h-full rounded-xl bg-card p-5 ring-1 ring-foreground/10 transition-colors hover:ring-foreground/20">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export default async function AdminOverviewPage() {
  await requireAdminPage();
  const o = await getOverview();
  const n = (value: number) => value.toLocaleString('en');
  return (
    <>
      <PageTitle title="Overview" />
      {o.relay === null && <RelayWarning />}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Tunnels online" value={o.online === null ? 'unknown' : n(o.online)} href="/admin/tunnels?filter=online"
          hint={o.onlineAccounts === null ? 'relay unreachable' : `across ${n(o.onlineAccounts)} account${o.onlineAccounts === 1 ? '' : 's'}`} />
        <Stat label="Users" value={n(o.users)} hint={`${n(o.verified)} with confirmed email`} href="/admin/users" />
        <Stat label="Suspended" value={n(o.suspended)} href="/admin/users?filter=suspended" />
        <Stat label="Administrators" value={n(o.admins)} href="/admin/users?filter=admins" />
        <Stat label="Reserved names" value={n(o.reserved)} hint={`${n(o.temporary)} temporary names`} href="/admin/tunnels?filter=reserved" />
        <Stat label="Custom domains" value={n(o.domainsActive)} hint={`${n(o.domainsPending)} waiting for DNS`} href="/admin/domains" />
        <Stat label="Requests, last 24 hours" value={n(o.usageDay.requests)} hint={`${formatBytes(o.usageDay.bytes)} transferred`} />
        <Stat label="Requests, last 30 days" value={n(o.usageMonth.requests)} hint={`${formatBytes(o.usageMonth.bytes)} transferred`} />
      </div>
      <div className="rounded-xl bg-card p-5 text-sm ring-1 ring-foreground/10">
        <h2 className="font-semibold">Relay</h2>
        {o.relay === null ? (
          <p className="mt-2 text-destructive">Not reachable from the dashboard.</p>
        ) : (
          <dl className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries(o.relay).filter(([, v]) => typeof v !== 'object').map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{RELAY_LABELS[key] ?? key}</dt>
                <dd className="font-mono">{key === 'startedAt' && typeof value === 'number' ? formatDate(new Date(value)) : key === 'ok' ? (value ? 'healthy' : 'unhealthy') : String(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="mt-4 text-xs text-muted-foreground">
          Plan limits: {o.limits.maxOnlineTunnels} concurrent tunnels, {o.limits.maxReservedNames} reserved names,{' '}
          {o.limits.maxCustomDomains} custom domains per account. {n(o.tokens)} active API tokens.
        </p>
      </div>
    </>
  );
}
