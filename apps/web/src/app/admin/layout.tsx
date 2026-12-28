import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowLeft, Ban, Globe, LayoutDashboard, Network, ScrollText, Users } from 'lucide-react';
import { Logo } from '@/components/site';
import { ThemeToggle } from '@/components/theme-toggle';
import { requireAdminPage } from '@/lib/admin/guard';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const NAV = [
  { href: '/admin', label: 'Overview', icon: LayoutDashboard },
  { href: '/admin/users', label: 'Users', icon: Users },
  { href: '/admin/tunnels', label: 'Tunnels', icon: Network },
  { href: '/admin/domains', label: 'Custom domains', icon: Globe },
  { href: '/admin/names', label: 'Blocked names', icon: Ban },
  { href: '/admin/audit', label: 'Audit log', icon: ScrollText },
];

const linkClass = 'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors hover:bg-muted';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Every page below also calls requireAdminPage(): a layout alone does not guard its pages.
  const admin = await requireAdminPage();
  return (
    <div className="min-h-screen bg-muted/40">
      <aside className="border-b border-border bg-card md:fixed md:inset-y-0 md:left-0 md:w-64 md:border-r md:border-b-0">
        <div className="flex items-center gap-2 border-b border-border px-4 py-5">
          <Logo label="ExposePort Admin" markClassName="h-5" />
          <ThemeToggle className="ml-auto" />
        </div>
        <nav className="flex gap-1 overflow-x-auto p-3 md:block md:space-y-1 md:p-4">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={`${linkClass} shrink-0`}>
              <Icon className="h-4 w-4" />
              {label}
            </Link>
          ))}
          <Link href="/dashboard" className={`${linkClass} shrink-0 text-muted-foreground md:mt-4`}>
            <ArrowLeft className="h-4 w-4" />
            My dashboard
          </Link>
        </nav>
        <p className="hidden truncate px-7 text-xs text-muted-foreground md:absolute md:bottom-4 md:block">{admin.email}</p>
      </aside>
      <main className="mx-auto max-w-6xl space-y-6 p-5 md:ml-64 md:p-8">{children}</main>
    </div>
  );
}
