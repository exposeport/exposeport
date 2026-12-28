import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ThemeProvider } from '@/components/theme-provider';
import './globals.css';

export const metadata: Metadata = {
  // Absolute base for the link-preview image. Static pages are built without APP_ORIGIN.
  metadataBase: new URL(process.env.APP_ORIGIN || 'https://exposeport.com'),
  title: { default: 'ExposePort - free tunnels to localhost', template: '%s - ExposePort' },
  description:
    'Expose a local HTTP service on a public HTTPS URL. Free developer tunnels for webhook testing and AI agents: 5 tunnels at once, your own names and domains, no monthly quota. By Fasthotspot.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // next-themes sets the `dark` class before hydration, hence suppressHydrationWarning.
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="flex min-h-full flex-col">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
