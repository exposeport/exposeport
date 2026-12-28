import Link from 'next/link';
import type { ReactNode } from 'react';
import { ghostButtonClass, inputClass } from '@/components/site';

export const formatDate = (value: string | Date | null): string =>
  value ? new Date(value).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC' : 'never';

export function formatBytes(bytes: number): string {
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

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </div>
  );
}

/** Search box and filter links for a list page. A plain GET form, so it works without JavaScript. */
export function ListFilters(props: { basePath: string; q: string; filter: string; filters: [value: string, label: string][]; placeholder: string }) {
  const href = (value: string) => {
    const params = new URLSearchParams();
    if (props.q) params.set('q', props.q);
    if (value) params.set('filter', value);
    const qs = params.toString();
    return qs ? `${props.basePath}?${qs}` : props.basePath;
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <form action={props.basePath} className="flex gap-2">
        <input name="q" defaultValue={props.q} placeholder={props.placeholder} aria-label="Search" className={`${inputClass} w-64`} />
        {props.filter && <input type="hidden" name="filter" value={props.filter} />}
        <button type="submit" className={ghostButtonClass}>Search</button>
      </form>
      <div className="flex flex-wrap gap-1 text-sm">
        {props.filters.map(([value, label]) => (
          <Link
            key={value}
            href={href(value)}
            aria-current={props.filter === value ? 'true' : undefined}
            className={`rounded-md px-2.5 py-1 ${props.filter === value ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:text-foreground'}`}
          >
            {label}
          </Link>
        ))}
      </div>
    </div>
  );
}

export function RelayWarning() {
  return (
    <p role="alert" className="rounded-lg border border-amber-600/40 bg-card px-4 py-3 text-sm text-amber-600 dark:text-amber-500">
      The relay is not answering, so online status is unknown and tunnels cannot be closed from here right now.
    </p>
  );
}

export function Panel({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-10 text-center text-sm text-muted-foreground">{children}</p>;
}
