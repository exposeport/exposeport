import Link from 'next/link';

/**
 * Server-rendered pager for admin list pages driven by a `?page=` search
 * param. `query` carries any other params to keep (e.g. a search `q`).
 * Renders nothing when everything fits on one page.
 */
export function AdminPagination({
  page,
  pageSize,
  total,
  basePath,
  query = {},
}: {
  page: number;
  pageSize: number;
  total: number;
  basePath: string;
  query?: Record<string, string | undefined>;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  const hrefFor = (p: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
    if (p > 1) params.set('page', String(p));
    const qs = params.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const linkClass = 'text-sm text-muted-foreground hover:text-foreground underline underline-offset-2';
  const disabledClass = 'text-sm text-muted-foreground/40';

  return (
    <nav aria-label="Pagination" className="flex items-center justify-between pt-4">
      <p className="text-xs text-muted-foreground">
        Showing {from}–{to} of {total} · Page {page} of {totalPages}
      </p>
      <div className="flex gap-4">
        {page > 1 ? (
          <Link href={hrefFor(page - 1)} className={linkClass}>
            Previous
          </Link>
        ) : (
          <span className={disabledClass}>Previous</span>
        )}
        {page < totalPages ? (
          <Link href={hrefFor(page + 1)} className={linkClass}>
            Next
          </Link>
        ) : (
          <span className={disabledClass}>Next</span>
        )}
      </div>
    </nav>
  );
}
