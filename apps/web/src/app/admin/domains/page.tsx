import Link from 'next/link';
import { AdminPagination } from '@/components/admin-pagination';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requireAdminPage } from '@/lib/admin/guard';
import { ADMIN_PAGE_SIZE, listAllDomains, oneParam, parsePage } from '@/lib/admin/queries';
import { AdminActionButton } from '../action';
import { Empty, formatDate, ListFilters, PageTitle, Panel } from '../ui';

export const dynamic = 'force-dynamic';

export default async function AdminDomainsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const params = await searchParams;
  const q = oneParam(params.q);
  const filter = oneParam(params.filter);
  const page = parsePage(params.page);
  const { rows, total } = await listAllDomains({ q, filter, page });
  return (
    <>
      <PageTitle title="Custom domains"><span className="text-sm text-muted-foreground">{total.toLocaleString('en')} found</span></PageTitle>
      <p className="text-sm text-muted-foreground">
        Domains are added from the owner&apos;s dashboard, because the owner has to publish the DNS records. Here you can re-check or remove them.
      </p>
      <ListFilters basePath="/admin/domains" q={q} filter={filter} placeholder="Domain or owner email"
        filters={[['', 'All'], ['active', 'Active'], ['pending', 'Waiting for DNS'], ['failed', 'Stopped']]} />
      <Panel>
        {rows.length === 0 ? <Empty>No custom domains match.</Empty> : (
          <Table>
            <TableHeader>
              <TableRow><TableHead>Domain</TableHead><TableHead>Tunnel</TableHead><TableHead>Owner</TableHead><TableHead>Status</TableHead><TableHead>Last check</TableHead><TableHead className="text-right">Actions</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono">{row.hostname}</TableCell>
                  <TableCell className="font-mono">{row.tunnelName}</TableCell>
                  <TableCell><Link href={`/admin/users/${row.userId}`} className="text-primary hover:underline">{row.email}</Link></TableCell>
                  <TableCell>
                    <Badge variant={row.status === 'active' ? 'default' : row.status === 'failed' ? 'destructive' : 'secondary'}>{row.status}</Badge>
                    {row.lastError && <p className="mt-1 max-w-xs text-xs whitespace-normal text-muted-foreground">{row.lastError}</p>}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{formatDate(row.lastCheckAt)}</TableCell>
                  <TableCell>
                    <span className="flex justify-end gap-2">
                      <AdminActionButton label="Check DNS" payload={{ action: 'domain.verify', domainId: row.id }} />
                      <AdminActionButton label="Remove" danger payload={{ action: 'domain.remove', domainId: row.id }} confirm={`Remove ${row.hostname} from ${row.email}?`} />
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
      <AdminPagination page={page} pageSize={ADMIN_PAGE_SIZE} total={total} basePath="/admin/domains" query={{ q, filter }} />
    </>
  );
}
