import Link from 'next/link';
import { AdminPagination } from '@/components/admin-pagination';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requireAdminPage } from '@/lib/admin/guard';
import { ADMIN_PAGE_SIZE, listUsers, oneParam, parsePage } from '@/lib/admin/queries';
import { Empty, formatDate, ListFilters, PageTitle, Panel } from '../ui';

export const dynamic = 'force-dynamic';

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const params = await searchParams;
  const q = oneParam(params.q);
  const filter = oneParam(params.filter);
  const page = parsePage(params.page);
  const { rows, total } = await listUsers({ q, filter, page });
  return (
    <>
      <PageTitle title="Users"><span className="text-sm text-muted-foreground">{total.toLocaleString('en')} found</span></PageTitle>
      <ListFilters basePath="/admin/users" q={q} filter={filter} placeholder="Email, name or user id"
        filters={[['', 'All'], ['suspended', 'Suspended'], ['admins', 'Administrators']]} />
      <Panel>
        {rows.length === 0 ? <Empty>No users match.</Empty> : (
          <Table>
            <TableHeader>
              <TableRow><TableHead>Email</TableHead><TableHead>Name</TableHead><TableHead>Names held</TableHead><TableHead>Joined</TableHead><TableHead>Status</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell><Link href={`/admin/users/${row.id}`} className="font-medium text-primary hover:underline">{row.email}</Link></TableCell>
                  <TableCell>{row.name}</TableCell>
                  <TableCell className="tabular-nums">{row.names}</TableCell>
                  <TableCell className="text-muted-foreground">{formatDate(row.createdAt)}</TableCell>
                  <TableCell className="space-x-1">
                    {row.bannedAt && <Badge variant="destructive">suspended</Badge>}
                    {row.isAdmin && <Badge>admin</Badge>}
                    {!row.emailVerified && <Badge variant="secondary">email not confirmed</Badge>}
                    {!row.bannedAt && !row.isAdmin && row.emailVerified && <span className="text-muted-foreground">active</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
      <AdminPagination page={page} pageSize={ADMIN_PAGE_SIZE} total={total} basePath="/admin/users" query={{ q, filter }} />
    </>
  );
}
