import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonVariants } from '@/components/ui/button-variants';
import { ThemeToggle } from '@/components/theme-toggle';
import { cn } from '@/lib/utils';

export const FASTHOTSPOT_URL = 'https://fasthotspot.net/?utm_source=exposeport';

/** Inline copy of the repo-root `logo.svg`; `app/icon.svg` is its square crop for browser tabs. */
function LogoMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 112 64" width="112" height="64" fill="none" className={className}>
      <rect x="12" y="16" width="32" height="32" rx="7" stroke="#EF4444" strokeWidth="3" />
      <path d="M19 27L24 32L19 37" stroke="#EF4444" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M27 37H35" stroke="#EF4444" strokeWidth="3" strokeLinecap="round" />
      <path d="M44 32H68" stroke="#F87171" strokeWidth="3" strokeDasharray="3 3" />
      <circle cx="56" cy="32" r="3" fill="#EF4444" />
      <circle cx="84" cy="32" r="16" stroke="#F87171" strokeWidth="3" />
      <ellipse cx="84" cy="32" rx="7" ry="16" stroke="#F87171" strokeWidth="2.2" strokeOpacity="0.7" />
      <path d="M68.5 27H99.5M68.5 37H99.5" stroke="#F87171" strokeWidth="2.2" strokeOpacity="0.7" />
    </svg>
  );
}

export function Logo({ label = 'ExposePort', markClassName }: { label?: string; markClassName?: string }) {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
      <LogoMark className={cn('h-7 w-auto shrink-0', markClassName)} />
      {label}
    </Link>
  );
}

export function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between px-5">
        <Logo />
        <nav className="flex items-center gap-3 text-sm">
          {children}
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="mt-auto border-t border-border">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-muted-foreground">
        <p>
          ExposePort is built by{' '}
          <a className="underline underline-offset-2 hover:text-foreground" href={FASTHOTSPOT_URL}>
            Fasthotspot
          </a>
          , the hotspot billing platform for MikroTik networks.
        </p>
        <p className="flex flex-wrap gap-4">
          <Link className="hover:text-foreground" href="/docs">Docs</Link>
          <Link className="hover:text-foreground" href="/#limits">Limits</Link>
          <Link className="hover:text-foreground" href="/abuse">Report abuse</Link>
          <a className="hover:text-foreground" href="https://github.com/exposeport/exposeport" target="_blank" rel="noreferrer">GitHub</a>
          <a className="hover:text-foreground" href="https://opencollective.com/exposeport" target="_blank" rel="noreferrer">Support</a>
        </p>
      </div>
    </footer>
  );
}

export function Card({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="rounded-xl bg-card text-card-foreground ring-1 ring-foreground/10">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Code({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <pre className={cn('overflow-x-auto rounded-lg border border-border bg-muted/40 px-4 py-3 font-mono text-[13px] leading-relaxed', className)}>
      <code>{children}</code>
    </pre>
  );
}

/** Class strings for places that render a plain element (links, native buttons) in the shared button styles. */
export const buttonClass = cn(buttonVariants({ size: 'lg' }), 'px-4');
export const ghostButtonClass = buttonVariants({ variant: 'outline' });
export const dangerButtonClass = buttonVariants({ variant: 'destructive' });
export const inputClass =
  'h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30';
