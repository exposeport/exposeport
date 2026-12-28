import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/site';
import { env } from '@/env';
import { requireAdminPage } from '@/lib/admin/guard';
import { getUserDetail } from '@/lib/admin/queries';
import { AdminActionButton, AdminActionForm } from '../../action';
import { formatBytes, formatDate, PageTitle, RelayWarning } from '../../ui';

export const dynamic = 'force-dynamic';

export default async function AdminUserPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminPage();
  const { id } = await params;
  const detail = await getUserDetail(id);
  if (!detail) notFound();
  const { account } = detail;
  const self = admin.id === account.id;
  const online = detail.names.filter((t) => t.online).length;

  return (
    <>
      <p className="text-sm"><Link href="/admin/users" className="text-muted-foreground hover:text-foreground">← Users</Link></p>
      <PageTitle title={account.email}>
        <span className="space-x-1">
          {detail.bannedAt && <Badge variant="destructive">suspended</Badge>}
          {detail.isAdmin && <Badge>admin</Badge>}
          {!account.emailVerified && <Badge variant="secondary">email not confirmed</Badge>}
        </span>
      </PageTitle>
      {!detail.relayReachable && <RelayWarning />}

      <Card title="Account">
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Name</dt><dd>{account.name}</dd></div>
          <div><dt className="text-xs text-muted-foreground">User id</dt><dd className="font-mono text-xs">{account.id}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Joined</dt><dd>{formatDate(account.createdAt)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Tunnels online</dt><dd>{detail.relayReachable ? online : 'unknown'} of {detail.maxTunnels ?? env.maxOnlineTunnels}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Last 30 days</dt><dd>{detail.usage.requests.toLocaleString('en')} requests, {formatBytes(detail.usage.bytes)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Browser sessions</dt><dd>{detail.browserSessions}</dd></div>
        </dl>
        {detail.bannedAt && (
          <p className="mt-4 rounded-lg border border-destructive/40 px-4 py-3 text-sm">
            Suspended {formatDate(detail.bannedAt)}. Reason: {detail.banReason ?? 'none recorded'}
          </p>
        )}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-5">
          {detail.bannedAt ? (
            <AdminActionButton label="Lift suspension" payload={{ action: 'user.unsuspend', userId: account.id }} confirm={`Lift the suspension of ${account.email}?`} />
          ) : !self && (
            <AdminActionButton label="Suspend" danger payload={{ action: 'user.suspend', userId: account.id }}
              promptFor={{ key: 'reason', question: `Reason for suspending ${account.email} (kept in the audit log). Their tunnels close now and their tokens stop working.` }} />
          )}
          <AdminActionButton label="End browser sessions" payload={{ action: 'user.sign_out', userId: account.id }} confirm={`Sign ${account.email} out of every browser?`} />
          {detail.isAdmin ? !self && (
            <AdminActionButton label="Remove admin" payload={{ action: 'admin.revoke', userId: account.id }} confirm={`Remove administrator access from ${account.email}?`} />
          ) : (
            <AdminActionButton label="Make admin" payload={{ action: 'admin.grant', userId: account.id }} confirm={`Give ${account.email} full administrator access?`} />
          )}
          {!self && !detail.isAdmin && (
            <AdminActionButton label="Delete account" danger redirectTo="/admin/users" payload={{ action: 'user.delete', userId: account.id }}
              confirm={`Delete ${account.email} with all names, tokens and domains? This cannot be undone, and the names become free for anyone. For abuse, suspend instead.`} />
          )}
        </div>
        <div className="mt-5 space-y-2 border-t border-border pt-5">
          <p className="text-sm text-muted-foreground">
            Concurrent tunnel limit: {detail.maxTunnels ?? `plan default (${env.maxOnlineTunnels})`}. Leave empty to return to the plan default.
          </p>
          <AdminActionForm action="user.set_max_tunnels" fixed={{ userId: account.id }} submit="Set limit"
            fields={[{ key: 'value', placeholder: 'Tunnels (1 to 100)', type: 'number', width: 'max-w-[11rem]', defaultValue: detail.maxTunnels?.toString() ?? '' }]} />
        </div>
      </Card>

      <Card title={`Tunnel names (${detail.names.length})`}>
        <div className="mb-4">
          <AdminActionForm action="tunnel.reserve" fixed={{ userId: account.id }} submit="Reserve for this user"
            fields={[{ key: 'name', placeholder: 'Name to reserve', required: true }]} />
        </div>
        {detail.names.length === 0 ? <p className="text-sm text-muted-foreground">No names.</p> : (
          <ul className="divide-y divide-border border-t border-border">
            {detail.names.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm">{t.url}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <span className={t.online ? 'text-green-600 dark:text-green-400' : ''}>{t.online === null ? 'status unknown' : t.online ? 'online' : 'offline'}</span>
                    {' · '}{t.ephemeral ? 'temporary' : 'reserved'}{' · last online '}{formatDate(t.lastOnlineAt)}
                  </p>
                </div>
                <span className="flex gap-2">
                  {t.online && <AdminActionButton label="Disconnect" payload={{ action: 'tunnel.disconnect', tunnelId: t.id }} confirm={`Disconnect ${t.name}? The owner keeps the name and can reconnect.`} />}
                  <AdminActionButton label="Release" danger payload={{ action: 'tunnel.release', tunnelId: t.id }} confirm={`Take ${t.name} away from ${account.email}? Anyone can claim it afterwards.`} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Custom domains (${detail.domains.length})`}>
        {detail.domains.length === 0 ? <p className="text-sm text-muted-foreground">No custom domains.</p> : (
          <ul className="divide-y divide-border">
            {detail.domains.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm">{d.hostname} <span className="text-muted-foreground">to {d.tunnelName}</span></p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{d.status}{d.lastError ? ` · ${d.lastError}` : ''}</p>
                </div>
                <span className="flex gap-2">
                  <AdminActionButton label="Check DNS" payload={{ action: 'domain.verify', domainId: d.id }} />
                  <AdminActionButton label="Remove" danger payload={{ action: 'domain.remove', domainId: d.id }} confirm={`Remove ${d.hostname}?`} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`API tokens (${detail.tokens.length})`}>
        {detail.tokens.length === 0 ? <p className="text-sm text-muted-foreground">No active tokens.</p> : (
          <ul className="divide-y divide-border">
            {detail.tokens.map((token) => (
              <li key={token.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div>
                  <p className="text-sm font-medium">{token.label}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <span className="font-mono">xp_…{token.hint}</span> · created {formatDate(token.createdAt)} · last used {formatDate(token.lastUsedAt)}
                  </p>
                </div>
                <AdminActionButton label="Revoke" danger payload={{ action: 'token.revoke', tokenId: token.id }} confirm={`Revoke "${token.label}"? Tunnels it opened are closed.`} />
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs text-muted-foreground">Administrators can revoke tokens but cannot create or read them, and cannot sign in as a user.</p>
      </Card>
    </>
  );
}
