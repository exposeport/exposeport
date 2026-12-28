import { AdminPagination } from '@/components/admin-pagination';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requireAdminPage } from '@/lib/admin/guard';
import { ADMIN_PAGE_SIZE, listAudit, oneParam, parsePage } from '@/lib/admin/queries';
import { Empty, formatDate, ListFilters, PageTitle, Panel } from '../ui';

export const dynamic = 'force-dynamic';

export default async function AdminAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const params = await searchParams;
  const q = oneParam(params.q);
  const page = parsePage(params.page);
  const { rows, total } = await listAudit({ q, page });
  return (
    <>
      <PageTitle title="Audit log"><span className="text-sm text-muted-foreground">{total.toLocaleString('en')} entries</span></PageTitle>
      <ListFilters basePath="/admin/audit" q={q} filter="" filters={[]} placeholder="Administrator, action or detail" />
      <Panel>
        {rows.length === 0 ? <Empty>No administrative actions recorded.</Empty> : (
          <Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Administrator</TableHead><TableHead>Action</TableHead><TableHead>Detail</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="text-muted-foreground">{formatDate(row.createdAt)}</TableCell>
                  <TableCell>{row.actorEmail}</TableCell>
                  <TableCell className="font-mono text-xs">{row.action}</TableCell>
                  <TableCell className="whitespace-normal">{row.detail ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
      <AdminPagination page={page} pageSize={ADMIN_PAGE_SIZE} total={total} basePath="/admin/audit" query={{ q }} />
    </>
  );
}
