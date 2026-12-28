import Link from 'next/link';
import { AdminPagination } from '@/components/admin-pagination';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requireAdminPage } from '@/lib/admin/guard';
import { ADMIN_PAGE_SIZE, listAllTunnels, oneParam, parsePage } from '@/lib/admin/queries';
import { AdminActionButton } from '../action';
import { Empty, formatDate, ListFilters, PageTitle, Panel, RelayWarning } from '../ui';

export const dynamic = 'force-dynamic';

export default async function AdminTunnelsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const params = await searchParams;
  const q = oneParam(params.q);
  const filter = oneParam(params.filter);
  const page = parsePage(params.page);
  const { rows, total, relayReachable } = await listAllTunnels({ q, filter, page });
  return (
    <>
      <PageTitle title="Tunnels"><span className="text-sm text-muted-foreground">{total.toLocaleString('en')} names</span></PageTitle>
      {!relayReachable && <RelayWarning />}
      <ListFilters basePath="/admin/tunnels" q={q} filter={filter} placeholder="Name or owner email"
        filters={[['', 'All'], ['online', 'Online'], ['reserved', 'Reserved'], ['temporary', 'Temporary']]} />
      <Panel>
        {rows.length === 0 ? <Empty>No tunnel names match.</Empty> : (
          <Table>
            <TableHeader>
              <TableRow><TableHead>Name</TableHead><TableHead>Owner</TableHead><TableHead>State</TableHead><TableHead>Kind</TableHead><TableHead>Last online</TableHead><TableHead className="text-right">Actions</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono">{row.name}</TableCell>
                  <TableCell><Link href={`/admin/users/${row.userId}`} className="text-primary hover:underline">{row.email}</Link></TableCell>
                  <TableCell>
                    {row.online === null ? <span className="text-muted-foreground">unknown</span>
                      : row.online ? <span className="text-green-600 dark:text-green-400">online · {row.requests?.toLocaleString('en')} requests</span>
                      : <span className="text-muted-foreground">offline</span>}
                  </TableCell>
                  <TableCell>{row.ephemeral ? 'temporary' : 'reserved'}</TableCell>
                  <TableCell className="text-muted-foreground">{formatDate(row.lastOnlineAt)}</TableCell>
                  <TableCell>
                    <span className="flex justify-end gap-2">
                      {row.online && <AdminActionButton label="Disconnect" payload={{ action: 'tunnel.disconnect', tunnelId: row.id }} confirm={`Disconnect ${row.name}? The owner keeps the name and can reconnect.`} />}
                      <AdminActionButton label="Release" danger payload={{ action: 'tunnel.release', tunnelId: row.id }} confirm={`Take ${row.name} away from ${row.email}? Anyone can claim it afterwards.`} />
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
      <AdminPagination page={page} pageSize={ADMIN_PAGE_SIZE} total={total} basePath="/admin/tunnels" query={{ q, filter }} />
    </>
  );
}
