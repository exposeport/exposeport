import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requireAdminPage } from '@/lib/admin/guard';
import { listBlockedNames } from '@/lib/admin/queries';
import { AdminActionButton, AdminActionForm } from '../action';
import { Empty, formatDate, PageTitle, Panel } from '../ui';

export const dynamic = 'force-dynamic';

export default async function AdminBlockedNamesPage() {
  await requireAdminPage();
  const rows = await listBlockedNames();
  return (
    <>
      <PageTitle title="Blocked names" />
      <p className="text-sm text-muted-foreground">
        Names nobody can claim, on top of the built-in list (www, api, admin, connect and similar). Use this for brand names used in phishing.
        Blocking does not take a name from an account that already holds it; release it from Tunnels.
      </p>
      <AdminActionForm action="name.block" submit="Block name"
        fields={[{ key: 'name', placeholder: 'Name, e.g. paypal-login', required: true }, { key: 'reason', placeholder: 'Reason (optional)' }]} />
      <Panel>
        {rows.length === 0 ? <Empty>No names are blocked.</Empty> : (
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Reason</TableHead><TableHead>Blocked</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.name}>
                  <TableCell className="font-mono">{row.name}</TableCell>
                  <TableCell className="whitespace-normal">{row.reason ?? ''}</TableCell>
                  <TableCell className="text-muted-foreground">{formatDate(row.createdAt)}</TableCell>
                  <TableCell><span className="flex justify-end"><AdminActionButton label="Unblock" payload={{ action: 'name.unblock', name: row.name }} confirm={`Allow "${row.name}" to be claimed again?`} /></span></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
